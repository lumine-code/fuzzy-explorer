"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const BATCH_SIZE = 2048;

async function fingerprint(file) {
  const { dev, ino, mtimeNs, size } = await fs.promises.stat(file, { bigint: true });
  return [dev, ino, mtimeNs, size].join(":");
}

// Cache writers emit a compact JSON array of strings. Split only between
// entries, never inside a filename containing an escaped quote and a comma.
function boundary(text) {
  let end = text.lastIndexOf('","');
  while (end > 0) {
    let start = end;
    while (text[start - 1] === "\\") start--;
    if (start > 0 && (end - start) % 2 === 0) return end + 1;
    end = text.lastIndexOf('","', end - 1);
  }
  return -1;
}

async function read(file, known, signal) {
  signal.throwIfAborted();
  const id = await fingerprint(file);
  signal.throwIfAborted();
  if (id === known) return;
  const items = [];
  function append(text) {
    const paths = JSON.parse(text);
    if (!Array.isArray(paths)) throw new TypeError("Invalid explorer index");
    for (const value of paths) {
      if (typeof value !== "string") throw new TypeError("Invalid explorer path");
      items.push(value);
    }
  }
  let pending = "";
  for await (const chunk of fs.createReadStream(file, {
    encoding: "utf8",
    highWaterMark: 256 * 1024,
  })) {
    signal.throwIfAborted();
    const split = boundary(chunk);
    if (split < 0) {
      pending += chunk;
      continue;
    }
    append(pending + chunk.slice(0, split) + "]");
    pending = "[" + chunk.slice(split + 1);
  }
  append(pending);
  signal.throwIfAborted();
  if ((await fingerprint(file)) === id) return { items, id };
}

// A single valid JSON array remains readable by older windows. Give the
// event loop a turn at each asynchronous file write and bound encoding work.
async function* encode(items, signal) {
  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    signal?.throwIfAborted();
    const batch = JSON.stringify(items.slice(i, i + BATCH_SIZE));
    yield (i === 0 ? "[" : ",") + batch.slice(1, -1);
  }
  yield items.length ? "]" : "[]";
}

async function write(file, items, { signal, current }) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  signal?.throwIfAborted();
  const staged = file + "." + randomUUID() + ".tmp";
  let published = false;
  try {
    await fs.promises.writeFile(staged, encode(items, signal), { flag: "wx", signal });
    const id = await fingerprint(staged);
    if (signal?.aborted || !current()) return;
    // Nothing may yield between checking ownership and replacing the cache.
    fs.renameSync(staged, file);
    published = true;
    return id;
  } finally {
    if (!published) await fs.promises.rm(staged, { force: true });
  }
}

module.exports = { read, write };
