// Synthetic cycling tables only. Exercise the same keys and queries as chapter 10.
const assert=require("node:assert/strict");

async function captureNotebook({page,shot,open}) {
  await page.setViewportSize({width:1360,height:1000});
  await open();
  await page.click("#newMenu");
  await page.click("#newNotebook");
  await page.fill("#notebookName","How far did I ride?");
  await page.press("#notebookName","Enter");
  await page.locator(".nb-cell select").selectOption("text");
  await page.fill(".nb-cell textarea","Thursday appears in both files. Which counting rule keeps Sunday’s ride?");
  const queries=[
    "SELECT sum(dv_value)::INT AS all_rows FROM silver.rides",
    "SELECT sum(DISTINCT dv_value)::INT AS by_distance FROM silver.rides",
    "SELECT sum(dv_value)::INT AS by_ride FROM silver.rides WHERE dv_status = 'accepted'"
  ];
  const sql=page.locator('.nb-cell[data-type="sql"]');
  for (const [i,query] of queries.entries()) {
    await page.click("#addSql");
    await sql.nth(i).locator("textarea").fill(query);
  }
  await page.click("#runAll");
  await page.locator('.nb-cell[data-state="done"]').nth(2).waitFor();
  assert.deepEqual(await sql.locator("td").allTextContents(),["104","78","91"]);
  await shot("notebook");
  await sql.nth(1).locator("textarea").fill(queries[1].replace("dv_value","distance"));
  await page.click("#runAll");
  await sql.nth(1).locator(".nb-error").waitFor();
  assert.match(await sql.last().locator(".nb-status").innerText(),/Not run/);
  await shot("notebook-error");
  await sql.nth(1).locator("textarea").fill(queries[1]);
  await page.click("#runAll");
  await page.locator('.nb-cell[data-state="done"]').nth(2).waitFor();
  assert.deepEqual(await sql.locator("td").allTextContents(),["104","78","91"]);
}

module.exports={captureNotebook};
