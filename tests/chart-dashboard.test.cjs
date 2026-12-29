const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
const {openExample}=require("../scripts/dashboard-example.cjs");

async function openWorkspace(t){
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  const page=await browser.newPage({offline:true,serviceWorkers:"block"}),errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  page.setDefaultTimeout(15000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("External request");});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  const dialog=page.locator("#dialog"),results=page.locator("#results");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const add=()=>results.getByRole("button",{name:"Add to dashboard",exact:true}).click();
  async function chart(name,sql,once=false){
    await page.click("#newMenu");
    await page.click("#newQuery");
    await page.fill("#sql",sql);
    if(sql.includes(":label")) await page.getByLabel("Value for label").fill("PRIVATE_BINDING");
    await page.click("#saveQuery");
    await dialog.getByLabel("Name",{exact:true}).fill(name);
    await command("Save");
    if (once) await page.locator("#sql").press("Control+Shift+Enter");
    else await page.click("#run");
    await results.locator("tbody td").first().waitFor();
    await results.getByRole("button",{name:"Bar",exact:true}).click();
  }
  async function download(name){
    const [file]=await Promise.all([page.waitForEvent("download"),command(name)]);
    await dialog.waitFor({state:"hidden"});
    return fs.readFileSync(await file.path());
  }
  async function save(){
    await page.click("#saveProject");
    return JSON.parse(await download("Download project"));
  }
  return {page,dialog,chart,command,add,download,save};
}

test("one-off execution can copy a full Gold read but cannot promote part of a script",async t=>{
  const {page,dialog,chart,add,command}=await openWorkspace(t);
  const sql="SELECT 'total' AS point, all_rows AS miles FROM gold.weekly_miles "+
    "UNION ALL SELECT 'by id', by_ride_id FROM gold.weekly_miles";
  await chart("Entire",sql,true);
  assert.match(await page.innerText("#metrics"),/Statement 1 of 1/);
  await add();
  await dialog.getByLabel("Dashboard name").waitFor();
  await command("Cancel");
  await chart("Partial",sql+";\n"+sql,true);
  await add();
  assert.match(await dialog.innerText(),/multi-statement results are temporary/);
});

test("a saved Gold chart groups the full query and stays independent of dashboard edits",{timeout:90000},async t=>{
  const {page,dialog,chart,command,add,download,save}=await openWorkspace(t);
  const board=page.locator("#dashboard"),inspector=board.locator("#dashInspector");
  const click=name=>board.getByRole("button",{name,exact:true}).click();
  const sql=`SELECT CASE WHEN i < 200 THEN 'First' ELSE 'Later' END AS cohort,
    by_ride_id AS miles, 'PRIVATE_ROW' AS note
    FROM gold.weekly_miles CROSS JOIN range(210) t(i) ORDER BY i`;
  await chart("Mileage",sql);
  assert.equal(await page.locator("#results .bars .bar").count(),200);
  await add();
  await command("Cancel");
  assert.equal((await save()).workspace.boards,undefined);
  await add();
  const dashboard=dialog.getByRole("combobox",{name:"Dashboard",exact:true});
  assert.match(await dashboard.locator("option:checked").innerText(),/Create new dashboard/);
  await dialog.getByLabel("Dashboard name").fill("Ride totals");
  await dialog.getByLabel("Dataset name").fill("ride_groups");
  await dialog.getByLabel("Widget title").fill("Miles by group");
  await dialog.getByLabel("Aggregation").selectOption("sum");
  await command("Add to dashboard");
  const points=async later=>{
    await page.locator("#dashboard:not([aria-busy]) .plotPoint").first().waitFor();
    const labels=await board.locator(".plotPoint").evaluateAll(nodes=>nodes.map(n=>n.getAttribute("aria-label")));
    assert.equal(labels.length,2);
    assert.ok(labels.some(label=>label.startsWith("First · 18200.")),labels);
    assert.ok(labels.some(label=>label.startsWith("Later · "+later+".")),labels);
  };
  // The ten Later rides are all beyond the 200-row editor preview.
  await points(910);
  assert.equal(await inspector.getByLabel("Widget title").inputValue(),"Miles by group");
  await click("Data");
  const query=board.getByLabel("Dataset SQL");
  assert.match(await query.inputValue(),/gold\.weekly_miles/i);
  await query.fill(sql.replace("range(210)","range(205)"));
  await click("Run preview");
  await board.locator(".dvResult table").waitFor();
  await click("Apply changes");
  await points(455);
  await click("Done");
  const saved=await save(),original=saved.workspace.drafts.find(d=>d.title==="Mileage");
  assert.equal(original.sql,sql);
  assert.deepEqual(original.viz,{kind:"Bar",field:"miles"});
  const copy=saved.workspace.boards.items[0];
  assert.equal(copy.widgets[0].source,"dataset.ride_groups");
  assert.deepEqual(copy.datasets[0].depends,["gold.weekly_miles"]);
  await openExample(page,Buffer.from(JSON.stringify(saved)));
  await points(455);
  await click("Export HTML");
  await command("Review export");
  const html=(await download("Download HTML")).toString();
  assert.doesNotMatch(html,/PRIVATE_ROW|gold\.weekly_miles|ride_groups|by_ride_id/);
  const report=JSON.parse(html.match(/<script id="snapshot" type="application\/json">([^<]+)<\/script>/)[1]);
  assert.deepEqual(report.views[0][0].rows.sort(),[["First",18200],["Later",455]]);
});

