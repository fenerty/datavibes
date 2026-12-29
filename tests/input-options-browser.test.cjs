const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {testPage}=require("./helpers/browser.cjs");
const {captureParsing,january,february}=require("../scripts/capture-parsing.cjs");
const {folderPicker}=require("../scripts/capture-folder.cjs");

async function fixture(t){
  const errors=[];
  const page=await testPage(t,{viewport:{width:1360,height:850}});
  t.after(()=>assert.deepEqual(errors,[]));
  page.setDefaultTimeout(16000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push(r.url());});
  page.on("console",msg=>{if(msg.text().includes("PRIVATE_")) errors.push(msg.text());});
  const dialog=page.locator("#dialog");
  const button=name=>dialog.getByRole("button",{name,exact:true});
  const command=name=>button(name).click();
  const open=async()=>{
    await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
    await page.locator("#lesson").waitFor();
  };
  const save=async()=>{
    await page.click("#saveProject:enabled");
    const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return fs.readFileSync(await download.path());
  };
  const file=(name,text)=>({name,mimeType:"text/csv",buffer:Buffer.from(text)});
  const choose=files=>dialog.locator('input[type="file"]').setInputFiles(files);
  const combo=name=>dialog.getByRole("combobox",{name,exact:true});
  return {page,dialog,button,command,open,save,file,choose,combo};
}

test("CSV conversions protect text IDs, validate late rows and keep each file independent when changing scope",
  {timeout:120000},async t=>{
  const {page,dialog,command,open,save,file,choose,combo}=await fixture(t);
  await open();
  await page.click("#import");
  const bad=file("orders.csv","code|amount\n"+Array.from({length:230},(_,i)=>"00"+i+"|"+(i===229?"PRIVATE_BAD":"4.25")).join("\n"));
  const good=file("orders.csv","code|amount\n001|3.141592\n");
  const other=file("stores.csv","store;open\nA;03/31/2026\n");
  const cell=dialog.locator(".import-preview tbody td").first();
  await choose(bad);
  await command("CSV options");
  await combo("Separator").selectOption("|");
  await cell.waitFor();
  await combo("Column").selectOption("amount");
  await combo("Read as").selectOption("decimal");
  await dialog.locator(".import-preview .warning").waitFor();
  assert.match(await dialog.innerText(),/Cannot convert 1 value in amount/);
  assert.doesNotMatch(await dialog.innerText(),/PRIVATE_BAD/);
  assert.equal(await dialog.getByRole("button",{name:"Import tables"}).isDisabled(),true);
  assert.match(await page.locator("#results").innerText(),/91/);
  await combo("Read as").selectOption("");
  await cell.waitFor();
  await choose([good,other]);
  await command("CSV options");
  await combo("Separator").selectOption("|");
  await cell.waitFor();
  await combo("Column").selectOption("amount");
  await combo("Read as").selectOption("decimal");
  await cell.waitFor();
  await command("stores.csv");
  await command("CSV options");
  await cell.waitFor();
  assert.equal(await combo("Separator").inputValue(),"");
  await combo("Column").selectOption("open");
  await combo("Read as").selectOption("mdy");
  await cell.waitFor();
  await command("orders.csv");
  await cell.waitFor();
  assert.equal(await combo("Separator").inputValue(),"|");
  assert.equal(await cell.innerText(),"001");
  await command("Import tables");
  await dialog.waitFor({state:"hidden"});
  const result=JSON.parse(await save());
  assert.equal(result.version,18);
  assert.deepEqual(result.inputs.map(t=>t.columns),[[["code","VARCHAR"],["amount","DECIMAL(24,6)"]],[["store","VARCHAR"],["open","DATE"]]]);
  await page.click("#import");
  assert.equal(await dialog.getByLabel("Add to workspace").isChecked(),true);
  assert.equal(await dialog.getByLabel("Add to workspace").evaluate(el=>el===document.activeElement),true);
  await choose(file("visits.csv","city,n\nOslo,1"));
  const destination=dialog.locator(".destinationSchema");
  const choices=()=>destination.locator("option").evaluateAll(options=>options.map(o=>o.value).filter(Boolean));
  await destination.selectOption("");
  await dialog.getByLabel("Schema name").fill("travel");
  await dialog.getByLabel("Schema name").press("Enter");
  await dialog.locator(".import-files-row input").fill("city_visits");
  await dialog.getByLabel("Start new workspace").check();
  assert.deepEqual(await choices(),["default"]);
  assert.equal(await destination.inputValue(),"default");
  await dialog.getByLabel("Add to workspace").check();
  assert.deepEqual(await choices(),["bronze","silver","gold","travel"]);
  assert.equal(await destination.inputValue(),"travel");
  assert.equal(await dialog.locator(".import-files-row input").inputValue(),"city_visits");
  await command("Cancel");
  const cancelled=JSON.parse(await save());
  assert.deepEqual(cancelled.inputs,result.inputs);
  assert.equal(cancelled.schemas,undefined);
  await page.click("#import");
  await dialog.getByLabel("Start new workspace").check();
  await choose(file("visits.csv","city,n\nOslo,1"));
  await command("Start new and import");
  await dialog.waitFor({state:"hidden"});
  const started=JSON.parse(await save());
  assert.equal(started.version,27);
  assert.deepEqual(started.schemas,["default"]);
  assert.deepEqual(started.inputs.map(t=>[t.layer,t.name]),[["default","visits"]]);
});

