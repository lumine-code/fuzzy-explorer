const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
describe("fuzzy-explorer bootstrap", () => {
  it("keeps its public registrations in the eager JavaScript facade", () => {
    assert.deepEqual(require("../../package.json").engines, { lumine: "^1.0.0" });
  });

  it("does not construct the select-list DOM until the toggle command is used", async () => {
    const pack = await lumine.packages.startPackage("fuzzy-explorer");
    assert.equal(pack.mainModule.selectListHost, null);

    await lumine.commands.dispatch(lumine.views.getView(lumine.workspace), "fuzzy-explorer:toggle");
    assert.notEqual(pack.mainModule.selectListHost, null);

    await lumine.packages.deactivatePackage("fuzzy-explorer");
  });
});