test("Bronze, session and parameterized charts cannot create dashboard datasets",{timeout:90000},async t=>{
  const {page,dialog,chart,command,add,save}=await openWorkspace(t);
  async function reject(reason){
    await add();
    await dialog.waitFor();
    assert.match(await dialog.innerText(),reason);
    assert.equal(await dialog.getByRole("button",{name:"Add to dashboard",exact:true,disabled:false}).count(),0);
    await page.keyboard.press("Escape");
  }
  await chart("Raw rides","SELECT weekday, miles::INT AS miles FROM bronze.rides_a");
  await reject(/Gold/i);
  await page.click("#nameResult");
  await command("Create view");
  await chart("Temporary rides","SELECT weekday, miles FROM session.my_result");
  await reject(/session|Gold/i);
  await chart("Bound label","SELECT :label AS cohort, by_ride_id AS miles FROM gold.weekly_miles");
  await reject(/parameter/i);
  const saved=await save();
  assert.equal(saved.workspace.boards,undefined);
  assert.doesNotMatch(JSON.stringify(saved),/PRIVATE_BINDING/);
});

test("copy to an existing page keeps reviewed reports and reveals both datasets in lineage",{timeout:90000},async t=>{
  const {page,dialog,command,add,save}=await openWorkspace(t);
  await require("../scripts/capture-transfer.cjs").captureTransfer({page,open:async()=>{},shot:async()=>{}});
  const board=page.locator("#dashboard"),click=name=>board.getByRole("button",{name,exact:true}).click();
  await click("Export HTML");
  await command("Review export");
  await command("Save settings");
  await page.keyboard.press("Escape");
  const before=(await save()).workspace.boards.items[0];
  assert.equal(before.exportSettings.widgets.length,1);
  await click("Edit");
  await click("Add page");
  const pageName=board.getByRole("textbox",{name:"Page name"});
  await pageName.fill("Trend");
  await pageName.press("Enter");
  await click("Done");
  await page.locator("#openTabs").getByTitle("Ride counting rules",{exact:true}).click();
  await page.fill("#sql","SELECT 'Accepted' AS rule, by_ride_id AS miles FROM gold.weekly_miles");
  await page.click("#run");
  const pane=page.locator("#results");
  await pane.getByRole("button",{name:"Line",exact:true}).click();
  await add();
  await command("Save query");
  await add();
  await dialog.getByRole("combobox",{name:"Dashboard",exact:true}).selectOption({label:"Weekly review"});
  assert.equal(await dialog.getByRole("combobox",{name:"Page",exact:true}).inputValue(),"1");
  const dataset=dialog.getByLabel("Dataset name");
  assert.equal(await dataset.inputValue(),"ride_counting_rules_2");
  await page.setViewportSize({width:320,height:700});
  await dataset.fill("ride_counting_rules");
  await command("Add to dashboard");
  await dialog.locator("#error").waitFor();
  assert.match(await dialog.innerText(),/unique dataset name/);
  assert.ok(await dialog.locator("#error").evaluate(el=>{
    const box=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.x+5,box.y+5));
  }));
  await dataset.fill("accepted_miles");
  await command("Add to dashboard");
  await page.locator("#dashboard:not([aria-busy]) .plotPoint").first().waitFor();
  await page.setViewportSize({width:1360,height:850});
  await click("Data");
  assert.equal(await board.getByLabel("Dataset name").inputValue(),"accepted_miles");
  await click("Done");
  const {workspace}=await save(),after=workspace.boards.items[0];
  assert.equal(workspace.boards.items.length,1);
  assert.deepEqual(after.exportSettings,before.exportSettings);
  assert.deepEqual(after.datasets[0],before.datasets[0]);
  assert.deepEqual(after.widgets[0],before.widgets[0]);
  assert.equal(after.widgets[1].kind,"line");
  assert.equal(after.widgets[1].page,1);
  assert.equal(after.widgets[1].width,"full");
  assert.equal(workspace.drafts.find(d=>d.title==="Ride counting rules").viz.kind,"Line");
  await page.click("#searchAll");
  await dialog.getByRole("searchbox").fill("gold.weekly_miles.by_ride_id");
  await dialog.locator("#matches button").first().click();
  const panel=page.locator("#inspect");
  await panel.getByRole("tab",{name:"Lineage"}).click();
  await panel.getByRole("button",{name:"Find workspace uses"}).click();
  await panel.getByRole("heading",{name:/Dashboard datasets/}).waitFor();
  await panel.locator(".impactLink").filter({hasText:"accepted_miles"}).waitFor();
});

test("an imported saved chart keeps Windows line endings in its independent source",{timeout:60000},async t=>{
  const {page,dialog,add,command,save}=await openWorkspace(t);
  const project=structuredClone(require("../scripts/dashboard-example.cjs").starter);
  const sql="SELECT borough, trips\r\nFROM gold.trips";
  project.version=15;
  project.workspace.organizer={current:0,folders:[],notebooks:[]};
  project.workspace.drafts=[{folder:0,title:"Borough totals",sql,original:sql,viz:{kind:"Bar",field:"trips"}}];
  await openExample(page,Buffer.from(JSON.stringify(project)));
  await page.click("#searchAll");
  await dialog.getByRole("searchbox").fill("Borough totals");
  await dialog.locator("#matches button").first().click();
  await page.click("#run");
  await add();
  await command("Add to dashboard");
  await page.locator("#dashboard:not([aria-busy]) .plotPoint").first().waitFor();
  const {workspace}=await save();
  assert.equal(workspace.drafts[0].original,sql);
  assert.equal(workspace.boards.items[1].datasets[0].sql,sql.replace("\r\n","\n"));
});
