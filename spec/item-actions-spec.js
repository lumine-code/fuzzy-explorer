describe("fuzzy-explorer item actions", () => {
  let main, clipboardLease;
  const selectedPath = __filename;

  beforeEach(async () => {
    jasmine.attachToDOM(lumine.views.getView(lumine.workspace));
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

  it("keeps rebuilding local and available without a selected file", async () => {
    main.selectList.selectNone();
    const refresh = main.selectList
      .getAvailableActions()
      .find(({ command }) => command === "fuzzy-explorer:refresh-index");

    expect(refresh.context).toBe("dialog");
    expect(refresh.keystrokes).toEqual(["f5"]);
    const commands = lumine.commands
      .findCommands({ target: lumine.views.getView(lumine.workspace) })
      .map(({ name }) => name);
    expect(commands).not.toContain("fuzzy-explorer:refresh");
    expect(commands).not.toContain("fuzzy-explorer:refresh-index");

    const rebuild = spyOn(main, "build");
    await main.selectList.runAction("fuzzy-explorer:refresh-index");
    expect(rebuild).toHaveBeenCalledTimes(1);
  });

  it("describes its explicit actions with command metadata and keybindings", async () => {
    await main.selectList.update({ items: [selectedPath] });
    const actions = main.selectList.getAvailableActions();
    const byCommand = new Map(actions.map((action) => [action.command, action]));
    const chooseOpener = byCommand.get("fuzzy-explorer:choose-opener");
    expect(chooseOpener.description).toBe(
      "Choose how and where to open the selected file or folder.",
    );
    expect(chooseOpener.keystrokes).toEqual(["alt-enter"]);
    expect(chooseOpener.disposition).toBe("push");

    const openExternal = byCommand.get("fuzzy-explorer:open-external");
    expect(openExternal.name).toBe("Open External");
    expect(openExternal.description).toBe("Open the file in the default external program.");
    expect(openExternal.keystrokes).toEqual(["ctrl-alt-enter"]);

    // `alt-v` is a chord prefix and nothing else. Binding it as a complete
    // keystroke too made every press sit out the 1000 ms partial-match timeout
    // before the default variant fired.
    const insertRelative = byCommand.get("fuzzy-explorer:insert-relative-path");
    expect([...insertRelative.keystrokes].sort()).toEqual(["alt-v alt-r"]);

    // Every action explains itself with more than a restated title.
    for (const action of actions) {
      expect(action.description).toBeTruthy();
    }
    expect(byCommand.get("fuzzy-explorer:copy-absolute-path").description).toBe(
      "Copy the full path from the filesystem root to the clipboard.",
    );
    expect(byCommand.get("fuzzy-explorer:open").keystrokes).toEqual(["enter"]);
    expect(byCommand.get("fuzzy-explorer:edit").group).toBe("Explorer");

    // Chrome and global commands stay out.
    expect(byCommand.has("core:confirm")).toBe(false);
    expect(byCommand.has("select-list:actions")).toBe(false);
    expect(byCommand.has("fuzzy-explorer:toggle")).toBe(false);
  });

  it("offers the core recent-history actions only while that history exists", async () => {
    main.selectList.selectNone();

    expect(
      main.selectList
        .getAvailableActions()
        .some(({ command }) => command === "select-list:clear-recents"),
    ).toBe(false);

    await main.selectList.setRecentItemIds([selectedPath]);
    const clear = main.selectList
      .getAvailableActions()
      .find(({ command }) => command === "select-list:clear-recents");
    expect(clear.context).toBe("dialog");
  });

  it("uses the action disposition to hide before opening its configuration", async () => {
    const fs = require("fs");
    spyOn(fs, "existsSync").and.returnValue(true);
    spyOn(lumine.workspace, "open").and.returnValue(Promise.resolve());
    await main.selectListHost.show();

    await main.selectList.runAction("fuzzy-explorer:edit");

    expect(main.selectListHost.isVisible()).toBe(false);
    expect(lumine.workspace.open).toHaveBeenCalled();
  });

  it("uses the published clipboard service for the selected file and paste directory", async () => {
    const nativeClip = {
      copyPaths: jasmine.createSpy("copyPaths").and.resolveTo(true),
      cutPaths: jasmine.createSpy("cutPaths").and.resolveTo(true),
      pasteInto: jasmine.createSpy("pasteInto").and.resolveTo(false),
    };
    clipboardLease = lumine.packages.serviceHub.provide("native-clip", "1.0.0", nativeClip);
    const context = { item: selectedPath };

    expect(await main.performAction("clip", { effect: "copy" }, context)).toBe(true);
    expect(await main.performAction("clip", { effect: "cut" }, context)).toBe(true);
    expect(await main.performAction("paste", {}, context)).toBe(false);

    expect(nativeClip.copyPaths).toHaveBeenCalledOnceWith([selectedPath]);
    expect(nativeClip.cutPaths).toHaveBeenCalledOnceWith([selectedPath]);
    expect(nativeClip.pasteInto).toHaveBeenCalledOnceWith([__dirname]);
  });

  it("warns about clipboard actions after the service is withdrawn", async () => {
    const nativeClip = {
      copyPaths: jasmine.createSpy("copyPaths"),
      pasteInto: jasmine.createSpy("pasteInto"),
    };
    clipboardLease = lumine.packages.serviceHub.provide("native-clip", "1.0.0", nativeClip);
    clipboardLease.dispose();
    const warn = spyOn(lumine.notifications, "addWarning");
    const context = { item: selectedPath };

    expect(await main.performAction("clip", { effect: "copy" }, context)).toBe(false);
    expect(await main.performAction("paste", {}, context)).toBe(false);

    expect(warn.calls.allArgs()).toEqual([
      [
        "System clipboard service not available",
        { detail: "The native-clip package is required for Cut/Copy file operations" },
      ],
      [
        "System clipboard service not available",
        { detail: "The native-clip package is required for Paste file operations" },
      ],
    ]);
    expect(nativeClip.copyPaths).not.toHaveBeenCalled();
    expect(nativeClip.pasteInto).not.toHaveBeenCalled();
  });

  it("shows the shared action palette as a flow step and runs against the master list", async () => {
    await main.selectListHost.show();

    expect(await main.selectListHost.showActions()).toBe(true);

    expect(lumine.workspace.getModalTrail()).toEqual(["Explorer", "Actions"]);
    lumine.workspace.popModal();

    const spy = spyOn(main, "update");
    await main.selectList.runAction("fuzzy-explorer:refresh-index");

    expect(spy).toHaveBeenCalled();
    expect(main.selectListHost.isVisible()).toBeTruthy();
  });
});
