const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("window-local fuzzy-explorer dialogs", () => {
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("fuzzy-explorer");
  });
  afterEach(async () => {
    await lumine.packages.deactivatePackage("fuzzy-explorer");
    await lumine.workspace.discardEditorWindows();
  });
  it("keeps concurrent queries in their own native documents and releases the closing host", async () => {
    const workspace = lumine.workspace;
    const mainWindow = workspace.getMainWindow();
    const first = await workspace.open();
    const extra = await workspace.openEditorWindow({ show: false });
    const second = workspace.buildTextEditor();
    extra.getEditorContainer().getActivePane().activateItem(second, { activatePane: true });
    await lumine.commands.dispatch(first.getElement(), "fuzzy-explorer:toggle");
    await lumine.commands.dispatch(second.getElement(), "fuzzy-explorer:toggle");
    const main = lumine.packages.getActivePackage("fuzzy-explorer").mainModule;
    const localHost = main.windowLists.get(mainWindow).host;
    const remoteHost = main.windowLists.get(extra).host;
    assert.equal(localHost.isVisible(), true);
    assert.equal(remoteHost.isVisible(), true);
    assert.equal(remoteHost.getModel().getElement().ownerDocument, extra.getDocument());
    const files = Array.from({ length: 4096 }, (_, index) => "entry-" + index);
    main.replaceItems([...files, "first", "second"]);
    main.pending = true;
    await main.updateView();
    await Promise.all([
      localHost.getModel().setQuery("first"),
      remoteHost.getModel().setQuery("second"),
    ]);
    assert.equal(localHost.getModel().getQuery(), "first");
    assert.equal(remoteHost.getModel().getQuery(), "second");
    assert.deepEqual(localHost.getModel().getFilteredItems(), ["first"]);
    assert.deepEqual(remoteHost.getModel().getFilteredItems(), ["second"]);
    await workspace.attachWindow(extra);
    assert.equal(main.windowLists.has(extra), false);
    assert.equal(localHost.getModel().getQuery(), "first");
    await localHost.getModel().setQuery("second");
    assert.equal(localHost.getModel().getSelectedItem(), "second");
  });
});
