const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

describe("fuzzy-explorer index lifetime", () => {
  let main, directory, configPath, cachePath, stablePath, nextPath, crawls, broadcast;
  const configure = (patterns) => fs.writeFileSync(configPath, JSON.stringify(patterns));
  const cache = () => JSON.parse(fs.readFileSync(cachePath, "utf8"));

  beforeEach(async (t) => {
    globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
    directory = fs.realpathSync.native(globalThis.createTempDirectory("fuzzy-explorer-index-"));
    stablePath = path.join(directory, "stable.js");
    nextPath = path.join(directory, "next.js");
    fs.writeFileSync(stablePath, "stable");
    fs.writeFileSync(nextPath, "next");
    ({ mainModule: main } = await lumine.packages.activatePackage("fuzzy-explorer"));
    main.ensureSelectList();
    await main.cacheRead?.promise;
    configPath = main.getConfigPath();
    configure([path.join(directory, "*.js")]);
    cachePath = main.getCachePath();
    broadcast = t.mock.method(lumine.window, "broadcast", async () => {});
    main.items = [stablePath];
    await main.saveCache();
    broadcast.mock.resetCalls();
    crawls = [];
    t.mock.method(lumine.project, "crawl", (options) => {
      let resolve, reject;
      const promise = new Promise((yes, no) => {
        resolve = yes;
        reject = no;
      });
      promise.cancel = t.mock.fn(() => resolve());
      const finish = (paths) => {
        options.didFindPaths(paths);
        resolve();
      };
      crawls.push({ options, promise, finish, reject });
      return promise;
    });
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    for (const crawl of crawls) crawl.finish([]);
  });

  it("discards a retired build before writing cache or publishing a broadcast", async () => {
    const building = main.build();
    assert.equal(crawls.length, 1);
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    crawls[0].finish([nextPath]);
    await building;
    assert.deepEqual(cache(), [stablePath]);
    assert.deepEqual(main.items, [stablePath]);
    assert.equal(broadcast.mock.callCount(), 0);
  });

  it("does not let an old activation overwrite a newer completed index", async () => {
    const building = main.build();
    const old = crawls[0];
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    ({ mainModule: main } = await lumine.packages.activatePackage("fuzzy-explorer"));
    main.ensureSelectList();
    const replacement = main.build();
    assert.equal(crawls.length, 2);
    crawls[1].finish([nextPath]);
    await replacement;
    old.finish([stablePath]);
    await building;
    assert.deepEqual(cache(), [nextPath]);
    assert.deepEqual(main.items, [nextPath]);
  });

  it("checks actual configuration files again before committing a build", async () => {
    const building = main.build();
    configure([path.join(directory, "*.txt")]);
    crawls[0].finish([nextPath]);
    await building;
    assert.deepEqual(cache(), [stablePath]);
    assert.equal(broadcast.mock.callCount(), 0);
    assert.equal(main.building, false);
  });

  it("discards a build when index-affecting configuration changes", async () => {
    const building = main.build();
    lumine.config.set("fuzzy-explorer.ignoredNames", ["next.js"]);
    crawls[0].finish([nextPath]);
    await building;
    assert.deepEqual(cache(), [stablePath]);
    assert.equal(broadcast.mock.callCount(), 0);
  });

  it("replaces a pending refresh request and ignores its later batches", async () => {
    const building = main.build();
    const old = crawls[0];
    const replacement = main.update();
    assert.equal(crawls.length, 2);
    crawls[1].finish([nextPath]);
    await replacement;
    old.finish([stablePath]);
    await building;
    assert.deepEqual(cache(), [nextPath]);
    assert.deepEqual(main.items, [nextPath]);
  });

  it("ignores an old cache observer after a new activation", async (t) => {
    const subscription = t.mock.method(lumine.window, "onDidReceive");
    main.observeCacheUpdates();
    const observer = subscription.mock.calls.at(-1).arguments[1];
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    ({ mainModule: main } = await lumine.packages.activatePackage("fuzzy-explorer"));
    main.ensureSelectList();
    const read = t.mock.method(main, "loadCache");
    observer("old-observer-message");
    assert.equal(read.mock.callCount(), 0);
  });

  it("publishes one active completed index into its actual list and cache", async () => {
    await main.selectListHost.show();
    const building = main.build();
    crawls[0].finish([nextPath, nextPath]);
    await building;
    assert.deepEqual(cache(), [nextPath]);
    assert.deepEqual(main.items, [nextPath]);
    assert.deepEqual(main.selectList.getItems(), [nextPath]);
    assert.equal(broadcast.mock.callCount(), 1);
    assert.equal(main.building, false);
  });

  it("cancels supported crawler handles when their owner deactivates", async () => {
    const building = main.build();
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    assert.equal(crawls[0].promise.cancel.mock.callCount(), 1);
    crawls[0].finish([nextPath]);
    await building;
    assert.deepEqual(cache(), [stablePath]);
  });

  it("cancels an active crawl after a real observed configuration file change", async () => {
    const building = main.build();
    await main.configWatcher.ready;
    configure([path.join(directory, "*.txt")]);
    await conditionPromise(() => crawls[0].promise.cancel.mock.callCount() > 0);
    crawls[0].finish([nextPath]);
    await building;
    assert.deepEqual(cache(), [stablePath]);
    assert.equal(main.building, false);
  });

  it("reports a current crawl failure and releases its remaining crawler", async (t) => {
    configure([path.join(directory, "*.js"), path.join(directory, "*.txt")]);
    const errors = t.mock.method(lumine.notifications, "addError");
    const building = main.build();
    crawls[0].reject(new Error("Current crawl failed"));
    await building;
    assert.equal(errors.mock.callCount(), 1);
    assert.equal(crawls[1].promise.cancel.mock.callCount(), 1);
    assert.equal(main.building, false);
    assert.deepEqual(cache(), [stablePath]);
  });

  it("ignores a noncooperative crawler failure after deactivation", async (t) => {
    const errors = t.mock.method(lumine.notifications, "addError", () => {});
    const building = main.build();
    crawls[0].promise.cancel.mock.mockImplementation(() => {});
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    crawls[0].reject(new Error("Old crawl failed"));
    await building;
    assert.equal(errors.mock.callCount(), 0);
    assert.deepEqual(cache(), [stablePath]);
  });

  it("ignores a late broadcast failure from a retired owner", async (t) => {
    let reject;
    const mockResult = new Promise((_resolve, fail) => {
      reject = fail;
    });
    broadcast.mock.mockImplementation(() => mockResult);
    const errors = t.mock.method(console, "error", () => {});
    main.notifyCacheUpdate();
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    reject(new Error("Old broadcast failed"));
    await mockResult.catch(() => {});
    assert.equal(errors.mock.callCount(), 0);
  });

  it("does not clear a replacement build started reentrantly during publication", async () => {
    let replacement;
    let replaced = false;
    broadcast.mock.mockImplementation(() => {
      if (!replaced) {
        replaced = true;
        assert.deepEqual(main.items, [nextPath]);
        replacement = main.update();
      }
      return Promise.resolve();
    });
    const building = main.build();
    crawls[0].finish([nextPath]);
    await building;
    assert.equal(crawls.length, 2);
    assert.equal(main.building, true);
    crawls[1].finish([stablePath]);
    await replacement;
    assert.deepEqual(main.items, [stablePath]);
    assert.deepEqual(cache(), [stablePath]);
    assert.equal(main.building, false);
  });

  it("cancels a crawler returned after reentrant owner retirement", async (t) => {
    configure([path.join(directory, "*.js"), path.join(directory, "*.txt")]);
    let resolve;
    const crawl = new Promise((finish) => {
      resolve = finish;
    });
    crawl.cancel = t.mock.fn(() => resolve());
    lumine.project.crawl.mock.mockImplementation(() => {
      main.deactivate();
      return crawl;
    });
    const building = main.build();
    await building;
    assert.equal(crawl.cancel.mock.callCount(), 1);
    assert.equal(lumine.project.crawl.mock.callCount(), 1);
    assert.deepEqual(cache(), [stablePath]);
    assert.equal(broadcast.mock.callCount(), 0);
  });

  it("limits simultaneous crawls and consumes every configured pattern", async () => {
    const patterns = Array.from({ length: 11 }, (_, i) =>
      path.join(directory, "group-" + i + "-*.js"),
    );
    configure(patterns);
    const building = main.build();
    assert.equal(crawls.length, 4);
    for (let i = 0; i < patterns.length; i++) {
      await conditionPromise(() => crawls.length > i);
      assert.ok(crawls.length - i <= 4);
      assert.equal(crawls[i].options.inclusion, path.basename(patterns[i]));
      crawls[i].finish([stablePath, path.join(directory, "item-" + i + ".js")]);
    }
    await building;
    assert.equal(crawls.length, patterns.length);
    assert.equal(cache().length, patterns.length + 1);
    assert.equal(broadcast.mock.callCount(), 1);
  });

  it("drops queued patterns when a refresh supersedes a busy scan", async () => {
    configure(Array.from({ length: 12 }, (_, i) => path.join(directory, "group-" + i + "-*.js")));
    const old = main.build();
    configure([path.join(directory, "*.js")]);
    const current = main.build();
    assert.equal(crawls.length, 5);
    for (const crawl of crawls.slice(0, 4)) {
      assert.equal(crawl.promise.cancel.mock.callCount(), 1);
      crawl.finish([stablePath]);
    }
    crawls.at(-1).finish([nextPath]);
    await Promise.all([old, current]);
    assert.equal(crawls.length, 5);
    assert.deepEqual(cache(), [nextPath]);
    assert.equal(broadcast.mock.callCount(), 1);
  });

  it("awaits a fresh large cache on first open and prepares only the current index", async (t) => {
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    const entries = Array.from({ length: 8193 }, (_, i) =>
      path.join(directory, "file-" + i + ".js"),
    );
    fs.writeFileSync(cachePath, JSON.stringify(entries));
    ({ mainModule: main } = await lumine.packages.activatePackage("fuzzy-explorer"));
    main.ensureSelectList();
    const prepare = t.mock.method(main.selectList, "prepareItems");
    await main.selectListHost.show();
    assert.equal(prepare.mock.callCount(), 1);
    assert.equal(Object.isFrozen(main.items), true);
    assert.deepEqual(main.selectList.getItems(), entries);
    const first = main.items;
    await main.handleCacheUpdate(main.cacheFingerprint);
    assert.equal(main.items, first);
    assert.equal(prepare.mock.callCount(), 1);
  });

  it("never republishes an older list after delayed item preparation", async (t) => {
    const delayed = Promise.withResolvers();
    const prepare = t.mock.method(main.selectList, "prepareItems", () => delayed.promise);
    const update = t.mock.method(main.selectList, "update", async () => {});
    main.replaceItems(Array.from({ length: 4096 }, (_, i) => "file-" + i));
    main.pending = true;
    const old = main.updateView(true);
    main.replaceItems([nextPath]);
    main.pending = true;
    await main.updateView(true);
    assert.ok(prepare.mock.calls[0].arguments[1].signal.aborted);
    delayed.resolve();
    await old;
    assert.equal(update.mock.callCount(), 1);
    assert.deepEqual(update.mock.calls[0].arguments[0].items, [nextPath]);
  });

  it("cleans up a staged replacement when the configuration changes during the write", async (t) => {
    const write = fs.promises.writeFile;
    const entered = Promise.withResolvers(),
      resume = Promise.withResolvers();
    t.mock.method(fs.promises, "writeFile", async (...args) => {
      await write(...args);
      if (typeof args[0] === "string" && args[0].startsWith(cachePath + ".")) {
        entered.resolve(args[0]);
        await resume.promise;
      }
    });
    const building = main.build();
    crawls[0].finish([nextPath]);
    const staged = await entered.promise;
    configure([path.join(directory, "*.txt")]);
    resume.resolve();
    await building;
    assert.equal(fs.existsSync(staged), false);
    assert.deepEqual(cache(), [stablePath]);
    assert.deepEqual(main.items, [stablePath]);
    assert.equal(broadcast.mock.callCount(), 0);
  });

  it("restores the previous visible index when a refresh fails", async (t) => {
    await main.selectListHost.show();
    const report = t.mock.method(lumine.notifications, "addError", () => {});
    const updating = main.update();
    crawls[0].reject(new Error("could not scan"));
    await updating;
    assert.deepEqual(main.selectList.getItems(), [stablePath]);
    assert.equal(report.mock.callCount(), 1);
    assert.equal(broadcast.mock.callCount(), 0);
  });

  it("cancels a pending peer read before committing a newer local index", async (t) => {
    const entered = Promise.withResolvers(),
      resume = Promise.withResolvers();
    const stat = fs.promises.stat;
    let hold = true;
    t.mock.method(fs.promises, "stat", async (...args) => {
      const result = await stat(...args);
      if (hold && args[0] === cachePath) {
        hold = false;
        entered.resolve();
        await resume.promise;
      }
      return result;
    });
    const earlier = main.handleCacheUpdate("peer");
    await entered.promise;
    const read = main.cacheRead;
    const latest = main.build();
    crawls[0].finish([nextPath]);
    resume.resolve();
    await Promise.all([earlier, latest]);
    assert.ok(read.controller.signal.aborted);
    assert.deepEqual(main.items, [nextPath]);
    assert.deepEqual(cache(), [nextPath]);
    assert.equal(broadcast.mock.callCount(), 1);
  });
});
