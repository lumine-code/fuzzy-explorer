const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
describe("fuzzy-explorer cache synchronization", () => {
  let main;

  beforeEach(async (t) => {
    globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
    t.mock.method(lumine.window, "onDidReceive");
    await lumine.packages.startPackage("fuzzy-explorer");
    await lumine.commands.dispatch(lumine.views.getView(lumine.workspace), "fuzzy-explorer:toggle");
    main = lumine.packages.getLoadedPackage("fuzzy-explorer").mainModule;
    main.selectListHost.hide();
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("fuzzy-explorer");
  });

  it("subscribes through the public window service", () => {
    const [eventName, callback] = lumine.window.onDidReceive.mock.calls.at(-1).arguments;
    assert.equal(eventName, "fuzzy-explorer:cache-updated");
    assert.equal(typeof callback, "function");
  });

  it("broadcasts cache changes through the public window service", (t) => {
    t.mock.method(lumine.window, "broadcast", async () => {});
    main.cacheFingerprint = "fingerprint";

    main.notifyCacheUpdate();

    assert.ok(
      lumine.window.broadcast.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["fuzzy-explorer:cache-updated", "fingerprint"]),
      ),
    );
  });
});
