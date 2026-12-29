const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
const {qualityTarget}=require("../src/job-repair.js");

test("quality task links resolve only complete, unambiguous live targets",()=>{
  const table="gold.rides",kind="quality",dependsOn=[table];
  const annotation=column=>({table,column,expectations:[{type:"unique"}]});
  const task=column=>({kind,dependsOn,name:table+"."+column});
  const actual=annotation("raw.ride_id");
  assert.equal(qualityTarget(task(actual.column),[actual]),actual);
  assert.equal(qualityTarget(task("ride_id"),[actual]),undefined);
  assert.equal(qualityTarget({...task(actual.column),dependsOn:["gold.other"]},[actual]),undefined);
  assert.equal(qualityTarget(task(actual.column),[{...actual,expectations:[]}]),undefined);
  const limit="q".repeat(160-table.length-1);
  assert.equal(qualityTarget(task(limit),[annotation(limit),annotation(limit+"2")]),undefined);
  assert.equal(qualityTarget(task("ride id"),[annotation("ride\nid")]),undefined);
  const entire={table,expectations:[{type:"nonempty"}]};
  assert.equal(qualityTarget({name:table,kind,dependsOn},[entire]),entire);
});

test("a saved preview opens its lineage and a failed job opens the current quality rule",
  {timeout:90000},async t=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(14000);
  const issues=[];
  page.on("pageerror",e=>issues.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) issues.push(r.url());});
  t.after(async()=>{await browser.close();assert.deepEqual(issues,[]);});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  const button=(host,name)=>host.getByRole("button",{name,exact:true});
  const dialog=page.locator("#dialog"),catalog=page.locator("#inspect");
  const cmd=name=>button(dialog,name).click();
  const lineage=button(page.locator("#resultTools"),"Lineage");
  await page.click("#newMenu");
  await page.click("#newQuery");
  await page.fill("#sql","SELECT ride_id, dv_value AS miles FROM silver.rides");
  await page.click("#saveView");
  await dialog.getByLabel("Schema").selectOption("gold");
  await dialog.getByLabel("View name").fill("ride_log");
  await cmd("Save view");
  await lineage.waitFor();
  assert.equal(await lineage.getAttribute("title"),"View lineage for gold.ride_log");
  assert.equal(await page.locator("#results tbody tr").count(),6);
  // Change the sidebar selection without replacing the result. Following
  // the link must also clear a catalog search that would hide the target.
  await page.fill("#find","silver.rides");
  await button(page.locator("#tree"),"Open silver.rides in Catalog").press("Enter");
  await page.click('[data-panel="editor"]');
  await lineage.press("Enter");
  assert.equal(await catalog.locator("h2").innerText(),"gold.ride_log");
  assert.equal(await page.locator("#find").inputValue(),"");
  await catalog.locator("#catalogTrace:focus").waitFor();
  assert.match(await catalog.innerText(),/silver\.rides/);
  await page.click("#catalogTab-quality");
  for (const type of ["not_null","unique"]) {
    await button(catalog,"Add expectation").click();
    await dialog.getByLabel("Column",{exact:true}).selectOption("ride_id");
    await dialog.getByLabel("Expectation",{exact:true}).selectOption(type);
    await cmd("Add expectation");
  }
  await page.click("#jobsNav");
  await page.click("#runNow");
  const quality=button(page.locator(".jobInspector"),"View quality");
  await quality.press("Enter");
  assert.equal(await catalog.locator("h2").innerText(),"gold.ride_log");
  const selected=catalog.locator(".catalogQuality tr.catalogSelected");
  assert.match(await selected.innerText(),/ride_id\s+Unique\s+2\s+Failed/);
  await selected.locator("button:focus").waitFor();
  await selected.getByRole("button",{name:/Remove Unique/}).click();
  await cmd("Remove");
  await catalog.getByRole("button",{name:/Remove Not null/}).click();
  await cmd("Remove");
  await page.click("#jobsNav");
  assert.equal(await quality.count(),0);
  assert.match(await page.locator(".jobInspector").innerText(),/expectation is unavailable/);
  await page.click('[data-panel="editor"]');
  await page.fill("#sql","SELECT 42");
  await page.click("#run");
  await page.locator("#run:not(.stop)").waitFor();
  assert.equal(await page.locator("#results td").innerText(),"42");
  assert.equal(await lineage.count(),0);
  assert.equal(await page.locator("#resultLineage").getAttribute("title"),null);
});
