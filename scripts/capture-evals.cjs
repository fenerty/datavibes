const assert = require("node:assert/strict");
const {openCatalogRelation}=require("./capture-catalog.cjs");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {run} = require("../cli/datavibes.cjs");

async function captureEvals({page, shot, open}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "datavibes-retail-"));
  const dir = path.join(root, "high-street");
  const dialog = page.locator("#dialog");
  const click = name=>page.getByRole("button",{name,exact:true}).click();
  const command = name=>dialog.getByRole("button",{name,exact:true}).click();
  async function receipts() {
    await page.click('[data-panel="columns"]');
    await openCatalogRelation(page,"gold.receipts");
    await page.click("#catalogTab-quality");
  }
  try {
    await run(["init",dir,"--example","high-street"]);
    const project = await run(["build",dir]);
    assert.equal(project.quality.filter(q=>q.passed).length,28);
    await open("home");
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[type="file"]').setInputFiles(project.output);
    await command("Review project");
    for (const [i,file] of ["sales","refunds"].entries()) {
      await dialog.locator('input[accept=".csv"]').nth(i).setInputFiles(path.join(dir,"data",file+".csv"));
    }
    await command("Open and run");
    await page.locator("#dashboard:not([aria-busy]) .plotPoint").first().waitFor();
    assert.deepEqual((await page.locator(".dashNumber").allTextContents()).map(s=>Number(s.replaceAll(",",""))),
      [1480,174.74,1305.26]);
    await shot("eval-dashboard");
    await receipts();
    await page.getByRole("button",{name:/Edit Sum of silver.accepted_refunds.usd/}).click();
    assert.equal(await dialog.getByLabel("Key in this table").inputValue(),"receipt");
    await shot("eval-reconcile");
    await command("Cancel");
    await click("Edit definition");
    const sql = await page.inputValue("#sql");
    assert.ok(sql.includes("USING (receipt)"));
    await page.fill("#sql",sql.replace("USING (receipt)",
      "ON r.receipt = CASE WHEN s.receipt = '0002' THEN '0001' WHEN s.receipt = '0001' THEN '0002' ELSE s.receipt END"));
    await page.click("#run");
    await page.locator("#results tbody tr").nth(17).waitFor();
    await page.click("#saveView");
    await command("Replace view");
    await dialog.waitFor({state:"hidden"});
    await receipts();
    await click("Run checks");
    await page.locator(".catalogStatus.fail").waitFor();
    assert.equal(await page.locator(".catalogStatus.fail").count(),1);
    await shot("eval-failed");
    await click("View failed rows");
    await page.locator("#results tbody tr").nth(1).waitFor();
    const ids = await page.locator("#results tbody tr td:nth-child(3)").allTextContents();
    assert.deepEqual(ids.sort(),["0001","0002"]);
    await shot("eval-receipts");
  } finally {
    fs.rmSync(root,{recursive:true,force:true});
  }
}

module.exports = {captureEvals};
