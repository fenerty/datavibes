const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const {examples} = require("../src/project.js");

test("Catalog distinguishes skipped relationship checks from passes after a partial job",
  {timeout:60000}, async t=>{
  const table = "silver.rides", demo = examples();
  // Scanning the entire lookup fails at the weekday cast. Jobs should still
  // count the rides, but it cannot certify the relationship to this lookup.
  const spec = {
    version:7, sample:true, name:"Review",
    inputs:demo.sources.map(({name,format})=>({name,format,
      columns:["ride_id","weekday","miles"].map(c=>[c,"VARCHAR"])})),
    views:[...demo.views,{layer:"silver",name:"lookup",sql:"SELECT ride_id, weekday::INTEGER AS invalid FROM bronze.rides_a"}],
    annotations:[
      {table,expectations:[{type:"nonempty"}]},
      {table,column:"ride_id",expectations:[{type:"relationship",source:"silver.lookup",sourceColumn:"ride_id"}]}
    ],
    workspace:{selected:table,panel:"quality",drafts:[{title:"Test",sql:"SELECT 1",original:"SELECT 1"}],
      active:0,others:[],pipeline:null,chart:null}
  };
  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page = await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  const dialog = page.locator("#dialog");
  const command = name=>dialog.getByRole("button",{name,exact:true}).click();
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input[type=file]").setInputFiles({
    name:"sample.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(spec))});
  await command("Review project");
  await command("Open without preview");
  await dialog.waitFor({state:"hidden"});
  await page.click("#jobsNav");
  await page.click("#runNow");
  await page.locator(".jobRuns tbody tr").first().waitFor();
  assert.match(await page.locator("#jobs").innerText(),/silver\.rides\.ride_id\s+Quality\s+Skipped/);
  await page.click("button[data-panel=columns]");
  await page.click("#catalogTab-quality");
  assert.deepEqual(await page.locator(".catalogQuality .catalogStatus").allTextContents(),["Passed","Not run"]);
  assert.match(await page.locator("#catalogContent [role=status]").textContent(),/1 passed · 1 not run · 6 rows checked/);
});
