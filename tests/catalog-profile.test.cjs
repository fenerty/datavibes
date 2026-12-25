const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const {runProfile} = require("../src/catalog-profile.js");

test("a profile requires an exact, supported catalog field and safe counts",async()=>{
  const table = {layer:"gold",name:"rides",columns:[["id","VARCHAR"],["others","INTEGER[]"]]};
  for (const [input,key] of [[table,"Id"],[table,"others"],[table,"missing"],[table,"id FROM bronze.rides"],
    [{...table,layer:"unknown"},"id"],[{...table,name:"a;b"},"id"]])
    await assert.rejects(runProfile(input,key,()=>assert.fail("Unexpected query")),/Choose/);
  await assert.rejects(runProfile(table,"id",()=>({rows:[["9007199254740993",0,1,"001","001",null,null]]})),
    /count exactly/);
});

test("offline column profiles include late nulls and repeats, preserve native order and bound frequent values",
  {timeout:60000},async t=>{
  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(()=>browser.close());
  const page = await browser.newPage({offline:true,serviceWorkers:"block"});
  const unexpected = [];
  page.on("request",r=>{if (/^https?:/.test(r.url())) unexpected.push(r.url());});
  page.on("pageerror",e=>unexpected.push(e.message));
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/runner.html")).href);
  const session = await page.evaluateHandle(()=>new datavibes.Session());
  try {
    const {catalog} = await session.evaluate(worker=>worker.start({sources:[],views:[
      {layer:"silver",name:"rides",sql:`SELECT
        CASE WHEN i=205 THEN NULL WHEN i>200 THEN 30 ELSE i END AS miles,
        CASE WHEN i=205 THEN '010' ELSE '001' END AS "ride ""id""",
        123456789012345678.123456::DECIMAL(24,6) AS price,
        NULL::DATE AS missing
        FROM range(206) AS r(i)`},
      {layer:"gold",name:"empty",sql:"SELECT * FROM silver.rides WHERE false"},
      {layer:"gold",name:"wide",sql:"SELECT "+Array.from({length:151},(_,i)=>i+" AS c"+i).join(", ")}
    ]}));
    const profile = (key,table=catalog[0]) => runProfile(table,key,
      msg=>session.evaluate((worker,msg)=>worker.request(msg),msg));
    const amounts = await profile("miles");
    assert.deepEqual(amounts,{total:206,missing:1,distinct:201,minimum:"0",maximum:"200",
      values:[{label:"30",count:5},...Array.from({length:7},(_,i)=>({label:String(i),count:1}))]});
    assert.deepEqual((await profile('ride "id"')).values,[{label:"001",count:205},{label:"010",count:1}]);
    const price = "123456789012345678.123456";
    assert.deepEqual(await profile("price"),{total:206,missing:0,distinct:1,minimum:price,maximum:price,
      values:[{label:price,count:206}]});
    const empty = {total:0,missing:0,distinct:0,minimum:null,maximum:null,values:[]};
    assert.deepEqual(await profile("miles",catalog[1]),empty);
    assert.deepEqual(await profile("missing"),{...empty,total:206,missing:206});
    assert.deepEqual((await profile("c150",catalog[2])).values,[{label:"150",count:1}]);
    assert.deepEqual(unexpected,[]);
  } finally {
    await session.evaluate(worker=>worker.close());
  }
});

test("profiles wait for Run, can be stopped and never put observed values in a saved workspace",
  {timeout:90000},async t=>{
  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(()=>browser.close());
  const page = await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  const unexpected = [];
  page.on("request",r=>{if (/^https?:/.test(r.url())) unexpected.push(r.url());});
  page.on("pageerror",e=>unexpected.push(e.message));
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  const marker = "<b>PRIVATE_VALUE</b>";
  const input = {name:"codes.csv",mimeType:"text/csv",buffer:Buffer.from("id,code\n1,"+marker+"\n2,"+marker+"\n3,\n")};
  const dialog = page.locator("#dialog");
  const command = name=>dialog.getByRole("button",{name,exact:true}).click();
  const file = dialog.locator("input[type=file]");
  await page.click("#import");
  await file.setInputFiles(input);
  await command("Import to Bronze");
  await page.locator("#next:visible:enabled").waitFor();
  await page.click('[data-panel="columns"]');
  await page.click("#catalogTab-profile");
  const run = page.locator("#runCatalogProfile");
  const stats = page.locator(".profileStats");
  const column = page.locator("#catalogProfile");
  assert.equal(await stats.count(),0);
  // Stop in the same event turn, before a fast worker can respond.
  await run.evaluate(button=>{
    button.click();
    document.querySelector("#inspect [data-stop]").click();
  });
  await page.locator("#inspect .warning",{hasText:"Stopped"}).waitFor();
  await run.press("Enter");
  await stats.waitFor();
  assert.equal(await page.locator(":focus").getAttribute("id"),"runCatalogProfile");
  await column.selectOption("code");
  assert.equal(await stats.count(),0);
  await run.click();
  await stats.waitFor();
  assert.deepEqual(await stats.locator("dd").allTextContents(),["3","1 (33.3%)","1",marker,marker]);
  assert.deepEqual(await page.locator(".profileDistribution code").allTextContents(),[marker]);
  assert.equal(await page.locator(".profileDistribution b").count(),0);
  await page.click("#saveProject");
  const [saved] = await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const buffer = fs.readFileSync(await saved.path());
  assert.doesNotMatch(buffer.toString(),/PRIVATE_VALUE|profile_rows/);
  assert.equal(JSON.parse(buffer).workspace.panel,"columns");
  await page.click("#project");
  await command("Open project");
  await file.setInputFiles({name:"codes.json",mimeType:"application/json",buffer});
  await command("Review project");
  await dialog.getByRole("heading",{name:"Review project"}).waitFor();
  await file.setInputFiles(input);
  await command("Open and run");
  await dialog.waitFor({state:"hidden"});
  await page.locator('#catalogTab-columns[aria-selected="true"]').waitFor();
  await page.getByRole("button",{name:"Profile code",exact:true}).click();
  assert.equal(await column.inputValue(),"code");
  assert.equal(await stats.count(),0);
  await page.getByRole("button",{name:"Add expectation",exact:true}).click();
  assert.equal(await dialog.getByLabel("Column",{exact:true}).inputValue(),"code");
  await command("Cancel");
  await page.getByRole("button",{name:"Trace lineage",exact:true}).click();
  assert.equal(await page.locator("#catalogTrace").inputValue(),"code");
  await page.click("#catalogTab-profile");
  assert.equal(await column.inputValue(),"code");
  assert.equal(await stats.count(),0);
  assert.deepEqual(unexpected,[]);
});
