const test = require("node:test");
const {openHome,openCycling}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {testPage}=require("./helpers/browser.cjs");
const {captureCatalog,openCatalogRelation}=require("../scripts/capture-catalog.cjs");

async function workspace(t) {
  const page = await testPage(t,{acceptDownloads:true});
  const unexpected = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror",e=>unexpected.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) unexpected.push(r.url());});
  const dialog = page.locator("#dialog");
  const panel = page.locator("#inspect");
  const control = (scope,name)=>scope.getByRole("button",{name,exact:true});
  const command = name=>control(dialog,name).click();
  const click = name=>control(panel,name).click();
  const tab = name=>panel.getByRole("tab",{name,exact:true});
  const field = name=>dialog.getByLabel(name,{exact:true});
  const checkRows = panel.locator(".catalogQuality tbody tr");
  const save = async()=>{
    await page.click("#saveProject");
    const [download] = await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return JSON.parse(fs.readFileSync(await download.path(),"utf8"));
  };
  const load = async project=>{
    await page.click("#project");
    await command("Open project");
    await dialog.locator("input").setInputFiles({
      name:"practice.datavibes.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(project))
    });
    await command("Review project");
    await command("Open and run");
    await dialog.waitFor({state:"hidden"});
  };
  const fits = async(width)=>{
    await page.setViewportSize({width,height:840});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow at "+width);
    assert.ok(await panel.locator(".catalogGrid").evaluateAll(grids=>grids.every(g=>g.scrollWidth<=g.clientWidth)),
      "catalog grid overflow at "+width);
  };
  await openCycling(page);
  return {page,dialog,panel,unexpected,control,command,click,tab,field,checkRows,save,load,fits};
}

test("catalog edits, quality checks, exception rows, and value lineage survive an offline project round trip",
  {timeout:120000}, async t => {
  const {page,dialog,panel,unexpected,control,command,click,tab,field,checkRows,save,load,fits} = await workspace(t);
  await openCatalogRelation(page,"silver.rides");
  await click("Edit details");
  const description = "One row per <b>ride</b>, including repeats.";
  await field("Description").fill(description);
  await field("Tag").fill("training");
  await field("Tag").press("Enter");
  await field("Tag").fill("remove me");
  await command("Add");
  await command("Remove tag remove me");
  await command("Save changes");
  assert.equal(await panel.locator(".catalogDescription").textContent(),description);
  assert.equal(await panel.locator("b").count(),0);
  await click("Edit ride_id");
  await field("Description").fill("Identifier with leading zeros.");
  await field("Tag").fill("key");
  await command("Save changes");
  await panel.getByLabel("Filter columns").fill("leading");
  assert.equal(await panel.locator("tbody tr:visible").count(),1);
  await click("Edit ride_id");
  await field("Description").fill("Discard me");
  await command("Cancel");
  assert.match(await panel.innerText(),/leading zeros/);

  await tab("Overview").press("ArrowRight");
  await panel.locator("#sample tbody tr").first().waitFor();
  assert.equal(await page.locator(":focus").getAttribute("id"),"catalogTab-sample");
  await page.keyboard.press("End");
  assert.equal(await page.locator(":focus").getAttribute("id"),"catalogTab-lineage");
  await panel.getByLabel("Trace column").selectOption("dv_value");
  const links = panel.locator(".flow");
  await links.getByText("bronze.rides_a",{exact:true}).waitFor();
  assert.equal(await links.getByText("miles",{exact:true}).count(),2);
  assert.ok(await links.getByText("gold.weekly_miles",{exact:true}).count()>=1);
  await links.getByText("bronze.rides_b",{exact:true}).click();
  assert.equal(await panel.getByLabel("Trace column").inputValue(),"miles");
  await links.getByText("dv_value",{exact:true}).click();
  assert.equal(await panel.getByLabel("Trace column").inputValue(),"dv_value");

  await tab("Quality").click();
  await click("Add expectation");
  await field("Column").selectOption("ride_id");
  await field("Expectation").selectOption("unique");
  await command("Add expectation");
  await click("Add expectation");
  await field("Column").selectOption("dv_value");
  await field("Expectation").selectOption("range");
  await field("Minimum").fill("12.5");
  await field("Maximum").fill("10");
  await command("Add expectation");
  await dialog.locator("#error:visible").waitFor();
  await field("Minimum").fill("0");
  await field("Maximum").fill("30");
  await command("Add expectation");
  await click("Run checks");
  await checkRows.getByText("Failed",{exact:true}).waitFor();
  assert.equal(await checkRows.getByText("Passed",{exact:true}).count(),1);
  assert.equal(await checkRows.filter({hasText:"ride_id"}).locator("td").nth(2).textContent(),"2");
  // Inspect pending state in the same browser task, before the worker responds.
  const stale = await control(panel,"Run checks").evaluate(b=>{
    b.click();
    return document.querySelector(".catalogQuality").checkVisibility();
  });
  assert.equal(stale,false);
  await checkRows.getByText("Failed",{exact:true}).waitFor();

  const project = await save();
  assert.equal(project.version,6);
  assert.equal(project.workspace.panel,"quality");
  const entry = project.annotations.find(a=>a.table==="silver.rides" && !a.column);
  assert.deepEqual(entry.tags,["training"]);
  const id = project.annotations.find(a=>a.column==="ride_id");
  assert.deepEqual(id.expectations,[{type:"unique"}]);
  assert.deepEqual(id.tags,["key"]);
  assert.doesNotMatch(JSON.stringify(project.annotations),/failed|passed|total|Discard me/);
  await openHome(page);
  await load(project);
  await checkRows.getByText("Failed",{exact:true}).waitFor();
  await click("View failed rows");
  await page.locator("#results tbody tr").nth(1).waitFor();
  assert.equal(await page.locator("#results tbody tr").count(),2);
  assert.match(await page.inputValue("#sql"),/QUALIFY/);

  await page.click('[data-panel="columns"]');
  await click("ride_id");
  assert.equal(await panel.getByLabel("Trace column").inputValue(),"ride_id");
  await page.click("#theme");
  for (const width of [320,390,768,1024]) await fits(width);
  await fits(320);
  assert.equal(await page.locator("#sidebar").isVisible(),false);
  await page.click("#browse");
  assert.equal(await page.locator("#sidebar").isVisible(),true);
  await openCatalogRelation(page,"silver.rides");
  assert.equal(await page.locator("#sidebar").isVisible(),false);
  await tab("Overview").click();
  await fits(320);
  await tab("Quality").click();
  await fits(320);
  await click("Remove Unique on ride_id");
  await command("Remove");
  assert.equal(await checkRows.count(),1);
  const edited = await save();
  assert.equal(edited.annotations.find(a=>a.column==="ride_id").expectations,undefined);
  assert.deepEqual(unexpected,[]);
});