test("a late CSV parse failure keeps the current views and rejects the entire import without echoing rows",
  {timeout:120000},async t=>{
  const {page,dialog,command,open,save,file,choose}=await fixture(t);
  await open();
  const valid="id,value\n001,42\n";
  await page.click("#import");
  await choose(file("old.csv",valid));
  await command("Import tables");
  await page.click("#next:enabled");
  await page.getByLabel("Silver view name").fill("old_prepared");
  await page.click("#next:enabled");
  await page.click("#next:enabled");
  await page.locator("#finish").waitFor();
  const before=JSON.parse(await save());
  assert.deepEqual(before.views.map(v=>v.layer),["silver","gold"]);

  // The bad row is past both the preview and DuckDB's dialect sample.
  const bad=file("broken.csv","id,value\n"+"111,222\n".repeat(80000)+
    "333,PRIVATE_ROW,555\n"+"777,888\n".repeat(10000));
  for (const replace of [true,false]) {
    await page.click("#import");
    if (replace) await dialog.getByLabel("Start new workspace").check();
    await choose(replace?bad:[file("other.csv",valid),bad]);
    await dialog.locator(".import-preview tbody td").first().waitFor();
    await command(replace?"Start new and import":"Import tables");
    await page.waitForFunction(()=>!document.querySelector("#dialog").open || !document.querySelector("#error").hidden);
    assert.equal(await dialog.isVisible(),true);
    assert.match(await dialog.locator("#error").innerText(),
      replace?/Could not read default\.broken/:/Could not read bronze\.broken/);
    assert.doesNotMatch(await dialog.innerText(),/PRIVATE_ROW/);
    await command("Cancel");
    const after=JSON.parse(await save());
    assert.deepEqual(after.inputs,before.inputs);
    assert.deepEqual(after.views,before.views);
    assert.deepEqual(after.workspace.pipeline,before.workspace.pipeline);
  }
});

