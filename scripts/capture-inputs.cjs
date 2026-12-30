const assert=require("node:assert/strict");

async function captureInputs({page,shot,open}) {
  await page.setViewportSize({width:1360,height:940});
  await open();
  await page.click("#newMenu");
  await page.click("#newNotebook");
  await page.fill("#notebookName","Short rides");
  await page.press("#notebookName","Enter");
  const sql=page.locator('.nb-cell[data-type="sql"]');
  for (const [i,metric] of ["count(*) AS rides","sum(dv_value)::INT AS miles"].entries()) {
    if (i) await page.click("#addSql");
    await sql.nth(i).locator("textarea").fill(
      "SELECT "+metric+" FROM silver.rides\nWHERE dv_status = 'accepted' AND dv_value < :max_miles"
    );
  }
  const input=page.locator("#nbParameters input");
  assert.equal(await input.count(),1);
  await page.locator("#nbParameters select").selectOption("number");
  for (const [limit,expected] of [["15",["3","36"]],["31",["5","91"]]]) {
    await input.fill(limit);
    await page.click("#runAll");
    await page.locator('.nb-cell[data-state="done"]').nth(1).waitFor();
    assert.deepEqual(await sql.locator("td").allTextContents(),expected);
    if (limit==="15") await shot("shared-input");
  }
}

module.exports={captureInputs};
