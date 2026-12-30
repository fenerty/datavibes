const test=require("node:test");
const {openHome}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium}=require("playwright");
const {starter}=require("../scripts/dashboard-example.cjs");

// A project with CLI-style defaults. Only the authored choices belong in its saved design.
function trips(){
  const project=structuredClone(starter),source="gold.trips";
  project.version=19;
  project.inputs=[{name:"rides",format:"csv",columns:["service","borough","trips"].map(k=>[k,"VARCHAR"])}];
  project.views=[{layer:"gold",name:"trips",sql:"SELECT service, borough, trips::INT AS trips FROM bronze.rides"}];
  const board=project.workspace.boards.items[0];
  board.widgets=[{source,title:"Trips",kind:"counter",measure:"trips",op:"sum",group:null,
    sort:"label",limit:10,width:"third",color:"blue"}];
  board.filters=[{source,column:"service",initial:"Train"},
    {source,column:"borough",mode:"multi",initial:["Brooklyn","Queens"]}];
  return project;
}

test("manual filters keep staged, applied, authored and shared totals separate across refresh and reopen",
  {timeout:90000},async t=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const errors=[];
  async function offline(){
    const page=await browser.newPage({offline:true,serviceWorkers:"block"});
    page.setDefaultTimeout(15000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("External request");});
    return page;
  }
  const page=await offline(),dialog=page.locator("#dialog"),controls=page.locator("#dashFilters");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const filter=name=>controls.getByRole("button",{name,exact:true}).click();
  const total=async value=>{
    await dialog.waitFor({state:"hidden"});
    assert.equal(await page.locator("#dashboard:not([aria-busy]) .dashNumber").getAttribute("title"),String(value));
  };
  const train="Train,Brooklyn,5\nTrain,Queens,7\nTrain,Bronx,11\n";
  const bus="PRIVATE_BUS,Brooklyn,17\nPRIVATE_BUS,Queens,23\nPRIVATE_BUS,Bronx,29\nPRIVATE_BUS,Staten Island,0\n";
  const link=rows=>dialog.getByLabel(/bronze\.rides/).setInputFiles({name:"rides.csv",
    mimeType:"text/csv",buffer:Buffer.from("service,borough,trips\n"+rows)});
  async function open(buffer){
    await page.click("#project");
    await command("Open project");
    await dialog.locator("input[type=file]").setInputFiles({name:"trips.json",mimeType:"application/json",buffer});
    await command("Review project");
    await link(train+bus);
    await command("Open and run");
    await total(12);
  }
  async function download(name){
    const [file]=await Promise.all([page.waitForEvent("download"),command(name)]);
    await dialog.waitFor({state:"hidden"});
    return fs.readFileSync(await file.path());
  }
  await openHome(page);
  await open(Buffer.from(JSON.stringify(trips())));
  await page.getByRole("button",{name:"Dashboard settings"}).click();
  await dialog.getByLabel("Apply filters").selectOption("manual");
  await command("Apply");
  await total(12);
  await page.click("#dashExport");
  await command("Review export");
  await command("Save settings");
  await page.keyboard.press("Escape");

  const service=controls.getByRole("combobox",{name:"Service"});
  await service.selectOption({label:"PRIVATE_BUS"});
  await total(12);
  assert.match(await controls.getByRole("group",{name:"Active filters"}).innerText(),/Train/);
  assert.ok(await page.locator("#dashExport").isDisabled());
  assert.ok(await page.locator("#dashEdit").isDisabled());
  await page.keyboard.press("Control+s");
  const saved=await download("Download project"),project=JSON.parse(saved);
  assert.equal(project.version,20);
  assert.equal(project.workspace.boards.items[0].applyMode,"manual");
  assert.deepEqual(project.workspace.boards.items[0].filters,trips().workspace.boards.items[0].filters);
  assert.doesNotMatch(saved.toString(),/PRIVATE_BUS/);
  await filter("Cancel");
  assert.equal(await service.locator("option:checked").innerText(),"Train");
  await total(12);

  await open(saved);
  const refreshes=()=>page.evaluate(()=>window.refreshes);
  await page.locator("#dashboard").evaluate(board=>{
    window.refreshes=0;
    new MutationObserver(changes=>{
      for(const change of changes) if(change.oldValue===null) window.refreshes++;
    }).observe(board,{attributeFilter:["aria-busy"],attributeOldValue:true});
  });
  await service.selectOption({label:"PRIVATE_BUS"});
  await controls.locator(".dvPickerButton").click();
  assert.equal(await dialog.getByLabel("Staten Island",{exact:true}).count(),0);
  await dialog.getByLabel("Queens",{exact:true}).uncheck();
  await command("Done");
  await total(12);
  assert.equal(await refreshes(),0);
  await filter("Apply");
  await total(17);
  assert.equal(await refreshes(),1);
  await controls.locator(".dvPickerButton").click();
  assert.ok(await dialog.getByLabel("Staten Island",{exact:true}).isVisible());
  await command("Cancel");
  // Regeneration uses the reviewed Train selection even while the dashboard shows bus trips.
  await page.click("#dashExport");
  const html=(await download("Download HTML")).toString();
  assert.doesNotMatch(html,/PRIVATE_BUS|Brooklyn|Queens|gold\.trips|applyMode|exportSettings/);
  const reader=await offline();
  await reader.setContent(html);
  assert.equal(await reader.locator(".dashNumber").innerText(),"12");
  await filter("Clear all");
  await total(17);
  await filter("Apply");
  await total(92);
  await filter("Reset to defaults");
  await total(92);
  // Stop in the same task before the worker can answer. Failed dependent
  // pickers have no rows and must not be mistaken for empty choice lists.
  await controls.getByRole("button",{name:"Apply",exact:true}).evaluate(apply=>{
    apply.click();
    document.querySelector("#dashStatus button").click();
  });
  await page.locator("#dashStatus").getByRole("button",{name:"Retry"}).waitFor();
  assert.equal(await controls.getByText("Data unavailable",{exact:true}).count(),2);
  assert.equal(await controls.locator(".dvMissing").count(),0);
  assert.match(await page.locator("#dashGrid").innerText(),/Data unavailable/);
  await page.locator("#dashStatus button").click();
  await total(12);

  // Train disappears. Dropping that restriction would silently include bus trips.
  await page.click("#refresh");
  const long="X".repeat(4097);
  await link(bus+long+",Queens,0\n");
  await command("Review files");
  await command("Apply refresh");
  await total("No value");
  assert.ok(await controls.getByText("No match with filters",{exact:true}).isVisible());
  await controls.locator(".dvPickerButton").click();
  assert.equal(await dialog.getByRole("checkbox",{name:"Queens",exact:true}).getAttribute("aria-description"),"No match");
  await command("Cancel");
  await filter("Clear all");
  await filter("Apply");
  await total(69);
  await page.click("#dashEdit");
  const edit=()=>controls.getByRole("button",{name:/Edit filter .*Service/i}).click();
  await edit();
  const initial=dialog.getByLabel("Default value");
  await initial.selectOption({label:long});
  await command("Apply");
  assert.match(await dialog.innerText(),/4,096/);
  await command("Cancel");
  await edit();
  assert.equal(await initial.locator("option:checked").innerText(),"Train");
  await initial.selectOption({label:"PRIVATE_BUS"});
  await command("Apply");
  await total(69);
  await page.click("#dashEdit");
  await page.keyboard.press("Control+s");
  const updated=JSON.parse(await download("Download project"));
  assert.equal(updated.workspace.boards.items[0].filters[0].initial,"PRIVATE_BUS");
  assert.deepEqual(errors,[]);
});