test("new folder fields require scope review, keep saved columns and overlap semantics, and reopen with the plan",
  {timeout:150000},async t=>{
  const {page,dialog,command,open,save,choose,button}=await fixture(t);
  await captureParsing({page,open,shot:async()=>{}});
  const copy=await save();
  const table=JSON.parse(copy).inputs[0];
  assert.deepEqual(table.ignoredColumns,[["elevation","VARCHAR"]]);
  assert.deepEqual(table.csv,{delimiter:";",types:[["ride_date","dmy"],["miles","integer"]]});
  assert.doesNotMatch(copy.toString(),/rides-0[12]\.csv|2026-01-24/);
  const counter=page.locator(".dashNumber").filter({hasText:/^91$/});
  await page.reload();
  await page.locator("#lesson").waitFor();
  await folderPicker(page,{"rides-01.csv":january,"rides-02.csv":february});
  await page.click("#project");
  await command("Open project");
  await choose({name:"rides.json",mimeType:"application/json",buffer:copy});
  await command("Review project");
  await command("Choose folder");
  await command("Open and run");
  await dialog.locator(".folderReview").waitFor();
  assert.match(await dialog.innerText(),/Already excluded · elevation/);
  assert.equal(await button("Open project").isEnabled(),true);
  await command("Open project");
  await counter.waitFor();
  await page.evaluate(()=>{window.guideFiles["rides-03.csv"]="ride_id;ride_date;route;miles;note\n006;01/03/2026;Trail;10;PRIVATE_THIRD\n";});
  await page.click("#refresh");
  await dialog.locator(".schemaImpact").waitFor();
  assert.equal(await button("Apply refresh").isDisabled(),true);
  await command("Back");
  await page.keyboard.press("Escape");
  await counter.waitFor();
  assert.deepEqual(JSON.parse(await save()).inputs[0],table);
  await page.evaluate(()=>{window.guideFiles["rides-03.csv"]="ride_id;ride_date;route;km\n006;01/03/2026;Trail;10\n";});
  await page.click("#refresh");
  await dialog.locator("#error:visible").waitFor();
  assert.match(await dialog.innerText(),/missing miles/);
  await page.keyboard.press("Escape");
  await counter.waitFor();
  // Check the complete typed output, including duplicate multiplicity and
  // identifiers, against the independent five-ride reference after rejection.
  await page.click('[data-panel="editor"]');
  await page.fill("#sql",`WITH expected AS (
    SELECT * FROM (VALUES
      ('001', DATE '2026-01-03', 'Road', 30),
      ('002', DATE '2026-01-08', 'Trail', 25),
      ('003', DATE '2026-01-24', 'Road', 13),
      ('004', DATE '2026-02-02', 'Trail', 10),
      ('005', DATE '2026-02-11', 'Road', 13)
    ) t(ride_id,ride_date,route,miles)
  ), missing AS (SELECT * FROM expected EXCEPT ALL SELECT * FROM bronze.rides),
  extra AS (SELECT * FROM bronze.rides EXCEPT ALL SELECT * FROM expected)
  SELECT (SELECT count(*) FROM missing) AS missing_rides,
         (SELECT count(*) FROM extra) AS unexpected_rides`);
  await page.click("#run");
  await page.locator("#results th").filter({hasText:"missing_rides"}).waitFor();
  assert.deepEqual(await page.locator("#results tbody tr:first-child td").allTextContents(),["0","0"]);
  assert.deepEqual(await page.evaluate(async()=>[localStorage.length,sessionStorage.length,(await indexedDB.databases()).length]),[0,0,0]);
});

