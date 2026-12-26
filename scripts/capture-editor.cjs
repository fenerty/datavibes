const assert=require("node:assert/strict");

// Chapter 13 keeps the ride list and the total together in a new query.
async function captureEditor({page,open,shot}) {
  await page.setViewportSize({width:1360,height:630});
  await open();
  const sql=page.locator("#sql");
  const command=name=>page.locator("#dialog").getByRole("button",{name,exact:true}).click();
  const results=page.locator("#results tbody td");
  const parameter=page.locator("#queryParameters");
  const value=parameter.getByLabel("Value for max_miles");
  const kind=parameter.getByLabel("Type for max_miles");
  const advance=seconds=>page.clock.setFixedTime(new Date(Date.UTC(2026,2,31,15,0,seconds)));
  const bad=`SELECT weekday, distance::INT AS miles
FROM silver.rides
WHERE dv_status = 'accepted'
ORDER BY ride_id;`;
  const sum=`SELECT sum(dv_value)::INT AS miles
FROM silver.rides
WHERE dv_status = 'accepted'
  AND dv_value < :max_miles;`;

  await page.click("#newMenu");
  await page.click("#newQuery");
  await sql.fill(bad);
  await page.click("#run");
  await page.locator("#notice",{hasText:/distance/}).waitFor();

  const start=bad.indexOf("distance");
  await sql.focus();
  await sql.evaluate((el,i)=>el.setSelectionRange(i,i+"distance".length),start);
  await page.keyboard.insertText("dv_");
  await sql.press("Control+Space");
  const option=page.getByRole("listbox",{name:"SQL suggestions"}).getByRole("option").filter({hasText:"dv_value"});
  await option.waitFor();
  const index=await option.evaluate(el=>[...el.parentElement.children].indexOf(el));
  for (let i=0;i<index;i++) await sql.press("ArrowDown");
  assert.equal(await option.getAttribute("aria-selected"),"true");
  await shot("editor-completion");
  await sql.press("Enter");
  const rows=await sql.inputValue();
  assert.equal(rows,bad.replace("distance",'"dv_value"'));
  await advance(12);
  await sql.press("Control+Enter");
  await results.first().waitFor();
  assert.deepEqual(await results.allTextContents(),["Mon","30","Tue","25","Thu","13","Sat","10","Sun","13"]);

  await page.setViewportSize({width:1360,height:850});
  const both=rows+"\n\n"+sum;
  await sql.fill(both);
  await kind.selectOption("number");
  await value.fill("15");
  await page.click("#saveQuery");
  await page.locator("#dialog").getByLabel("Name",{exact:true}).fill("Ride distances");
  await command("Save");
  await sql.evaluate((el,i)=>{el.focus();el.setSelectionRange(i,el.value.length);},both.indexOf(sum));
  const run=page.getByRole("button",{name:"Run selection",exact:true});
  await advance(28);
  await run.click();
  await results.first().waitFor();
  assert.deepEqual(await results.allTextContents(),["36"]);
  await sql.focus();
  await shot("editor-parameter");
  await value.fill("31");
  assert.equal(await results.count(),0);
  await advance(42);
  await run.click();
  await results.first().waitFor();
  assert.deepEqual(await results.allTextContents(),["91"]);

  await page.click("#historyNav");
  await page.setViewportSize({width:1360,height:680});
  const history=page.locator("#historyList");
  const detail=page.locator("#historyDetail");
  assert.deepEqual(await history.locator(".query-state").allTextContents(),["Finished","Finished","Finished","Failed"]);
  await history.locator(".history-link").first().click();
  assert.equal(await detail.locator(".history-sql").textContent(),sum);
  await shot("editor-history");
  await detail.getByRole("button",{name:"Measure plan"}).click();
  await page.locator("#dialog").getByLabel("Value for max_miles").fill("15");
  await command("Measure plan");
  await page.locator("#planSummary",{hasText:"Measured rerun"}).waitFor();
  await page.click("#closePlan");

  await detail.getByRole("button",{name:"Open in editor"}).click();
  assert.equal(await sql.inputValue(),sum);
  assert.equal(await kind.inputValue(),"number");
  assert.equal(await value.inputValue(),"");
  assert.equal(await results.count(),0);
  await page.locator("#openTabs").getByTitle("Ride distances",{exact:true}).click();
  assert.equal(await sql.inputValue(),both);
  await page.click("#historyNav");
  await page.locator("#historyFilter").selectOption("Failed");
  await history.locator(".history-link").click();
  await detail.locator(".history-error",{hasText:"distance"}).waitFor();
  await detail.getByRole("button",{name:"Open in editor"}).click();
  assert.equal(await sql.inputValue(),bad);
  await page.setViewportSize({width:1360,height:850});
  await sql.fill(rows+"\nSELECT count(*) AS rides FROM silver.rides WHERE dv_status = 'accepted';");
  await page.click("#run");
  await page.getByRole("button",{name:"Result 1",exact:true}).click();
  await page.locator("#results th button").last().click();
  assert.equal(await results.count(),10);
  await shot("editor-results");
}

module.exports={captureEditor};
