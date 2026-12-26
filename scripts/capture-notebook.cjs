// Synthetic cycling tables only. Exercise the same keys and queries as chapter 10.
const assert=require("node:assert/strict");

async function captureNotebook({page,shot,open}) {
  await page.setViewportSize({width:1460,height:1160});
  await open();
  await page.click("#newMenu");
  await page.click("#newNotebook");
  await page.fill("#notebookName","How far did I ride?");
  await page.press("#notebookName","Enter");
  await page.locator(".nb-cell select").selectOption("text");
  await page.fill(".nb-cell textarea","# Count each ride once\n- Thursday appears in both files.\n- Which rule keeps Sunday’s ride?");
  const queries=[
    "SELECT sum(dv_value)::INT AS all_rows FROM silver.rides",
    "SELECT sum(DISTINCT dv_value)::INT AS by_distance FROM silver.rides",
    "SELECT sum(dv_value)::INT AS by_ride\nFROM silver.rides\nWHERE dv_status = 'accepted'"
  ];
  const sql=page.locator('.nb-cell[data-type="sql"]');
  for (const [i,query] of queries.entries()) {
    await page.click("#addSql");
    await sql.nth(i).locator("textarea").fill(query);
  }
  await page.click("#runAll");
  await page.locator('.nb-cell[data-state="done"]').nth(2).waitFor();
  await page.locator(".nb-note h3").waitFor();
  await page.locator("#nbBody").evaluate(body=>body.scrollTop=0);
  await page.evaluate(()=>scrollTo(0,0));
  assert.deepEqual(await sql.locator("td").allTextContents(),["104","78","91"]);
  await shot("notebook");
  await sql.nth(1).locator("textarea").fill(queries[1].replace("dv_value","distance"));
  await page.click("#runAll");
  await sql.nth(1).locator(".nb-error").waitFor();
  assert.match(await sql.last().locator(".nb-status").innerText(),/Not run/);
  await page.click("#nbOutline");
  await page.locator("#nbSteps [data-state=failed]").press("Enter");
  await page.locator("#nbFeedback").getByText("Cell 3 failed").click();
  await page.evaluate(()=>scrollTo(0,0));
  await shot("notebook-error");
  await sql.nth(1).locator("textarea").fill(queries[1]);
  await page.locator("#nbFeedback").getByText("Run from here").click();
  await page.locator('.nb-cell[data-state="done"]').nth(2).waitFor();
  assert.deepEqual(await sql.locator("td").allTextContents(),["104","78","91"]);
  await page.click("#addSql");
  const last=sql.last();
  await last.locator("textarea").fill("SELECT ride_id, dv_value::INTEGER AS miles\nFROM silver.rides\nWHERE dv_status = 'accepted'\nORDER BY ride_id");
  await last.locator("textarea").press("Control+Enter");
  await last.getByRole("button",{name:"Bar",exact:true}).click();
  await last.locator(".bars b").nth(4).waitFor();
  assert.equal((await last.locator(".bars b").allTextContents()).reduce((n,v)=>n+Number(v),0),91);
  await page.locator("#nbBody").evaluate(body=>body.scrollTop=body.scrollHeight);
  await page.evaluate(()=>scrollTo(0,0));
  await shot("notebook-chart");
}

module.exports={captureNotebook};
