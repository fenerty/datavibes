const test=require("node:test");
const {openHome}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium}=require("playwright");
const {captureThreshold}=require("../scripts/capture-threshold.cjs");
const {captureDatasets}=require("../scripts/capture-datasets.cjs");
const {openExample}=require("../scripts/dashboard-example.cjs");

test("Borough trips keeps mapped defaults, private dataset SQL and a fixed comparison across reloads",
  {timeout:150000},async t=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  const issues=[];
  page.on("pageerror",e=>issues.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url())) issues.push("External request");});
  page.setDefaultTimeout(15000);
  const board=page.locator("#dashboard"),dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const click=name=>board.getByRole("button",{name,exact:true}).click();
  const ready=()=>page.locator("#dashboard:not([aria-busy]) #dashEdit").waitFor();
  const totals=async()=>board.locator(".dashNumber").evaluateAll(items=>items.map(n=>n.title));
  const download=async name=>{
    const [file]=await Promise.all([page.waitForEvent("download"),command(name)]);
    await dialog.waitFor({state:"hidden"});
    return fs.readFileSync(await file.path(),"utf8");
  };
  const save=async()=>{
    await page.keyboard.press("Control+s");
    return JSON.parse(await download("Download project"));
  };
  await captureDatasets({page,shot:async()=>{},open:async()=>{
    await openHome(page);
  }});
  await page.click("#dashExport");
  await dialog.locator("#shareDriver").selectOption({label:"Trips by borough"});
  for(const name of ["Brooklyn","Queens"]) await dialog.getByLabel(name,{exact:true}).check();
  await command("Review export");
  await command("Save settings");
  async function snapshot(){
    const html=await download("Download HTML");
    assert.doesNotMatch(html,/dataset\.weather|gold\.weather|observed_on|pickup_date|rain_mm|Manhattan|exportSettings/);
    return JSON.parse(html.match(/<script id="snapshot" type="application\/json">([^<]+)<\/script>/)[1]);
  }
  const first=await snapshot();
  assert.ok(Date.parse(first.created));
  assert.deepEqual(first.views.map(view=>view.slice(0,3).map(w=>w.rows[0][0])),[[726,44,3737],[507,44,3737],[219,44,3737]]);
  const projected=await save(),design=projected.workspace.boards.items[0];
  assert.equal(projected.version,19);
  assert.equal(design.datasets.length,1);
  assert.deepEqual(Object.keys(design.datasets[0]).sort(),["columns","depends","name","sql"]);
  assert.deepEqual(design.filters.map(f=>f.initial),[["Brooklyn","Queens"],{from:"2026-03-02",to:"2026-03-04"}]);
  assert.equal(design.exportSettings.filters.length,4);
  const {sourceFor}=require("../src/version-source.js");
  const {gitFiles}=require("../src/git-files.js");
  const source=sourceFor("Dashboard",design);
  assert.deepEqual(source.datasets,design.datasets);
  assert.equal(source.exportSettings,undefined);
  const [file]=gitFiles([{id:crypto.randomUUID(),type:"Dashboard",folder:"",source}]).values();
  assert.deepEqual(JSON.parse(file).datasets,design.datasets);
  assert.equal(JSON.parse(file).exportSettings,undefined);
  const planned=[];
  const {validateDashboard}=require("../src/job-runner.js");
  // The workspace can have a file with the same qualified name as this dashboard's private dataset.
  const fileTable={name:design.datasets[0].name,layer:"dataset",kind:"table",columns:[["id","VARCHAR"]]};
  await validateDashboard(design,[fileTable,{name:"trips",layer:"gold",columns:[["pickup_date","DATE"],["borough","VARCHAR"],["trips","INTEGER"]]}],
    async msg=>msg.op==="dashboardDataset"?design.datasets[0]:planned.push(msg.sql));
  assert.equal(planned.length,6);
  assert.ok(planned.some(sql=>sql.includes(design.datasets[0].sql)));
  assert.match(planned[3],/district.*IN .*Brooklyn.*Queens/);
  assert.match(planned[3],/observed_on.*BETWEEN/);
  assert.doesNotMatch(planned[4],/WHERE/);
  await openExample(page,Buffer.from(JSON.stringify(projected)));
  assert.deepEqual(await totals(),["726","44","3737"]);
  await click("Clear Borough");
  await ready();
  assert.deepEqual(await totals(),["1401","66","3737"]);
  assert.equal(await board.locator(".dashChip").count(),1);
  await page.click("#dashExport");
  const next=await snapshot();
  assert.deepEqual(next,{...first,created:next.created});
  await click("Edit");
  await click("Data");
  const sql=board.getByLabel("Dataset SQL");
  await sql.press("Control+Enter");
  await board.getByText(/No changes/).waitFor();
  assert.ok(await sql.evaluate(e=>document.activeElement===e));
  assert.ok(await board.getByRole("button",{name:"Apply changes"}).isDisabled());
  for(const query of ["DROP VIEW gold.trips","SELECT 1 AS payload","SELECT rain_mm FROM gold.weather"]){
    await sql.fill(query);
    await sql.press("Control+Enter");
    await board.locator(".dvStatus.warning").waitFor();
    assert.ok(await sql.evaluate(e=>document.activeElement===e));
    assert.ok(await board.getByRole("button",{name:"Apply changes"}).isDisabled());
  }
  await click("Canvas");
  await board.getByText(/Unapplied dataset draft/).waitFor();
  await click("Data");
  assert.equal(await sql.inputValue(),"SELECT rain_mm FROM gold.weather");
  await sql.fill("SELECT observed_on, district, rain_mm * 2 AS rain_mm FROM gold.weather");
  await click("Run preview");
  await board.locator(".dvResult table").waitFor();
  await click("Apply changes");
  await command("Cancel");
  await click("Apply changes");
  await command("Apply and clear settings");
  await ready();
  assert.deepEqual(await totals(),["1401","132","3737"]);
  await click("Done");
  assert.equal((await save()).workspace.boards.items[0].exportSettings,undefined);
  // Reuse this browser for a separate synthetic board with reviewed defaults.
  await captureThreshold({page,shot:async()=>{},open:async()=>{}});
  const saved=await save(),definition=saved.workspace.boards.items[0].datasets[0];
  assert.equal(saved.version,32);
  assert.deepEqual(definition.parameters,[{name:"minimum_fare",type:"number",initial:"2000"}]);
  assert.doesNotMatch(JSON.stringify(saved.workspace.boards),/3000/);
  await click("Reset parameters");
  await ready();
  assert.deepEqual(await totals(),["3023"]);
  await openExample(page,Buffer.from(JSON.stringify(saved)));
  assert.deepEqual(await totals(),["3023"]);
  await click("Edit");
  await click("Data");
  const input=board.getByLabel("Value for minimum_fare");
  await input.fill("2500");
  await click("Done");
  assert.ok(await page.locator("#dashExport").isDisabled());
  await click("Edit");
  await click("Data");
  assert.equal(await input.inputValue(),"2500");
  await click("Run preview");
  await click("Apply changes");
  await ready();
  assert.deepEqual(await totals(),["2007"]);
  assert.deepEqual(issues,[]);
});