test("typed CSV refresh checks renamed dates, then starting a fresh folder keeps its separator through key review",
  {timeout:120000},async t=>{
  const {page,dialog,command,open,save,file,choose,combo}=await fixture(t);
  await open();
  await folderPicker(page,{"rides-01.csv":january});
  await page.click("#import");
  await choose(file("events.csv","id|start\n0001|2024-02-29\n"));
  await command("CSV options");
  await combo("Separator").selectOption("|");
  const cell=dialog.locator(".import-preview tbody td").first();
  await cell.waitFor();
  await combo("Column").selectOption("start");
  await combo("Read as").selectOption("ymd");
  await cell.waitFor();
  await command("Import tables");
  await dialog.waitFor({state:"hidden"});
  const original=JSON.parse(await save()).inputs[0];
  async function update(date){
    await page.click("#refresh");
    await choose(file("next.csv","day|id\n"+date+"|0002\n"));
    await command("Review files");
    await dialog.getByLabel(/File field for start/).selectOption("day");
    await command("Apply refresh");
  }
  await update("2025-02-29|0003\n25-02-28");
  await dialog.locator("#error:visible").waitFor();
  assert.match(await dialog.innerText(),/Cannot convert 2 values in start/);
  await page.keyboard.press("Escape");
  assert.deepEqual(JSON.parse(await save()).inputs[0],original);
  await update("2025-02-28");
  await dialog.waitFor({state:"hidden"});
  assert.deepEqual(JSON.parse(await save()).inputs[0],{...original,renames:[["start","day"]]});
  await page.click("#import");
  await dialog.getByLabel("Start new workspace").check();
  await command("Choose folder");
  await command("Choose folder");
  await command("Review files");
  await dialog.locator("#error:visible").waitFor();
  assert.match(await dialog.innerText(),/CSV header, separator/);
  await combo("CSV separator").selectOption(";");
  await command("Review files");
  await combo("Match records by").selectOption("ride_id");
  await command("Recheck rows");
  await command("Start new and connect");
  await dialog.waitFor({state:"hidden"});
  const {schemas,inputs}=JSON.parse(await save());
  assert.deepEqual(schemas,["default"]);
  assert.deepEqual(inputs.map(t=>[t.layer,t.name,t.csv,t.recordKey]),[["default","rides",{delimiter:";"},"ride_id"]]);
});

test("adding a second folder rule preserves a join to a saved view in a custom-only workspace",
  {timeout:90000},async t=>{
  const {page,dialog,command,open,save,choose}=await fixture(t);
  await open();
  await folderPicker(page,{"orders-01.csv":"code,total\n001,25\n002,40\n"});
  const project={version:27,schemas:["sales"],sample:false,inputs:[],
    views:[{layer:"sales",name:"categories",sql:"SELECT '001' AS code, 'Books' AS category"}]};
  await page.click("#project");
  await command("Open project");
  await choose({name:"sales.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(project))});
  await command("Review project");
  await command("Open and run");
  await dialog.waitFor({state:"hidden"});
  await page.click("#project:enabled");
  await command("Connect folder");
  await command("Choose folder");
  assert.equal(await dialog.getByLabel("Destination schema").inputValue(),"sales");
  await command("Review files");
  await command("Connect folder");
  await dialog.waitFor({state:"hidden"});
  const control=name=>page.locator("#settings").getByRole("combobox",{name,exact:true});
  await control("Combine tables").selectOption("inner");
  await control("Left column").selectOption("code");
  await control("Right column").selectOption("code");
  assert.equal(await control("Right table").inputValue(),"sales.categories");
  await page.click("#run:enabled");
  await page.locator("#results td").filter({hasText:/^Books$/}).waitFor();
  // A matching key and column names would make a silent switch look valid.
  await page.evaluate(()=>{window.guideFiles["other.csv"]="code,category\n001,Hardware\n";});
  await page.click("#project");
  await command("Manage folder");
  await command("Add table");
  await dialog.getByLabel("Table name").last().fill("other");
  await dialog.getByLabel("Filename pattern").last().fill("other*.csv");
  await command("Review files");
  await command("Apply refresh");
  await dialog.waitFor({state:"hidden"});
  const saved=JSON.parse(await save());
  assert.deepEqual(saved.schemas,["sales"]);
  assert.deepEqual(saved.inputs.map(s=>s.name),["orders","other"]);
  assert.equal(saved.workspace.pipeline.steps[0].right,"sales.categories");
  await page.click("#run:enabled");
  await page.locator("#results td").filter({hasText:/^Books$/}).waitFor();
});