test("requiring a check for dashboard exports survives reopening and can be turned off", {timeout:60000}, async t => {
  const {page,unexpected,command,click,tab,field,checkRows,save,load,fits} = await workspace(t);
  await openCatalogRelation(page,"silver.rides");
  await tab("Quality").click();
  await click("Add expectation");
  const required = field("Block dashboard export");
  assert.equal(await required.isChecked(),false);
  await field("Column").selectOption("dv_value");
  await field("Expectation").selectOption("range");
  await field("Maximum").fill("20");
  await required.press("Space");
  await command("Add expectation");
  await checkRows.getByText("Required for export").waitFor();
  await fits(320);
  await fits(1280);
  const project = await save();
  assert.equal(project.version,14);
  assert.deepEqual(project.annotations[0].expectations,[{type:"range",max:"20",blockExport:true}]);
  await load(project);
  await checkRows.getByText("Failed",{exact:true}).waitFor();
  await click("Edit At most 20 on dv_value");
  assert.equal(await required.isChecked(),true);
  await required.uncheck();
  await command("Cancel");
  await click("Edit At most 20 on dv_value");
  assert.equal(await required.isChecked(),true);
  await required.uncheck();
  await command("Save changes");
  await checkRows.getByText("Not run",{exact:true}).waitFor();
  assert.equal(await checkRows.getByText("Required for export").count(),0);
  assert.deepEqual((await save()).annotations[0].expectations,[{type:"range",max:"20"}]);
  assert.deepEqual(unexpected,[]);
});

