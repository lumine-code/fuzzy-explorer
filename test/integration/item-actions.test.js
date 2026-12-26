const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("fuzzy-explorer item actions", () => {
  let main, clipboardLease;
  const selectedPath = __filename;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
    // The package activates on its commands, so dispatch one to trigger it;
    // activation also loads the package keymap the actions list reads.
    await lumine.packages.startPackage("fuzzy-explorer");
    await lumine.commands.dispatch(lumine.views.getView(lumine.workspace), "fuzzy-explorer:toggle");
    main = lumine.packages.getLoadedPackage("fuzzy-explorer").mainModule;
    main.selectListHost.hide();
  });

  afterEach(async () => {
    clipboardLease?.dispose();
    clipboardLease = null;
    await lumine.packages.deactivatePackage("fuzzy-explorer");
  });

  it("keeps rebuilding local and available without a selected file", async (t) => {
    main.selectList.selectNone();
    const refresh = main.selectList
      .getAvailableActions()
      .find(({ command }) => command === "fuzzy-explorer:refresh-index");

    assert.equal(refresh.context, "dialog");
    assert.deepEqual(refresh.keystrokes, ["f5"]);
    const commands = lumine.commands
      .findCommands({ target: lumine.views.getView(lumine.workspace) })
      .map(({ name }) => name);
    assert.ok(!commands.includes("fuzzy-explorer:refresh"));
    assert.ok(!commands.includes("fuzzy-explorer:refresh-index"));

    const rebuild = t.mock.method(main, "build", () => {});
    await main.selectList.runAction("fuzzy-explorer:refresh-index");
    assert.equal(rebuild.mock.callCount(), 1);
  });

  it("describes its explicit actions with command metadata and keybindings", async () => {
    await main.selectList.update({ items: [selectedPath] });
    const actions = main.selectList.getAvailableActions();
    const byCommand = new Map(actions.map((action) => [action.command, action]));
    const chooseOpener = byCommand.get("fuzzy-explorer:choose-opener");
    assert.equal(
      chooseOpener.description,
      "Choose how and where to open the selected file or folder.",
    );
    assert.deepEqual(chooseOpener.keystrokes, ["alt-enter"]);
    assert.equal(chooseOpener.disposition, "push");

    const openExternal = byCommand.get("fuzzy-explorer:open-external");
    assert.equal(openExternal.name, "Open External");
    assert.equal(openExternal.description, "Open the file in the default external program.");
    assert.deepEqual(openExternal.keystrokes, ["ctrl-alt-enter"]);

    // `alt-v` is a chord prefix and nothing else. Binding it as a complete
    // keystroke too made every press sit out the 1000 ms partial-match timeout
    // before the default variant fired.
    const insertRelative = byCommand.get("fuzzy-explorer:insert-relative-path");
    assert.deepEqual([...insertRelative.keystrokes].sort(), ["alt-v alt-r"]);

    // Every action explains itself with more than a restated title.
    for (const action of actions) {
      assert.ok(action.description);
    }
    assert.equal(
      byCommand.get("fuzzy-explorer:copy-absolute-path").description,
      "Copy the full path from the filesystem root to the clipboard.",
    );
    assert.deepEqual(byCommand.get("fuzzy-explorer:open").keystrokes, ["enter"]);
    assert.equal(byCommand.get("fuzzy-explorer:edit").group, "Explorer");

    // Chrome and global commands stay out.
    assert.equal(byCommand.has("core:confirm"), false);
    assert.equal(byCommand.has("select-list:actions"), false);
    assert.equal(byCommand.has("fuzzy-explorer:toggle"), false);
  });

  it("offers the core recent-history actions only while that history exists", async () => {
    main.selectList.selectNone();

    assert.equal(
      main.selectList
        .getAvailableActions()
        .some(({ command }) => command === "select-list:clear-recents"),
      false,
    );

    await main.selectList.setRecentItemIds([selectedPath]);
    const clear = main.selectList
      .getAvailableActions()
      .find(({ command }) => command === "select-list:clear-recents");
    assert.equal(clear.context, "dialog");
  });

  it("uses the action disposition to hide before opening its configuration", async (t) => {
    const fs = require("fs");
    t.mock.method(fs, "existsSync", () => true);
    const openResult = Promise.resolve();
    t.mock.method(lumine.workspace, "open", () => openResult);
    await main.selectListHost.show();

    await main.selectList.runAction("fuzzy-explorer:edit");

    assert.equal(main.selectListHost.isVisible(), false);
    assert.ok(lumine.workspace.open.mock.callCount() > 0);
  });

  it("uses the published clipboard service for the selected file and paste directory", async (t) => {
    const nativeClip = {
      copyPaths: t.mock.fn(async () => true),
      cutPaths: t.mock.fn(async () => true),
      pasteInto: t.mock.fn(async () => false),
    };
    clipboardLease = lumine.packages.serviceHub.provide("native-clip", "1.0.0", nativeClip);
    const context = { item: selectedPath };

    assert.equal(await main.performAction("clip", { effect: "copy" }, context), true);
    assert.equal(await main.performAction("clip", { effect: "cut" }, context), true);
    assert.equal(await main.performAction("paste", {}, context), false);

    assert.deepEqual(
      nativeClip.copyPaths.mock.calls.map((call) => call.arguments),
      [[[selectedPath]]],
    );
    assert.deepEqual(
      nativeClip.cutPaths.mock.calls.map((call) => call.arguments),
      [[[selectedPath]]],
    );
    assert.deepEqual(
      nativeClip.pasteInto.mock.calls.map((call) => call.arguments),
      [[[__dirname]]],
    );
  });

  it("warns about clipboard actions after the service is withdrawn", async (t) => {
    const nativeClip = {
      copyPaths: t.mock.fn(),
      pasteInto: t.mock.fn(),
    };
    clipboardLease = lumine.packages.serviceHub.provide("native-clip", "1.0.0", nativeClip);
    clipboardLease.dispose();
    const warn = t.mock.method(lumine.notifications, "addWarning", () => {});
    const context = { item: selectedPath };

    assert.equal(await main.performAction("clip", { effect: "copy" }, context), false);
    assert.equal(await main.performAction("paste", {}, context), false);

    assert.deepEqual(
      warn.mock.calls.map((call) => call.arguments),
      [
        [
          "System clipboard service not available",
          { detail: "The native-clip package is required for Cut/Copy file operations" },
        ],
        [
          "System clipboard service not available",
          { detail: "The native-clip package is required for Paste file operations" },
        ],
      ],
    );
    assert.equal(nativeClip.copyPaths.mock.callCount(), 0);
    assert.equal(nativeClip.pasteInto.mock.callCount(), 0);
  });

  it("shows the shared action palette as a flow step and runs against the master list", async (t) => {
    await main.selectListHost.show();

    assert.equal(await main.selectListHost.showActions(), true);

    assert.deepEqual(lumine.workspace.getModalTrail(), ["Explorer", "Actions"]);
    lumine.workspace.popModal();

    const spy = t.mock.method(main, "update", () => {});
    await main.selectList.runAction("fuzzy-explorer:refresh-index");

    assert.ok(spy.mock.callCount() > 0);
    assert.ok(main.selectListHost.isVisible());
  });
});
