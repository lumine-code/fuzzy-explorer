const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("fuzzy-explorer captured editor availability", () => {
  let main, editor, window;
  beforeEach(async () => {
    main = (await lumine.packages.activatePackage("fuzzy-explorer")).mainModule;
    editor = lumine.workspace.buildTextEditor();
    window = {};
    main.windowLists.set(window, { opening: { editor } });
  });
  afterEach(() => {
    main.windowLists.delete(window);
    editor.destroy();
  });
  it("keeps source editor checks cached and distinguishes readonly copy from insertion", (t) => {
    const ensure = t.mock.method(main, "ensureSelectList", () => {
        throw new Error("query ensured UI");
      }),
      commands = main.listCommands(window);
    assert.equal(commands["fuzzy-explorer:insert-absolute-path"].isAvailable({}), true);
    editor.setReadOnly(true);
    assert.equal(commands["fuzzy-explorer:insert-absolute-path"].isAvailable({}), false);
    assert.equal(commands["fuzzy-explorer:copy-relative-path"].isAvailable({}), true);
    main.windowLists.get(window).opening.editor = null;
    assert.equal(commands["fuzzy-explorer:copy-relative-path"].isAvailable({}), false);
    assert.equal(ensure.mock.callCount(), 0);
  });
  it("publishes a shared pending path kind to the surviving picker window", async (t) => {
    const fs = require("node:fs");
    let resolve;
    const lstatResult = new Promise((done) => {
      resolve = done;
    });
    t.mock.method(fs.promises, "lstat", () => lstatResult);
    const firstWindow = {},
      secondWindow = {};
    const record = (window) => ({
      window,
      host: { isVisible: () => true },
      model: {
        getSelectedItem: () => "/shared/folder",
        update: t.mock.fn(async () => {}),
        getElement: () => document.createElement("div"),
      },
    });
    const first = record(firstWindow),
      second = record(secondWindow);
    main.windowLists.set(firstWindow, first);
    main.windowLists.set(secondWindow, second);
    main.refreshPathKind("/shared/folder", first);
    main.refreshPathKind("/shared/folder", second);
    main.windowLists.delete(firstWindow);
    resolve({ isDirectory: () => true });
    await flushMicrotasks();
    assert.equal(main.pathKinds.get("/shared/folder"), true);
    assert.deepEqual(
      second.model.update.mock.calls.map((call) => call.arguments),
      [[{}]],
    );
    main.windowLists.delete(secondWindow);
  });

  it("does not restore a directory result from a retired index over a new file", async (t) => {
    const fs = require("node:fs");
    const old = Promise.withResolvers();
    const current = Promise.withResolvers();
    const stat = t.mock.method(
      fs.promises,
      "lstat",
      (
        (values) => () =>
          values.shift()
      )([old.promise, current.promise]),
    );
    const path = "/shared/replaced";
    main.refreshPathKind(path);
    main.replaceItems([path]);
    main.refreshPathKind(path);
    assert.equal(stat.mock.callCount(), 2);
    current.resolve({ isDirectory: () => false });
    await flushMicrotasks();
    assert.equal(main.pathKinds.get(path), false);
    old.resolve({ isDirectory: () => true });
    await flushMicrotasks();
    assert.equal(main.pathKinds.get(path), false);
  });

  it("uses cached directory metadata in action predicates", (t) => {
    main.pathKinds.set("/cached/folder", true);
    const fs = require("node:fs"),
      stat = t.mock.method(fs, "lstatSync", () => {
        throw new Error("availability stat");
      });
    try {
      const actions = main.listActions();
      assert.equal(
        actions.find((a) => a.command === "fuzzy-explorer:open").when({ item: "/cached/folder" }),
        false,
      );
      assert.equal(
        actions
          .find((a) => a.command === "fuzzy-explorer:query-selected-path")
          .primary({ item: "/cached/folder" }),
        true,
      );
      assert.equal(stat.mock.callCount(), 0);
    } finally {
      stat.mock.restore();
    }
  });
});
