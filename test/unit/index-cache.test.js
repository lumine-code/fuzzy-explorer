"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { read, write } = require("../../lib/index-cache");

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "explorer-cache-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "explorer.json");
  const controller = new AbortController();
  const options = { signal: controller.signal, current: () => true };
  return { directory, file, controller, options };
}

test("a streamed cache stays byte-compatible with a single JSON array", async (t) => {
  const { file, options } = fixture(t);
  const items = Array.from(
    { length: 12000 },
    (_, i) => "src/Ścieżka-" + i + '/🦉"comma,backslash\\',
  );
  for (const paths of [[], items]) {
    const id = await write(file, paths, options);
    assert.equal(fs.readFileSync(file, "utf8"), JSON.stringify(paths));
    assert.deepEqual(await read(file, null, options.signal), { id, items: paths });
    assert.equal(await read(file, id, options.signal), undefined);
  }
});

test("a quoted comma at a read boundary cannot split a filename", async (t) => {
  const { file, options } = fixture(t);
  const paths = ["x".repeat(256 * 1024 - 6) + '",', "🔧", "c:\\path\\", 'comma,",', "\ud800"];
  fs.writeFileSync(file, JSON.stringify(paths));
  assert.deepEqual((await read(file, null, options.signal)).items, paths);
});

test("cancellation during an index read closes the stream", async (t) => {
  const { file, options, controller } = fixture(t);
  fs.writeFileSync(file, JSON.stringify(["file".repeat(90000)]));
  const open = fs.createReadStream;
  let stream;
  t.mock.method(fs, "createReadStream", (...args) => {
    stream = open(...args);
    stream.once("data", () => controller.abort());
    return stream;
  });
  await assert.rejects(read(file, null, options.signal), { name: "AbortError" });
  assert.ok(stream.destroyed);
});

test("cancellation during the initial stat does not open a stale reader", async (t) => {
  const { file, options, controller } = fixture(t);
  fs.writeFileSync(file, '["old"]');
  const open = t.mock.method(fs, "createReadStream");
  const stat = fs.promises.stat;
  t.mock.method(fs.promises, "stat", async (...args) => {
    const result = await stat(...args);
    controller.abort();
    return result;
  });
  await assert.rejects(read(file, null, options.signal), { name: "AbortError" });
  assert.equal(open.mock.callCount(), 0);
});

test("replacement during a read cannot tag obsolete data with a newer fingerprint", async (t) => {
  const { file, options } = fixture(t);
  fs.writeFileSync(file, '["old"]');
  const next = file + ".next";
  fs.writeFileSync(next, '["new"]');
  const stat = fs.promises.stat;
  let calls = 0;
  t.mock.method(fs.promises, "stat", async (...args) => {
    if (args[0] === file && ++calls === 2) await fs.promises.rename(next, file);
    return stat(...args);
  });
  assert.equal(await read(file, null, options.signal), undefined);
  assert.deepEqual((await read(file, null, options.signal)).items, ["new"]);
});

test("retirement at the commit boundary leaves only the previous cache", async (t) => {
  const { directory, file, options } = fixture(t);
  const old = await write(file, ["stable"], options);
  const current = () => {
    assert.equal(fs.readdirSync(directory).length, 2);
    assert.equal(fs.readFileSync(file, "utf8"), '["stable"]');
    return false;
  };
  assert.equal(await write(file, ["replacement"], { ...options, current }), undefined);
  assert.deepEqual(await read(file, null, options.signal), { id: old, items: ["stable"] });
  assert.deepEqual(fs.readdirSync(directory), ["explorer.json"]);
});

test("an encoding failure after the first batch cleans up only its own staging file", async (t) => {
  const { directory, file, options } = fixture(t);
  await write(file, ["stable"], options);
  const items = new Array(4096).fill("file");
  items.push(1n);
  await assert.rejects(write(file, items, options), TypeError);
  assert.equal(fs.readFileSync(file, "utf8"), '["stable"]');
  assert.deepEqual(fs.readdirSync(directory), ["explorer.json"]);
});

test("cancelling an in-progress write never replaces or removes the saved index", async (t) => {
  const { directory, file, controller, options } = fixture(t);
  await write(file, ["saved"], options);
  const paths = new Array(8192).fill("file");
  Object.defineProperty(paths, 4096, {
    get() {
      controller.abort();
      return "cancelled";
    },
  });
  await assert.rejects(write(file, paths, options), { name: "AbortError" });
  assert.equal(fs.readFileSync(file, "utf8"), '["saved"]');
  assert.deepEqual(fs.readdirSync(directory), ["explorer.json"]);
});

test("invalid or incomplete cache data never produces a partial result", async (t) => {
  const { file, options } = fixture(t);
  for (const data of [
    '["first",null]',
    "{}",
    '["first","last"',
    JSON.stringify(new Array(70000).fill("ok")).slice(0, -1),
  ]) {
    fs.writeFileSync(file, data);
    await assert.rejects(read(file, null, options.signal));
  }
});
