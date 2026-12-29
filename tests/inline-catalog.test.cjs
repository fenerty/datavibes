const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {testPage}=require("./helpers/browser.cjs");

async function demo(t,width){
  const page=await testPage(t,{viewport:{width,height:850}});
  page.setDefaultTimeout(12000);
  const issues=[];
  page.on("pageerror",e=>issues.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url()))issues.push(r.url());});
  t.after(()=>assert.deepEqual(issues,[]));
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  return page;
}

test("browse by type and insert over a backward selection without changing the last result",async t=>{
  const page=await demo(t,1024);
  const sql=page.locator("#sql"),filter=page.locator("#find"),tree=page.locator("#tree");
  const original=await sql.inputValue(),previous=await page.locator("#results tbody").innerText();
  await sql.evaluate(el=>{const start=el.value.indexOf("all_rows");el.focus();el.setSelectionRange(start,start+8,"backward");});
  await page.selectOption("#catalogKind","view");
  assert.equal(await tree.locator("[data-relation]").count(),2);
  await filter.fill("by_ride_id");
  const view=tree.locator('[data-relation="gold.weekly_miles"]');
  const name=view.locator(".relationName");
  const before=await name.boundingBox();
  await name.hover();
  assert.equal((await name.boundingBox()).height,before.height);
  await name.press("Enter");
  assert.ok(await sql.isVisible());
  assert.equal(await page.locator("#results tbody").innerText(),previous);
  assert.equal(await sql.evaluate(el=>el.selectionDirection),"backward");
  await view.getByRole("button",{name:"Insert gold.weekly_miles.by_ride_id",exact:true}).press("Enter");
  assert.equal(await sql.inputValue(),original.replace("all_rows",'"by_ride_id"'));
  assert.equal(await page.locator("#results tbody").innerText(),previous);
  await page.locator("#previousRun:visible").waitFor();
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),original);
  await filter.fill("missing_named_column");
  assert.equal(await tree.innerText(),"No matches");
  await filter.fill("weekly_miles");
  await view.locator(".catalogOpen").first().press("Enter");
  await page.locator("#catalogTab-columns").waitFor();
});

test("a narrow schema browser copies or inserts quoted names and returns to the active editor",async t=>{
  const page=await demo(t,375);
  await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:async value=>{window.copied=value;}}}));
  const sql=page.locator("#sql");
  await sql.fill('SELECT 10 AS "Gross ""USD"""');
  await page.click("#saveView");
  const dialog=page.locator("#dialog");
  await dialog.getByRole("combobox",{name:"Schema",exact:true}).selectOption("silver");
  await dialog.getByLabel("View name").fill("prices");
  await dialog.getByRole("button",{name:"Save view",exact:true}).click();
  await dialog.waitFor({state:"hidden"});
  await page.locator("#run:enabled").waitFor();
  await sql.fill("SELECT  FROM ");
  await sql.evaluate(el=>el.setSelectionRange(7,7));
  await page.click("#browse");
  const view=page.locator('[data-relation="silver.prices"]');
  await view.locator(".relationName").click();
  const act=label=>view.getByRole("button",{name:label,exact:true}).click();
  await act("Copy silver.prices");
  assert.equal(await page.evaluate(()=>window.copied),'silver."prices"');
  assert.equal(await sql.inputValue(),"SELECT  FROM ");
  await act('Insert silver.prices.Gross "USD"');
  assert.equal(await sql.inputValue(),'SELECT "Gross ""USD""" FROM ');
  assert.equal(await page.locator("#browse").getAttribute("aria-expanded"),"false");
  await sql.press("Control+End");
  await page.click("#browse");
  await act("Insert silver.prices");
  await page.click("#run");
  await page.locator("#results td").filter({hasText:/^10$/}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test("long view names keep failed checks visible when inline actions appear",async t=>{
  const page=await demo(t,1024);
  const name="monthly_revenue_by_household";
  await page.fill("#sql","SELECT 1 AS revenue UNION ALL SELECT 1");
  await page.click("#saveView");
  const dialog=page.locator("#dialog");
  const press=(parent,name)=>parent.getByRole("button",{name,exact:true}).click();
  await dialog.getByRole("combobox",{name:"Schema",exact:true}).selectOption("gold");
  await dialog.getByLabel("View name").fill(name);
  await press(dialog,"Save view");
  await dialog.waitFor({state:"hidden"});
  const row=page.locator('[data-relation="gold.'+name+'"]');
  await row.locator(".catalogOpen").first().press("Enter");
  await page.click("#catalogTab-quality");
  const panel=page.locator("#inspect");
  await press(panel,"Add expectation");
  await dialog.getByLabel("Column").selectOption("revenue");
  await dialog.getByLabel("Expectation").selectOption("unique");
  await press(dialog,"Add expectation");
  await press(panel,"Run checks");
  await row.locator(".qualityWarning").waitFor();
  await page.click('[data-panel="editor"]');
  await row.locator(".relationName").hover();
  assert.ok(await row.locator(".qualityWarning").evaluate(b=>
    b.getBoundingClientRect().right<=b.closest("button").getBoundingClientRect().right));
});
