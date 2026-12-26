const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
describe("fuzzy-explorer recent files", () => {
  let main, workspaceElement, launcherLease;

  beforeEach(async () => {
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    lumine.config.set("fuzzy-explorer.recentCount", 10);

    await lumine.packages.startPackage("fuzzy-explorer");
    const opening = lumine.commands.dispatch(workspaceElement, "fuzzy-explorer:toggle");
    await opening;
    main = lumine.packages.getLoadedPackage("fuzzy-explorer").mainModule;
    main.selectListHost.hide();
    await main.selectList.clearRecentItems();

    // The index is built from the user's own glob config, so the specs seed it
    // directly rather than crawling a fixture tree.
    main.items = ["/tmp/alpha.txt", "/tmp/beta.txt", "/tmp/gamma.txt"];
    main.pending = true;
  });

  afterEach(async () => {
    launcherLease?.dispose();
    launcherLease = null;
    // The main module is a singleton across the suite, so a service stubbed
    // into it has to be taken back out.
    main.openExternalService = null;
    await lumine.packages.deactivatePackage("fuzzy-explorer");
  });

  async function showList() {
    await main.selectListHost.show();
    return main.selectList;
  }

  it("keeps the query and selected row without loading again when recent history changes", async (t) => {
    const list = await showList();
    list.setQuery("txt");
    await lumine.views.getNextUpdatePromise();
    const item = "/tmp/beta.txt";
    await list.selectItem(item);
    const reload = t.mock.method(list, "reload");
    const load = t.mock.method(main, "listSnapshot");
    const loading = t.mock.method(list, "setLoadingState");

    await main.workspaceState.update("recentlyUsed", ["/tmp/alpha.txt"]);
    await list.recordRecentItem(item);
    await lumine.views.getNextUpdatePromise();

    assert.equal(list.getQuery(), "txt");
    assert.equal(list.getSelectedItem(), item);
    assert.equal(reload.mock.callCount(), 0);
    assert.equal(load.mock.callCount(), 0);
    assert.equal(loading.mock.callCount(), 0);
  });

  function nextAction() {
    return new Promise((resolve) => {
      const disposable = main.selectList.onDidFinishAction((event) => {
        disposable.dispose();
        resolve(event);
      });
    });
  }

  it("keeps the files it opened at the top, ruled off from the rest", async (t) => {
    const openResult = Promise.resolve();
    t.mock.method(lumine.workspace, "open", () => openResult);
    await main.selectList.recordRecentItem("/tmp/beta.txt");

    const selectList = await showList();

    assert.equal(selectList.getDisplayedItems()[0], "/tmp/beta.txt");
    const separator = selectList.getElement().querySelector(".select-list-separator");
    assert.ok(separator.previousElementSibling.textContent.includes("beta.txt"));
    assert.ok(!separator.nextElementSibling.textContent.includes("beta.txt"));
  });

  it("stands the section down under a query", async () => {
    await main.selectList.recordRecentItem("/tmp/beta.txt");
    const selectList = await showList();

    await selectList.setQuery("alpha");

    assert.equal(selectList.getElement().querySelector(".select-list-separator"), null);
  });

  it("records a file when it is opened, most recent first", async (t) => {
    const openResult2 = Promise.resolve();
    t.mock.method(lumine.workspace, "open", () => openResult2);
    const selectList = await showList();
    await selectList.selectItem("/tmp/alpha.txt");
    // performAction stats the path before opening it; a miss is reported and
    // the open still runs, which is the path under test here.
    await selectList.runAction("fuzzy-explorer:open");

    assert.equal(main.recentlyUsed[0], "/tmp/alpha.txt");
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), main.recentlyUsed);
  });

  it("records the entry for every action over it, not only an open", async (t) => {
    main.openExternalService = {
      openExternal: t.mock.fn(),
      showInFolder: t.mock.fn(),
    };
    const selectList = await showList();
    await selectList.selectItem("/tmp/alpha.txt");
    t.mock.method(lumine.clipboard, "write", () => {});

    await selectList.runAction("fuzzy-explorer:open-external");
    assert.ok(
      main.openExternalService.openExternal.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["/tmp/alpha.txt"]),
      ),
    );
    assert.deepEqual(main.recentlyUsed, ["/tmp/alpha.txt"]);

    await showList();
    await selectList.selectItem("/tmp/alpha.txt");
    await selectList.runAction("fuzzy-explorer:copy-absolute-path");
    assert.ok(
      lumine.clipboard.write.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["/tmp/alpha.txt"]),
      ),
    );
    assert.deepEqual(main.recentlyUsed, ["/tmp/alpha.txt"]);
  });

  it("opens a Ctrl-Alt-clicked entry externally without also opening it in the editor", async (t) => {
    const openResult3 = Promise.resolve();
    const open = t.mock.method(lumine.workspace, "open", () => openResult3);
    main.openExternalService = { openExternal: t.mock.fn() };
    const selectList = await showList();
    await selectList.selectItem("/tmp/alpha.txt");
    const index = selectList.getDisplayedItems().indexOf("/tmp/gamma.txt");
    const row = selectList.getElement().querySelectorAll("li[role='option']")[index];

    const action = nextAction();
    row.dispatchEvent(
      new MouseEvent("click", {
        altKey: true,
        ctrlKey: true,
        button: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
    await action;

    assert.ok(
      main.openExternalService.openExternal.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["/tmp/gamma.txt"]),
      ),
    );
    assert.equal(open.mock.callCount(), 0);
    assert.deepEqual(main.recentlyUsed, ["/tmp/gamma.txt"]);
  });

  it("opens the chooser for the Alt-clicked entry even without an external service", async (t) => {
    const openResult4 = Promise.resolve();
    const open = t.mock.method(lumine.workspace, "open", () => openResult4);
    const choose = t.mock.fn(async () => {});
    launcherLease = lumine.packages.serviceHub.provide("launcher", "1.0.0", { open: choose });
    const selectList = await showList();
    const index = selectList.getDisplayedItems().indexOf("/tmp/gamma.txt");
    const row = selectList.getElement().querySelectorAll("li[role='option']")[index];

    const action = nextAction();
    row.dispatchEvent(
      new MouseEvent("click", { altKey: true, button: 0, bubbles: true, cancelable: true }),
    );
    const result = await action;

    assert.equal(result.command, "fuzzy-explorer:choose-opener");
    assert.equal(choose.mock.callCount(), 1);
    assert.equal(choose.mock.calls.at(-1).arguments[0].path, "/tmp/gamma.txt");
    assert.equal(open.mock.callCount(), 0);
    assert.deepEqual(main.recentlyUsed, []);
  });

  it("records nothing for a directory it only continued the query into", async () => {
    // A directory the query walks into is not an entry the user acted on, and
    // recording one would fill the section with the path to every file opened.
    await main.selectList.update({ items: [__dirname] });

    await main.selectList.runAction("fuzzy-explorer:query-selected-path");

    assert.deepEqual(main.recentlyUsed, []);
    assert.equal(main.selectList.getQueryEditor().getText(), __dirname + require("path").sep);
  });

  it("drops one entry from the section without closing the list", async () => {
    await main.selectList.recordRecentItem("/tmp/gamma.txt");
    await main.selectList.recordRecentItem("/tmp/beta.txt");
    const selectList = await showList();
    await selectList.selectItem("/tmp/beta.txt");

    await selectList.runAction("select-list:remove-recent");
    await lumine.views.getNextUpdatePromise();

    assert.deepEqual(main.recentlyUsed, ["/tmp/gamma.txt"]);
    assert.equal(main.selectListHost.isVisible(), true);
    // The row is still the selected one, at the place its own name puts it.
    assert.equal(selectList.getSelectedItem(), "/tmp/beta.txt");
    assert.equal(selectList.getDisplayedItems()[0], "/tmp/gamma.txt");
  });

  it("stays open when the core recent action is run", async () => {
    await main.selectList.recordRecentItem("/tmp/gamma.txt");
    await main.selectList.recordRecentItem("/tmp/beta.txt");
    const selectList = await showList();
    await selectList.selectItem("/tmp/beta.txt");

    await selectList.runAction("select-list:remove-recent");

    assert.deepEqual(main.recentlyUsed, ["/tmp/gamma.txt"]);
    assert.equal(main.selectListHost.isVisible(), true);
    assert.equal(selectList.getSelectedItem(), "/tmp/beta.txt");
  });

  it("offers the action only while a recent entry is selected", async () => {
    await main.selectList.recordRecentItem("/tmp/beta.txt");
    const selectList = await showList();

    await selectList.selectItem("/tmp/beta.txt");
    let actions = selectList.getAvailableActions().map((action) => action.command);
    assert.ok(actions.includes("select-list:remove-recent"));

    await selectList.selectItem("/tmp/alpha.txt");
    actions = selectList.getAvailableActions().map((action) => action.command);
    assert.ok(!actions.includes("select-list:remove-recent"));
    // The rest of the package's actions are unaffected by the filter.
    assert.ok(actions.includes("fuzzy-explorer:open-external"));
  });

  it("caps the list at the configured count", async () => {
    lumine.config.set("fuzzy-explorer.recentCount", 2);
    await main.selectList.recordRecentItem("/tmp/alpha.txt");
    await main.selectList.recordRecentItem("/tmp/beta.txt");
    await main.selectList.recordRecentItem("/tmp/gamma.txt");

    assert.deepEqual(main.recentlyUsed, ["/tmp/gamma.txt", "/tmp/beta.txt"]);
  });

  it("forgets everything on clear-recent", async () => {
    await main.selectList.recordRecentItem("/tmp/beta.txt");
    const selectList = await showList();

    await lumine.commands.dispatch(workspaceElement, "fuzzy-explorer:clear-recent");
    await lumine.views.getNextUpdatePromise();

    assert.deepEqual(main.recentlyUsed, []);
    assert.equal(selectList.getElement().querySelector(".select-list-separator"), null);
  });

  it("loads persisted project recents after package reactivation", async () => {
    await main.selectList.recordRecentItem("/tmp/beta.txt");
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), ["/tmp/beta.txt"]);

    // Project storage outlives the package generation; dispatching a command
    // constructs the next generation's lazy list from the stored value.
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    await lumine.packages.startPackage("fuzzy-explorer");
    await lumine.commands.dispatch(workspaceElement, "fuzzy-explorer:toggle");
    const pack = lumine.packages.getLoadedPackage("fuzzy-explorer");
    pack.mainModule.selectListHost.hide();

    assert.deepEqual(pack.mainModule.recentlyUsed, ["/tmp/beta.txt"]);
  });
  it("projects stored history changes into the existing list and persists the next use", async () => {
    const list = main.selectList;
    const restored = "/tmp/beta.txt";
    await main.workspaceState.update("recentlyUsed", [restored]);
    assert.equal(main.selectList, list);
    assert.deepEqual(list.getRecentItemIds(), [restored]);
    await list.recordRecentItem("/tmp/alpha.txt");
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), [
      list.getItemId("/tmp/alpha.txt"),
      restored,
    ]);
  });
  it("keeps concurrent records from two window lists and honours removal and clear", async () => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    try {
      const local = main.selectList;
      const remote = main.ensureSelectList(extra).getModel();
      const first = "/tmp/alpha.txt";
      const second = "/tmp/beta.txt";
      const ids = [local.getItemId(second), local.getItemId(first)];
      await Promise.all([local.recordRecentItem(first), remote.recordRecentItem(second)]);
      assert.deepEqual(main.workspaceState.get("recentlyUsed"), ids);
      assert.deepEqual(local.getRecentItemIds(), ids);
      assert.deepEqual(remote.getRecentItemIds(), ids);
      await local.removeRecentItem(ids[1]);
      assert.deepEqual(main.workspaceState.get("recentlyUsed"), [ids[0]]);
      await remote.clearRecentItems();
      assert.deepEqual(main.workspaceState.get("recentlyUsed"), []);
    } finally {
      await lumine.workspace.closeEditorWindow(extra);
    }
  });
});
