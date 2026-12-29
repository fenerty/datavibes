const assert = require("node:assert/strict");
const {openCatalogRelation}=require("./capture-catalog.cjs");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {execFileSync} = require("node:child_process");

// Always generate the example in a fresh directory. Never capture a contributor's project.
async function captureCli({page, shot, open}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "datavibes-guide-"));
  const dir = path.join(temp, "ride-lab");
  const cli = path.join(__dirname, "../cli/datavibes.cjs");
  const dialog = page.locator("#dialog");
  const command = name=>dialog.getByRole("button", {name, exact:true}).click();
  async function counters(miles, rides) {
    await page.locator("#dashboard:not([aria-busy]) .plotPoint").first().waitFor();
    const values = await page.locator(".dashNumber").allTextContents();
    assert.deepEqual(values.slice(0,2), [String(miles), String(rides)]);
  }

  try {
    execFileSync(process.execPath, [cli, "init", dir, "--example", "rides"]);
    execFileSync(process.execPath, [cli, "build", dir]);
    await open("home");
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[type="file"]').setInputFiles(path.join(dir, "ride-lab.datavibes.json"));
    await command("Review project");
    await dialog.locator('input[accept=".csv"]').setInputFiles(path.join(dir, "data/rides.csv"));
    await dialog.getByText("Expected columns", {exact:true}).click();
    await shot("cli-open", dialog);
    await dialog.getByText("Review SQL and settings", {exact:true}).click();
    assert.match(await dialog.innerText(), /FROM silver\.rides/);
    await command("Open and run");
    await counters(91, 5);

    await page.click('[data-panel="columns"]');
    await page.click("#catalogTab-lineage");
    await openCatalogRelation(page,"gold.ride_log");
    await page.locator(".flow").getByText("silver.rides", {exact:true}).waitFor();
    await shot("cli-lineage");

    await page.getByRole("button", {name:"Edit definition"}).click();
    const sql = await page.inputValue("#sql");
    const where = "WHERE dv_status = 'accepted'";
    assert.ok(sql.includes(where));
    await page.fill("#sql", sql.replace(where, where + " AND dv_value < 15"));
    await page.click("#run");
    await page.locator("#results tbody tr").nth(2).waitFor();
    assert.equal(await page.locator("#results tbody tr").count(), 3);
    await shot("cli-edit");
    await page.click("#saveView");
    await command("Replace view");
    await dialog.waitFor({state:"hidden"});
    await page.click("#dashboards:enabled");
    await counters(36, 3);
  } finally {
    fs.rmSync(temp, {recursive:true, force:true});
  }
}

module.exports = {captureCli};
