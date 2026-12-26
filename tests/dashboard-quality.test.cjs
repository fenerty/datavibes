const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");

test("dashboard quality follows current Gold checks and stays out of the recipient's HTML",
  {timeout:90000},async t=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push(r.url());});
  const board=page.locator("#dashboard"),catalog=page.locator("#inspect"),dialog=page.locator("#dialog");
  const warning=board.locator(".dashQuality");
  const click=(name,scope=dialog)=>scope.getByRole("button",{name,exact:true}).click();
  async function dashboard() {
    await page.click("#dashboards");
    assert.equal(await page.locator("#dashboard:not([aria-busy]) .dashNumber").first().innerText(),"91");
  }
  async function addLimit(table,column) {
    await page.keyboard.press("Control+k");
    await dialog.getByRole("searchbox").fill(table);
    await page.keyboard.press("Enter");
    await page.click("#catalogTab-quality");
    await click("Add expectation",catalog);
    await dialog.getByLabel("Column",{exact:true}).selectOption(column);
    await dialog.getByLabel("Expectation",{exact:true}).selectOption("range");
    await dialog.getByLabel("Maximum").fill("20");
    await click("Add expectation");
  }
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await dashboard();
  await addLimit("gold.weekly_miles","by_ride_id");
  await click("Run checks",catalog);
  await catalog.locator(".catalogStatus.fail").waitFor();
  await dashboard();
  assert.equal(await warning.count(),0);

  await addLimit("gold.ride_log","miles");
  await dashboard();
  assert.equal(await warning.innerText(),"Checks not run · View quality");
  await page.click("#jobsNav");
  await page.click("#runNow");
  await page.locator(".jobRuns tbody tr").first().waitFor();
  await dashboard();
  assert.equal(await warning.innerText(),"1 failed check · View quality");
  await page.setViewportSize({width:375,height:740});
  assert.ok(await warning.isVisible());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await click("Export HTML",board);
  await click("Review export");
  assert.equal(await dialog.locator(".dashQuality").innerText(),"gold.ride_log · 1 failed check");
  const [file]=await Promise.all([page.waitForEvent("download"),click("Download HTML")]);
  const html=fs.readFileSync(await file.path(),"utf8");
  assert.doesNotMatch(html,/gold\.ride_log|gold\.weekly_miles|failed check|Checks not run|dashQuality|View quality/);

  await warning.press("Enter");
  assert.equal(await catalog.locator("h2").innerText(),"gold.ride_log");
  const selected=catalog.locator(".catalogQuality tr.catalogSelected");
  assert.match(await selected.innerText(),/miles\s+At most 20\s+2\s+Failed/);
  await page.setViewportSize({width:1280,height:800});
  await click("Edit At most 20 on miles",selected);
  await dialog.getByLabel("Maximum").fill("30");
  await click("Save changes");
  await dashboard();
  assert.equal(await warning.innerText(),"Checks not run · View quality");
  await warning.press("Enter");
  await click("Run checks",catalog);
  await catalog.locator(".catalogStatus.pass").waitFor();
  await dashboard();
  assert.equal(await warning.count(),0);

  // A second source can warn on the dashboard but be omitted from the export.
  await page.click("#dashEdit");
  await click("Add visualization",board);
  await dialog.getByLabel("Gold table").selectOption("gold.weekly_miles");
  await dialog.getByLabel("Visualization").selectOption("counter");
  await click("Add visualization");
  await page.locator("#dashboard:not([aria-busy]) .dashQuality").waitFor();
  assert.equal(await warning.innerText(),"gold.weekly_miles · 1 failed check · View quality");
  await page.locator("#dashInspector").getByLabel("Widget title").fill("Entire week");
  await page.click("#dashEdit");
  await click("Export HTML",board);
  await dialog.getByLabel("Include Entire week").uncheck();
  await click("Review export");
  await dialog.getByRole("button",{name:"Download HTML"}).waitFor();
  assert.equal(await dialog.locator(".dashQuality").count(),0);
  await page.keyboard.press("Escape");
  await page.click("#dashEdit");
  await click("Add page",board);
  await board.getByLabel("Page name").press("Enter");
  const overview=board.getByRole("tab",{name:"Overview"});
  await overview.click();
  await click("Edit Entire week",board);
  await page.locator("#dashInspector").getByLabel("Move to page").selectOption({label:"Page 2"});
  assert.match(await warning.innerText(),/gold\.weekly_miles/);
  await overview.click();
  assert.equal(await warning.count(),0);
  await addLimit("silver.rides","dv_value");
  await click("Run checks",catalog);
  await catalog.locator(".catalogStatus.fail").waitFor();
  await dashboard();
  assert.match(await warning.innerText(),/silver\.rides · 1 failed check/);
  await click("Export HTML",board);
  await click("Review export");
  const download=dialog.getByRole("button",{name:"Download HTML"});
  assert.equal(await download.isEnabled(),true);
  await dialog.locator(".dashQuality").click();
  await click("Edit At most 20 on dv_value",selected);
  await dialog.getByLabel("Block dashboard export").check();
  await click("Save changes");
  await dashboard();
  assert.match(await warning.innerText(),/Checks not run · Export blocked/);
  await click("Export HTML",board);
  await click("Review export");
  assert.equal(await download.isDisabled(),true);
  assert.deepEqual(errors,[]);
});

test("a shared upstream and the other side of a reference only count once",()=>{
  const {qualityScope}=require("../src/catalog-impact.js");
  const state={quality:[],project:{annotations:[
    {table:"bronze.source",expectations:[{type:"nonempty"}]},
    {table:"gold.reference",column:"key",expectations:[{type:"relationship",source:"bronze.source",blockExport:true}]},
    {table:"gold.other",expectations:[{type:"nonempty",blockExport:true}]}]},
    catalog:["a","b"].map(name=>({name,layer:"gold",depends:["bronze.source"]}))};
  const widgets=[{source:"gold.a"},{source:"gold.b"}];
  const status=()=>qualityScope(state,widgets).issues.map(i=>[i.table,i.blocked]);
  assert.deepEqual(status(),[["bronze.source",false],["gold.reference",true]]);
  state.quality.push({table:"gold.reference",column:"key",type:"relationship",passed:true});
  assert.deepEqual(status(),[["bronze.source",false]]);
  assert.deepEqual(qualityScope(state,[]).issues,[]);
});