test("people can configure and repair cross-table expectations without writing SQL", {timeout:90000}, async t => {
  const {page,dialog,unexpected,command,click,tab,field,checkRows,save,load,fits} = await workspace(t);
  await load({version:1,sample:false,inputs:[],views:[
    {layer:"silver",name:"refunds",sql:"SELECT '001' AS order_id, 20 AS usd UNION ALL SELECT '001', 5"},
    {layer:"gold",name:"receipts",sql:`SELECT '001' AS receipt, 'Partial' AS kind, 100 AS gross_usd,
      25 AS refunded_usd, 75 AS net_usd, 1::DOUBLE AS approximate
      UNION ALL SELECT '002', 'None', 30, 0, 30, 1`}
  ]});
  await openCatalogRelation(page,"gold.receipts");
  await tab("Quality").click();
  async function add(column, type) {
    await click("Add expectation");
    await field("Column").selectOption(column);
    await field("Expectation").selectOption(type);
  }
  await add("kind","accepted_values");
  await field("Accepted values").fill("Partial\nPartial");
  await command("Add expectation");
  await dialog.locator("#error:visible").waitFor();
  await field("Accepted values").fill("Partial\nNone\n");
  await command("Add expectation");
  await add("receipt","relationship");
  await field("Reference table").selectOption("silver.refunds");
  assert.equal(await field("Reference column").locator("option[value=usd]").count(),0);
  await field("Reference column").selectOption("order_id");
  await command("Add expectation");
  await add("net_usd","balance");
  assert.equal(await field("Total column").locator("option[value=approximate]").count(),0);
  await field("Total column").selectOption("gross_usd");
  await field("Subtract column").selectOption("refunded_usd");
  await command("Add expectation");
  await add("refunded_usd","reconcile");
  await field("Detail table").selectOption("silver.refunds");
  await field("Column to sum").selectOption("usd");
  await field("Key in this table").selectOption("receipt");
  await field("Key in detail table").selectOption("order_id");
  await fits(320);
  assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth));
  await command("Add expectation");
  await fits(1350);
  await click("Run checks");
  await checkRows.getByText("Failed",{exact:true}).waitFor();
  assert.equal(await checkRows.getByText("Passed",{exact:true}).count(),3);
  const project = await save();
  assert.equal(project.version,7);
  await load(project);
  await checkRows.getByText("Failed",{exact:true}).waitFor();
  await click("View failed rows");
  await page.locator("#results tbody tr").first().waitFor();
  assert.deepEqual(await page.locator("#results tbody tr td:first-child").allTextContents(),["002"]);
  await page.click('[data-panel="columns"]');
  await tab("Quality").click();
  await checkRows.filter({hasText:"Sum of silver.refunds.usd"}).getByRole("button",{name:/^Edit /}).click();
  assert.equal(await field("Key in detail table").inputValue(),"order_id");
  await field("Key in this table").selectOption("gross_usd");
  assert.equal(await field("Key in detail table").inputValue(),"");
  await field("Key in this table").selectOption("kind");
  await field("Key in detail table").selectOption("order_id");
  await command("Save changes");
  assert.equal(await checkRows.getByText("Not run",{exact:true}).count(),4);
  await click("Run checks");
  await checkRows.filter({hasText:"Sum of silver.refunds.usd"}).getByText("Failed",{exact:true}).waitFor();
  assert.equal(await checkRows.getByText("Passed",{exact:true}).count(),2);
  for (const width of [1024,768,390,320]) await fits(width);
  assert.deepEqual(unexpected,[]);
});

test("search selects the exact column across tabs and navigation follows the graph out of filtered results",
  {timeout:90000}, async t=>{
  const {page,panel,dialog,unexpected,click,tab,field,command,fits}=await workspace(t);
  await page.fill("#find","by_ride_id");
  const weekly=page.locator('[data-relation="gold.weekly_miles"]');
  await weekly.locator(".relationName").click();
  await weekly.getByRole("button",{name:"Open gold.weekly_miles.by_ride_id in Catalog",exact:true}).press("Enter");
  assert.equal(await panel.locator("button:focus").textContent(),"by_ride_id");
  await tab("Sample data").click();
  const cell=panel.locator("#sample td.catalogSelected");
  await cell.waitFor();
  assert.equal(await cell.textContent(),"91");
  await tab("Profile").click();
  assert.equal(await page.inputValue("#catalogProfile"),"by_ride_id");
  await tab("Lineage").click();
  await panel.getByRole("group",{name:"silver.rides",exact:true}).getByRole("button",{name:"dv_value",exact:true}).click();
  assert.equal(await page.inputValue("#find"),"");
  assert.equal(await page.inputValue("#catalogTrace"),"dv_value");
  assert.equal(await page.locator("#tree [aria-current]").innerText(),"rides");
  await page.click("#catalogReturn");
  assert.equal(await page.inputValue("#catalogTrace"),"by_ride_id");
  await panel.getByLabel("Trace column").selectOption("");
  assert.equal(await page.inputValue("#catalogTrace"),"");
  await tab("Overview").click();
  await click("Edit by_ride_id");
  await field("Tag").fill("All tags");
  await field("Tag").press("Enter");
  await field("Tag").fill("clean distance");
  await command("Save changes");
  await page.keyboard.press("Control+k");
  await dialog.getByRole("searchbox").fill("clean distance");
  await dialog.getByRole("searchbox").press("Enter");
  assert.equal(await panel.locator(".catalogSelected button").first().textContent(),"by_ride_id");
  await fits(320);
  await page.keyboard.press("Control+k");
  assert.equal(await field("Tag").locator("option").filter({hasText:/^All tags$/}).count(),1);
  await field("Tag").selectOption("clean distance");
  await field("Schema").selectOption("silver");
  assert.equal(await dialog.locator("#matches button").count(),0);
  await command("Code & notes");
  assert.ok(await field("Tag").isHidden());
  await command("Names & catalog");
  assert.equal(await field("Tag").inputValue(),"clean distance");
  await field("Schema").selectOption("gold");
  assert.equal(await dialog.locator("#matches button").count(),1);
  assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth));
  await dialog.getByRole("searchbox").press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await panel.locator("button:focus").textContent(),"by_ride_id");
  await click("View actions");
  assert.equal(await panel.getByRole("button",{name:"Remove view"}).isVisible(),true);
  await page.keyboard.press("Escape");
  assert.equal(await panel.locator("button:focus").getAttribute("aria-label"),"View actions");
  await click("View actions");
  for (const action of ["Copy view name","Start pipeline","Remove view"]) {
    assert.equal(await panel.locator("button:focus").textContent(),action);
    await page.keyboard.press("Tab");
  }
  assert.equal(await panel.getByRole("button",{name:"View actions"}).getAttribute("aria-expanded"),"false");
  assert.deepEqual(unexpected,[]);
});

