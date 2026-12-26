const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
describe("fuzzy-explorer asynchronous list publication", () => {
  let main, release;
  beforeEach(async () => {
    ({ mainModule: main } = await lumine.packages.activatePackage("fuzzy-explorer"));
    main.ensureSelectList();
    main.items = Object.freeze(["alpha"]);
    main.pending = true;
  });
  afterEach(async () => {
    release?.();
    release = null;
    await lumine.packages.deactivatePackage("fuzzy-explorer");
  });

  it("waits for asynchronous list filtering before finishing publication", async (t) => {
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const updateResult = gate;
    t.mock.method(main.selectList, "update", () => updateResult);
    let settled = false;
    const publication = Promise.resolve(main.updateView(true)).then(() => {
      settled = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(settled, false);
    release();
    await publication;
    assert.equal(settled, true);
  });

  it("rechecks a preserved selection when replacing the index", async (t) => {
    const host = main.selectListHost;
    t.mock.method(host, "isVisible", () => true);
    t.mock.method(main.selectList, "update", async () => {});
    t.mock.method(main.selectList, "getSelectedItem", () => "alpha");
    const check = t.mock.method(main, "refreshPathKind", () => {});
    main.pathKinds.set("alpha", true);
    main.replaceItems(["alpha", "beta"]);
    await main.updateView();
    assert.deepEqual(
      check.mock.calls.map((call) => call.arguments),
      [["alpha"]],
    );
  });

  it("reports a rejected asynchronous list update", async (t) => {
    const error = new Error("worker publication failed");
    const failure = Promise.reject(error);
    // Keep the old implementation's ignored promise from obscuring the assertion.
    void failure.catch(() => {});
    const updateResult2 = failure;
    t.mock.method(main.selectList, "update", () => updateResult2);
    const report = t.mock.method(lumine.notifications, "addError", () => {});
    await main.updateView(true);
    assert.ok(
      ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
        report.mock.calls,
        [
          "Unable to update explorer files.",
          {
            detail: error.message,
            dismissable: true,
          },
        ],
      ),
    );
  });

  it("ignores a failure from an update whose package has been deactivated", async (t) => {
    let reject;
    const gate = new Promise((resolve, fail) => {
      release = resolve;
      reject = fail;
    });
    void gate.catch(() => {});
    const updateResult3 = gate;
    t.mock.method(main.selectList, "update", () => updateResult3);
    const report = t.mock.method(lumine.notifications, "addError", () => {});
    const publication = main.updateView(true);
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    reject(new Error("retired update failed"));
    await publication;
    assert.equal(report.mock.callCount(), 0);
  });

  it("reports synchronous source validation failures through the same error channel", async (t) => {
    t.mock.method(main.selectList, "update", () => {
      throw new Error("invalid source");
    });
    const report = t.mock.method(lumine.notifications, "addError", () => {});
    await main.updateView(true);
    assert.ok(
      ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
        report.mock.calls,
        [
          "Unable to update explorer files.",
          {
            detail: "invalid source",
            dismissable: true,
          },
        ],
      ),
    );
  });

  it("preserves a replacement snapshot queued by a list observer", async (t) => {
    const replacement = Object.freeze(["beta"]);
    t.mock.method(main.selectList, "update", () => {
      main.items = replacement;
      main.pending = true;
      return Promise.resolve();
    });
    await main.updateView(true);
    assert.equal(main.items, replacement);
    assert.equal(main.pending, true);
  });
});
