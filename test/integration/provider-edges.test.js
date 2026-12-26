const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Fuzzy Explorer independent provider edges", () => {
  let main, leases;
  const item = "/owned-fuzzy-provider-item.txt";
  beforeEach(async (t) => {
    for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
      t.mock.method(lumine.shell, method, async () => {});
    const shell = require("electron").shell;
    for (const method of ["openExternal", "openPath", "showItemInFolder"])
      if (!(typeof shell[method]?.mock?.callCount === "function"))
        t.mock.method(shell, method, async () => {});
    t.mock.method(lumine.application, "openWindow", async () => {});
    main = (await lumine.packages.activatePackage("fuzzy-explorer")).mainModule;
    main.ensureSelectList();
    await main.selectList.update({ items: [item] });
    await main.selectList.selectItem(item);
    leases = [];
  });

  afterEach(async () => {
    for (const lease of leases) lease.dispose();
    if (lumine.packages.isPackageLoaded("fuzzy-explorer"))
      await lumine.packages.unloadPackage("fuzzy-explorer");
    await lumine.fileWatchClient.settlePendingTeardown();
    main = leases = null;
  });

  for (const contract of [
    {
      name: "launcher",
      version: "1.0.0",
      command: "choose-opener",
      method: "open",
      argument: () => ({ path: item, pane: lumine.workspace.getCenter().getActivePane() }),
    },
    {
      name: "open-external",
      command: "open-external",
      method: "openExternal",
      argument: () => item,
    },
    { name: "native-clip", command: "copy-file", method: "copyPaths", argument: () => [item] },
  ]) {
    function offer(t) {
      const api = { [contract.method]: t.mock.fn(async () => true) };
      const lease = lumine.packages.serviceHub.provide(
        contract.name,
        contract.version ?? "1.0.0",
        api,
      );
      leases.push(lease);
      return { api, lease };
    }

    async function act() {
      await main.selectList.runAction("fuzzy-explorer:" + contract.command);
    }

    it(`keeps the newer ${contract.name} provider when the older edge withdraws`, async (t) => {
      const older = offer(t);
      const newer = offer(t);
      older.lease.dispose();
      await act();
      assert.deepEqual(
        newer.api[contract.method].mock.calls.map((call) => call.arguments),
        [[contract.argument()]],
      );
      assert.equal(older.api[contract.method].mock.callCount(), 0);
    });

    it(`restores the earlier ${contract.name} provider when the newer edge withdraws`, async (t) => {
      const older = offer(t);
      const newer = offer(t);
      newer.lease.dispose();
      await act();
      assert.deepEqual(
        older.api[contract.method].mock.calls.map((call) => call.arguments),
        [[contract.argument()]],
      );
      assert.equal(newer.api[contract.method].mock.callCount(), 0);
    });

    it(`uses the latest ${contract.name} provider for ordinary actions`, async (t) => {
      const older = offer(t);
      const newer = offer(t);
      await act();
      assert.deepEqual(
        newer.api[contract.method].mock.calls.map((call) => call.arguments),
        [[contract.argument()]],
      );
      assert.equal(older.api[contract.method].mock.callCount(), 0);
    });
  }
});
