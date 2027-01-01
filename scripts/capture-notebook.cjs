// Synthetic cycling tables only. Follow the keys and queries in the notebook exercise.
const assert=require("node:assert/strict");

async function captureNotebook({page,shot,open}) {
  await page.setViewportSize({width:1460,height:1310});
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
  // Choose in reverse order. The unselected query must stay idle.
  await sql.nth(2).locator(".nb-number").click();
  await sql.nth(0).locator(".nb-number").click();
  await page.click("#runSelected");
  await sql.nth(2).locator("td").waitFor();
  assert.deepEqual(await sql.locator("td").allTextContents(),["104","91"]);
  assert.equal(await sql.nth(1).locator(".nb-status").innerText(),"");
  await page.locator("#nbBody").evaluate(body=>body.scrollTop=0);
  await shot("notebook-batch");
  await page.click("#clearCellSelection");
  await page.click("#runAll");
  await page.locator('.nb-cell[data-state="done"]').nth(2).waitFor();
  await page.locator(".nb-note h3").waitFor();
  await page.locator("#nbBody").evaluate(body=>body.scrollTop=0);
  await page.evaluate(()=>scrollTo(0,0));
  assert.deepEqual(await sql.locator("td").allTextContents(),["104","78","91"]);
  const lastValue=await sql.last().locator("td").boundingBox();
  const visible=await page.locator("#nbBody").boundingBox();
  assert.ok(lastValue.y+lastValue.height<=visible.y+visible.height,"Show all three ride totals");
  await shot("notebook");

  // Preview the change across the three active SQL cells. Keep the
  // distinct-distance comparison as written and undo before continuing.
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  await page.keyboard.press("Control+f");
  await dialog.getByLabel("Find",{exact:true}).fill("dv_value");
  await command("Replace");
  await dialog.getByLabel("Replace with").fill("round(dv_value, 1)");
  await dialog.getByLabel("Include cell 3").uncheck();
  await shot("notebook-find",dialog);
  await command("Replace 2 matches");
  assert.equal(await sql.nth(1).locator("textarea").inputValue(),queries[1]);
  assert.equal(await page.locator(".nb-cell.stale").count(),2);
  await page.locator("#nbFeedback").getByRole("button",{name:"Undo"}).click();
  assert.deepEqual(await sql.locator("textarea").evaluateAll(inputs=>inputs.map(el=>el.value)),queries);
  await page.click("#runAll");
  await page.locator('.nb-cell[data-state="done"]').nth(2).waitFor();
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
  const selected=sql.last(),input=selected.locator("textarea");
  await input.focus();
  await input.evaluate(el=>el.setSelectionRange(0,el.value.indexOf("\nWHERE")));
  await input.press("Control+Shift+Enter");
  await selected.locator(".nb-status").filter({hasText:"Selection"}).waitFor();
  assert.equal(await selected.locator("td").innerText(),"104");
  await shot("notebook-selection",selected);
  await input.press("Control+Enter");
  await selected.locator("td").filter({hasText:"91"}).waitFor();
  await page.click("#addSql");
  const last=sql.last();
  await last.locator("textarea").fill("SELECT ride_id, dv_value::INTEGER AS miles,\n       SUM(dv_value) OVER (ORDER BY ride_id)::INTEGER AS running_miles\nFROM silver.rides\nWHERE dv_status = 'accepted'\nORDER BY ride_id");
  await last.locator("textarea").press("Control+Enter");
  async function chart(name,kind,measure){
    await last.getByRole("button",{name:"Add visualization"}).click();
    await dialog.getByLabel("Visualization name").fill(name);
    await dialog.getByLabel("Visualization type").selectOption(kind);
    await dialog.getByLabel("Chart measure").selectOption({label:measure});
    await command("Add");
  }
  await chart("Distance","Bar","miles");
  await chart("Running total","Line","running_miles");
  await last.locator(".previewLine").waitFor();
  await last.getByRole("tab",{name:"Running total"}).press("ArrowLeft");
  await last.locator(".bars b").nth(4).waitFor();
  assert.equal((await last.locator(".bars b").allTextContents()).reduce((n,v)=>n+Number(v),0),91);
  await page.locator("#nbBody").evaluate(body=>body.scrollTop=body.scrollHeight);
  await page.evaluate(()=>scrollTo(0,0));
  await shot("notebook-chart");

  await page.click("#workspaceNav");
  await page.click("#createObject");
  await page.locator("#objectKinds").getByRole("button",{name:"Import notebook"}).click();
  const source=`-- Databricks notebook source
-- MAGIC %md
-- MAGIC # Miles by day
-- MAGIC Which day had the longest ride?
-- COMMAND ----------
SELECT day, miles FROM (VALUES
  ('Mon', 12), ('Wed', 24), ('Sat', 18)
) AS rides(day, miles)
ORDER BY miles DESC`;
  await dialog.locator('input[type=file]').setInputFiles({name:"Weekly rides.sql",mimeType:"text/plain",buffer:Buffer.from(source)});
  await command("Import");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await page.locator(".nb-cell").count(),2);
  assert.equal(await page.locator(".nb-note h3").innerText(),"Miles by day");
  assert.equal(await page.locator(".nb-result:visible").count(),0);
  await page.setViewportSize({width:1360,height:770});
  await shot("notebook-source");
  await page.click("#runAll");
  await page.locator(".nb-cell td").first().waitFor();
  assert.deepEqual(await page.locator(".nb-cell td").allTextContents(),["Wed","24","Sat","18","Mon","12"]);
  const time=page.locator(".nb-status time"),when=await time.getAttribute("datetime");
  const tab=name=>page.locator("#openTabs .item-select").filter({hasText:name}).click();
  await tab("How far did I ride?");
  await last.locator(".bars b").nth(4).waitFor();
  await tab("Weekly rides");
  assert.equal(await time.getAttribute("datetime"),when);
  await page.click("#nbRunOptions");
  await shot("notebook-clear");
  await page.click("#nbClearOutputs");
  assert.equal(await page.locator(".nb-result:visible").count(),0);
  await tab("How far did I ride?");
  await last.locator(".bars b").nth(4).waitFor();
  await tab("Weekly rides");
  async function title(cell,name) {
    await cell.getByRole("button",{name:"Cell actions"}).click();
    await cell.getByRole("button",{name:"Add title"}).click();
    const field=cell.getByRole("textbox",{name:"Cell title"});
    await field.fill(name);
    await field.press("Enter");
    assert.equal(await cell.locator(".nb-title").innerText(),name);
  }
  await title(sql.first(),"Rank daily rides");
  await page.click("#addText");
  const notes=page.locator('.nb-cell[data-type="text"]');
  await notes.last().locator("textarea").fill("## Check the week");
  await page.click("#addSql");
  const total=sql.last();
  await title(total,"Three-day total");
  await total.locator("textarea").fill("SELECT 12 + 24 + Saturday AS miles");
  await page.click("#nbOutline");
  assert.match(await page.locator("#nbSteps").innerText(),/Rank daily rides[\s\S]+Three-day total/);
  await notes.last().getByRole("button",{name:"Collapse section"}).click();
  assert.ok(await total.isHidden());
  assert.ok(await sql.first().isVisible());
  await page.locator("#nbBody").evaluate(body=>body.scrollTop=0);
  await shot("notebook-sections");
  await notes.first().getByRole("button",{name:"Collapse section"}).click();
  assert.equal(await page.locator(".nb-cell:visible").count(),1);
  await page.click("#runAll");
  await total.locator(".nb-error").waitFor();
  assert.match(await total.locator(".nb-error").innerText(),/Saturday/);
  assert.equal(await sql.first().locator("td").nth(1).innerText(),"24");
  await total.locator("textarea").fill("SELECT 12 + 24 + 18 AS miles");
  await page.locator("#nbFeedback").getByText("Run from here").click();
  await total.locator("td").waitFor();
  assert.equal(await total.locator("td").innerText(),"54");
}

module.exports={captureNotebook};
