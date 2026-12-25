const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
const {examples,demoQueries}=require("../src/project.js");

test("editing a failed expectation keeps the task order and permits a targeted repair",
  {timeout:90000},async t=>{
    const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
    t.after(()=>browser.close());
    const page=await browser.newPage({offline:true,serviceWorkers:"block"});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push(r.url());});
    page.setDefaultTimeout(18000);
    const dialog=page.locator("#dialog"),jobs=page.locator("#jobs");
    const click=(name,scope=dialog)=>scope.getByRole("button",{name,exact:true}).click();
    // A previous copy of the cycling example still opens on its tutorial.
    const demo=examples();
    demo.views[0].sql=demo.views[0].sql.replace("[[:space:]\\p{Z}\\x{FEFF}]*","[[:space:]]*");
    const {title,sql}=demoQueries[0];
    const project={
      version:6,name:"Cycling",sample:true,
      inputs:demo.sources.map(({name,format})=>({name,format,columns:["ride_id","weekday","miles"].map(c=>[c,"VARCHAR"])})),
      views:demo.views,
      annotations:[
        {table:"silver.rides",column:"ride_id",expectations:[{type:"unique"}]},
        {table:"silver.rides",expectations:[{type:"nonempty"}]}
      ],
      workspace:{selected:"gold.weekly_miles",panel:"editor",drafts:[{title,sql,original:sql}],
        active:0,others:[],pipeline:null,chart:null}
    };
    await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
    await page.locator("#lesson").waitFor();
    await page.click("#project");
    await click("Open project");
    await dialog.locator("input[type=file]").setInputFiles({
      name:"prior.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(project))
    });
    await click("Review project");
    await click("Open and run");
    await dialog.waitFor({state:"hidden"});
    await page.locator("#lesson").waitFor();
    await page.click("#jobsNav");
    await page.click("#runNow");
    await page.locator(".jobRuns tbody tr").first().waitFor();
    assert.match(await jobs.locator(".jobTasks").innerText(),/silver\.rides\.ride_id\s+Quality\s+Failed/);
    await click("silver.rides",jobs.locator(".jobInspector"));
    await page.click("#catalogTab-quality");
    await click("Edit Unique on ride_id",page.locator("#inspect"));
    await dialog.getByLabel("Expectation").selectOption("not_blank");
    await click("Save changes");
    await dialog.waitFor({state:"hidden"});
    await page.click("#jobsNav");
    await click("Repair run",jobs);
    await dialog.waitFor();
    assert.match(await dialog.innerText(),/1 to rerun.*5 to reuse/);
    await click("Repair run");
    await page.locator(".jobRuns tbody tr").nth(1).waitFor();
    assert.match(await jobs.locator(".jobTasks").innerText(),/silver\.rides\.ride_id\s+Quality\s+Succeeded/);
    assert.deepEqual(errors,[]);
  });
