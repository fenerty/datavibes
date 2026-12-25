const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {tmpdir}=require("node:os");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");

test("publish only approved pages and keep scoped answers and links after reopening", {timeout:120000},async t=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const errors=[];
  async function offline() {
    const page=await browser.newPage({offline:true,serviceWorkers:"block"});
    page.setDefaultTimeout(20000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push(r.url());});
    return page;
  }
  const page=await offline();
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  async function download(name) {
    const [file]=await Promise.all([page.waitForEvent("download"),command(name)]);
    if (name!=="Download HTML") return file.path();
    const dest=path.join(tmpdir(),"dashboard-"+crypto.randomUUID()+".html");
    await file.saveAs(dest);
    t.after(()=>fs.unlinkSync(dest));
    return dest;
  }
  async function save() {
    await page.click("#saveProject");
    return JSON.parse(fs.readFileSync(await download("Download project"),"utf8"));
  }
  async function open(project) {
    await page.click("#project");
    await command("Open project");
    await dialog.locator("input[type=file]").setInputFiles({
      name:"sample.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(project))
    });
    await command("Review project");
    await command("Open and run");
    await dialog.waitFor({state:"hidden"});
    await page.locator("#dashboard .dashNumber").first().waitFor();
  }
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await page.click("#dashboards");
  await page.locator("#dashboard .dashNumber").first().waitFor();
  const project=await save();
  project.version=13;
  const board=project.workspace.boards.items[0];
  board.pages=["PRIVATE_MAIN","PRIVATE_DETAIL"];
  board.page=1;
  for (const i of [0,4]) board.widgets[i].page=1;
  board.widgets[3].title="PRIVATE_CHART";
  board.filters[1].targets=[0,1];
  await open(project);

  const include=name=>dialog.getByRole("checkbox",{name:"Include "+name,exact:true});
  await page.click("#dashExport");
  assert.equal(await dialog.getByRole("group",{name:"PRIVATE_MAIN"}).locator("input:checked").count(),0);
  assert.equal(await dialog.getByRole("group",{name:"PRIVATE_DETAIL"}).locator("input:checked").count(),2);
  await include("Rides").check();
  await include("Miles per ride").check();
  await dialog.locator("#shareDriver").selectOption({label:"Rides by distance"});
  await dialog.getByRole("checkbox",{name:"Under 15 mi"}).check();
  await command("Review export");
  await command("Save settings");
  assert.match(await dialog.locator(".shareScope").innerText(),/Total miles, Rides/);
  const file=await download("Download HTML");
  assert.doesNotMatch(fs.readFileSync(file,"utf8"),/PRIVATE_|gold\.ride_log|driverTargets|distance_band|ride_day/);

  // Another browser profile receives only the file and remains offline.
  const reader=await offline();
  await reader.setViewportSize({width:375,height:760});
  await reader.goto(pathToFileURL(file).href);
  const counts=()=>reader.locator(".dashNumber").allTextContents();
  assert.deepEqual(await counts(),["91","5","18.2"]);
  await reader.locator("#viewChoice").selectOption("1");
  assert.deepEqual(await counts(),["36","3","18.2"]);
  assert.match(await reader.locator(".dashFoot").nth(2).innerText(),/Fixed/);

  const reopened=await save();
  const current=reopened.workspace.boards.items[0];
  assert.deepEqual(current.exportSettings.driverTargets,[0,1]);
  // The saved public setup follows its approved scope independently.
  current.filters[1].targets=[0,2];
  await open(reopened);
  await page.click("#dashExport");
  await dialog.locator(".shareList").nth(1).waitFor();
  assert.deepEqual(await dialog.locator(".shareList").nth(1).locator(".shareTotal strong").allTextContents(),
    ["36","3","18.2"]);
  await command("Edit settings");
  await command("Use dashboard filters");
  await dialog.getByRole("button",{name:"Restore saved filters"}).waitFor();
  await command("Review export");
  await dialog.locator(".shareList").nth(1).waitFor();
  assert.deepEqual(await dialog.locator(".shareList").nth(1).locator(".shareTotal strong").allTextContents(),
    ["36","5","12"]);
  await page.keyboard.press("Escape");

  await page.locator("#dashFilters select").nth(1).selectOption({label:"Under 15 mi"});
  await page.locator("#dashboard .dashNumber").filter({hasText:/^36$/}).waitFor();
  await page.click("#dashExport");
  await command("New export");
  await dialog.locator("#shareDriver").selectOption({label:"Rides by distance"});
  assert.equal(await dialog.getByRole("checkbox",{name:"25+ mi"}).isDisabled(),true);
  assert.match(await dialog.innerText(),/groups conflict/);
  await dialog.locator("#shareDriver").selectOption("");
  await include("Rides").check();
  await include("Rides by distance").uncheck();
  assert.match(await dialog.locator(".shareScope").innerText(),/Applies only to Total miles/);
  await command("Review export");
  await command("Replace settings");
  const restricted=await download("Download HTML");
  assert.doesNotMatch(fs.readFileSync(restricted,"utf8"),/PRIVATE_|Under 15 mi|distance_band|ride_day/);
  await reader.goto(pathToFileURL(restricted).href);
  assert.deepEqual(await counts(),["36","5"]);
  assert.match(await reader.locator(".dashFoot").nth(0).innerText(),/Filtered/);
  assert.match(await reader.locator(".dashFoot").nth(1).innerText(),/All rows/);
  const saved=(await save()).workspace.boards.items[0].exportSettings;
  assert.deepEqual(saved.filters,[{source:board.source,column:"distance_band",value:"Under 15 mi",targets:[0]}]);
  assert.deepEqual(errors,[]);
});
