const assert = require("node:assert/strict");

// The initial cycling workspace needs no project file or source permissions.
async function captureCatalog({page,shot,open}) {
  await open();
  const panel = page.locator("#inspect"), dialog = page.locator("#dialog");
  const click = name => panel.getByRole("button",{name,exact:true}).click();
  const command = name => dialog.getByRole("button",{name,exact:true}).click();
  const field = name => dialog.getByLabel(name,{exact:true});
  const tab = name => panel.getByRole("tab",{name,exact:true}).click();
  async function describe(target, description, ...tags) {
    await click(target);
    await field("Description").fill(description);
    for (const tag of tags) {
      await field("Tag").fill(tag);
      await command("Add");
    }
    await command("Save changes");
  }
  await page.locator("#tree .silver button").first().click();
  await describe("Edit details","One row per exported entry, including repeats. Use accepted rides for weekly totals.",
    "cycling","training");
  await describe("Edit ride_id","Original identifier with leading zeros.","identifier");
  await describe("Edit miles","Distance as recorded in the export.");
  await describe("Edit dv_value","Distance converted to a number.","miles");
  await describe("Edit dv_status","Reason a row was accepted or flagged.","quality");
  await shot("catalog-overview");
  await click("dv_value");
  await panel.getByText("bronze.rides_b",{exact:true}).waitFor();
  assert.equal(await panel.locator(".flow").getByText("miles",{exact:true}).count(),2);
  await shot("catalog-lineage");
  await tab("Quality");
  for (const [column,type] of [["ride_id","not_blank"],["ride_id","unique"],["dv_value","range"]]) {
    await click("Add expectation");
    await field("Column").selectOption(column);
    await field("Expectation").selectOption(type);
    if (type === "range") await field("Minimum").fill("0");
    await command("Add expectation");
  }
  await click("Run checks");
  await panel.getByText("Failed",{exact:true}).waitFor();
  assert.equal(await panel.getByText("Passed",{exact:true}).count(),2);
  await shot("catalog-quality");
  await click("View failed rows");
  await page.locator("#results tbody tr").nth(1).waitFor();
  const ids = await page.locator("#results tbody tr td:first-child").allTextContents();
  assert.deepEqual(ids,["003","003"]);
}

module.exports = {captureCatalog};
