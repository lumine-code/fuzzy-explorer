const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const temp = require("@lumine-code/fs-temp").track();

describe("fuzzy-explorer index lifetime", () => {
  let main, directory, configPath, cachePath, stablePath, nextPath, crawls, broadcast;
  const flush = async () => {
    for (let index = 0; index < 40; index++) await Promise.resolve();
  };
  const configure = (patterns) => fs.writeFileSync(configPath, JSON.stringify(patterns));
  const cache = () => JSON.parse(fs.readFileSync(cachePath, "utf8"));

  beforeEach(async (t) => {
    globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
    directory = fs.realpathSync.native(temp.mkdirSync("fuzzy-explorer-index-"));
    stablePath = path.join(directory, "stable.js");
    nextPath = path.join(directory, "next.js");
    fs.writeFileSync(stablePath, "stable");
    fs.writeFileSync(nextPath, "next");
    ({ mainModule: main } = await lumine.packages.activatePackage("fuzzy-explorer"));
    main.ensureSelectList();
    configPath = main.getConfigPath();
    configure([path.join(directory, "*.js")]);
    cachePath = main.getCachePath();
    broadcast = t.mock.method(lumine.window, "broadcast", async () => {});
    main.items = [stablePath];
    main.saveCache();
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
    await flush();
  });

  it("discards a retired build before writing cache or publishing a broadcast", async () => {
    main.build();
    assert.equal(crawls.length, 1);
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    crawls[0].finish([nextPath]);
    await flush();
    assert.deepEqual(cache(), [stablePath]);
    assert.deepEqual(main.items, [stablePath]);
    assert.equal(broadcast.mock.callCount(), 0);
  });

  it("does not let an old activation overwrite a newer completed index", async () => {
    main.build();
    const old = crawls[0];
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    ({ mainModule: main } = await lumine.packages.activatePackage("fuzzy-explorer"));
    main.ensureSelectList();
    main.build();
    assert.equal(crawls.length, 2);
    if (crawls.length < 2) {
      old.finish([]);
      await flush();
      return;
    }
    crawls[1].finish([nextPath]);
    await flush();
    old.finish([stablePath]);
    await flush();
    assert.deepEqual(cache(), [nextPath]);
    assert.deepEqual(main.items, [nextPath]);
  });

  it("checks actual configuration files again before committing a build", async () => {
    main.build();
    configure([path.join(directory, "*.txt")]);
    crawls[0].finish([nextPath]);
    await flush();
    assert.deepEqual(cache(), [stablePath]);
    assert.equal(broadcast.mock.callCount(), 0);
    assert.equal(main.building, false);
  });

  it("discards a build when index-affecting configuration changes", async () => {
    main.build();
    lumine.config.set("fuzzy-explorer.ignoredNames", ["next.js"]);
    crawls[0].finish([nextPath]);
    await flush();
    assert.deepEqual(cache(), [stablePath]);
    assert.equal(broadcast.mock.callCount(), 0);
  });

  it("replaces a pending refresh request and ignores its later batches", async () => {
    main.build();
    const old = crawls[0];
    main.update();
    assert.equal(crawls.length, 2);
    if (crawls.length < 2) {
      old.finish([]);
      await flush();
      return;
    }
    crawls[1].finish([nextPath]);
    await flush();
    old.finish([stablePath]);
    await flush();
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
    main.build();
    crawls[0].finish([nextPath, nextPath]);
    await flush();
    assert.deepEqual(cache(), [nextPath]);
    assert.deepEqual(main.items, [nextPath]);
    assert.deepEqual(main.selectList.getItems(), [nextPath]);
    assert.equal(broadcast.mock.callCount(), 1);
    assert.equal(main.building, false);
  });

  it("cancels supported crawler handles when their owner deactivates", async () => {
    main.build();
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    assert.equal(crawls[0].promise.cancel.mock.callCount(), 1);
    crawls[0].finish([nextPath]);
    await flush();
    assert.deepEqual(cache(), [stablePath]);
  });

  it("cancels an active crawl after a real observed configuration file change", async () => {
    main.build();
    await main.configWatcher.ready;
    configure([path.join(directory, "*.txt")]);
    await conditionPromise(() => crawls[0].promise.cancel.mock.callCount() > 0);
    crawls[0].finish([nextPath]);
    await flush();
    assert.deepEqual(cache(), [stablePath]);
    assert.equal(main.building, false);
  });

  it("reports a current crawl failure and releases its remaining crawler", async (t) => {
    configure([path.join(directory, "*.js"), path.join(directory, "*.txt")]);
    const errors = t.mock.method(lumine.notifications, "addError");
    main.build();
    crawls[0].reject(new Error("Current crawl failed"));
    await flush();
    assert.equal(errors.mock.callCount(), 1);
    assert.equal(crawls[1].promise.cancel.mock.callCount(), 1);
    assert.equal(main.building, false);
    assert.deepEqual(cache(), [stablePath]);
  });

  it("ignores a noncooperative crawler failure after deactivation", async (t) => {
    const errors = t.mock.method(lumine.notifications, "addError", () => {});
    main.build();
    crawls[0].promise.cancel.mock.mockImplementation(() => {});
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    crawls[0].reject(new Error("Old crawl failed"));
    await flush();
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
    await flush();
    assert.equal(errors.mock.callCount(), 0);
  });

  it("does not clear a replacement build started reentrantly during publication", async () => {
    let replaced = false;
    broadcast.mock.mockImplementation(() => {
      if (!replaced) {
        replaced = true;
        assert.deepEqual(main.items, [nextPath]);
        main.update();
      }
      return Promise.resolve();
    });
    main.build();
    crawls[0].finish([nextPath]);
    await flush();
    assert.equal(crawls.length, 2);
    assert.equal(main.building, true);
    crawls[1].finish([stablePath]);
    await flush();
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
    main.build();
    await flush();
    assert.equal(crawl.cancel.mock.callCount(), 1);
    assert.equal(lumine.project.crawl.mock.callCount(), 1);
    assert.deepEqual(cache(), [stablePath]);
    assert.equal(broadcast.mock.callCount(), 0);
  });
});