test("a late column stays visible in a bounded wide sample on a small screen",
  {timeout:90000}, async t=>{
  const {page,panel,dialog,unexpected,tab,command,fits}=await workspace(t);
  const fields=Array.from({length:180},(_,i)=>"field"+i);
  const csv=fields.join(",")+',last field\n'+fields.join(",")+',00077\n';
  await page.click("#import");
  await dialog.locator("input[type=file]").setInputFiles({name:"a".repeat(55)+".csv",mimeType:"text/csv",buffer:Buffer.from(csv)});
  await command("Import tables");
  await page.locator("#next:visible:enabled").waitFor();
  await page.keyboard.press("Control+k");
  await dialog.getByRole("searchbox").fill("last field");
  await dialog.getByRole("searchbox").press("Enter");
  await fits(320);
  await tab("Sample data").click();
  await panel.locator("#sample td.catalogSelected").waitFor();
  assert.equal(await panel.locator("#sample th").count(),10);
  assert.equal(await panel.locator("#sample td.catalogSelected").textContent(),"00077");
  await fits(320);
  assert.deepEqual(unexpected,[]);
});

test("a required file check preserves the report until the replacement passes", {timeout:90000}, async t=>{
  const page=await testPage(t);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  const {captureGate}=require("../scripts/capture-gate.cjs");
  await captureGate({page,open:()=>openHome(page),shot:async()=>{}});
  assert.deepEqual(errors,[]);
});

test("the catalog guide repairs a duplicate and finds an orphan using a declared composite key",
  {timeout:120000}, async t=>{
  const {page,panel,dialog,unexpected,save,load,click}=await workspace(t);
  const {captureRelationships}=require("../scripts/capture-relationships.cjs");
  const context={page,open:async()=>{},shot:async()=>{}};
  await captureCatalog(context);
  await captureRelationships(context);
  await panel.getByRole("tab",{name:"Lineage"}).click();
  assert.equal(await panel.locator(".lineageTrail").count(),0);
  await panel.getByRole("tab",{name:"Overview"}).click();
  const project=await save();
  assert.equal(project.version,41);
  const columns=["store_id","order_id"];
  assert.deepEqual(project.annotations.find(a=>a.table==="silver.orders"),{table:"silver.orders",primaryKey:columns});
  assert.deepEqual(project.annotations.find(a=>a.table==="silver.returns"),{
    table:"silver.returns",foreignKeys:[{columns,source:"silver.orders",sourceColumns:columns}]
  });
  await load(project);
  await openCatalogRelation(page,"silver.returns");
  await panel.getByRole("tab",{name:"Overview"}).click();
  await click("View relationships");
  await dialog.getByRole("button",{name:"silver.orders",exact:true}).waitFor();
  assert.doesNotMatch(await dialog.innerText(),/1 orphan row/);
  await page.keyboard.press("Escape");
  assert.deepEqual(unexpected,[]);
});
