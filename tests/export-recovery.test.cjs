const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const {groupPositions,sameScope} = require("../src/export-queries.js");

test("linked groups require one exact visible match, including missing and empty labels",()=>{
  const rows = ["",null,"(Missing)","01","1","A","A"," A"].map(v=>[v,1]);
  assert.deepEqual(groupPositions(rows,["01","1","",null,"(Missing)"," A","A","removed"]),[3,4,0,1,2,7,-1,-1]);
  const a={source:"gold.sales",column:"region",value:null};
  const b={source:"gold.sales",column:"channel",value:""};
  assert.ok(sameScope([a,b],[b,a]));
  for (const change of [{source:"gold.other"},{column:"sector"},{value:""},{value:"(Missing)"}])
    assert.equal(sameScope([a],[{...a,...change}]),false);
});

test("a missing linked group blocks publication until explicitly repaired, without broadening scope",
  {timeout:100000},async t=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(20000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const download=async name=>{
    const [file]=await Promise.all([page.waitForEvent("download"),command(name)]);
    return fs.readFileSync(await file.path(),"utf8");
  };
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await page.click("#dashboards");
  await page.locator(".plotPoint").first().waitFor();
  await page.keyboard.press("Control+s");
  const project=JSON.parse(await download("Download project"));
  project.version=5;
  const setup={
    title:"Short rides",widgets:[{index:0,title:"Distance"},{index:3,title:"Miles by day"}],
    driver:3,groups:["6 Sat","1 Mon"],
    filters:[{source:"gold.ride_log",column:"distance_band",value:"Under 15 mi"}]
  };
  project.workspace.boards.items[0].exportSettings=setup;
  // This omitted widget is valid under the saved filter. Its sum becomes
  // infinite on the full dashboard and must not veto unrelated summaries.
  const gold=project.views.find(view=>view.name==="ride_log");
  gold.sql="SELECT *, 1.0 / (miles - 30) AS ratio FROM ("+gold.sql+") AS rides";
  project.workspace.boards.items[0].widgets[2].measure="ratio";
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input[type=file]").setInputFiles({
    name:"monthly.datavibes.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(project))
  });
  await command("Review project");
  await command("Open and run");
  await page.locator("#dashboard .dashNumber").first().waitFor();
  await page.click("#dashExport");
  await dialog.getByText("Check saved export",{exact:true}).waitFor();
  assert.equal(await dialog.getByText("Download HTML").count(),0);
  await command("Edit settings");
  await dialog.getByText("Unavailable groups",{exact:true}).waitFor();
  assert.equal(await dialog.getByRole("checkbox",{name:"6 Sat"}).isChecked(),true);
  await command("Review export");
  await dialog.locator("#error:visible").waitFor();
  assert.equal(await dialog.getByText("Download HTML").count(),0);
  await command("Remove unavailable groups");
  await command("Review export");
  await command("Replace settings");
  await command("Save project");
  const repaired=JSON.parse(await download("Download project"));
  assert.deepEqual(repaired.workspace.boards.items[0].exportSettings,{...setup,groups:["6 Sat"]});
  await page.click("#dashExport");
  const html=await download("Download HTML");
  assert.doesNotMatch(html,/Under 15 mi|distance_band|1 Mon|exportSettings/);
  const snapshot=JSON.parse(html.match(/<script id="snapshot" type="application\/json">([^<]+)<\/script>/)[1]);
  assert.equal(snapshot.filtered,true);
  assert.deepEqual(snapshot.views.map(view=>view[0].rows[0][0]),[36,10]);
  assert.equal(await page.locator("#dashboard .dashNumber").first().textContent(),"91");
  // A one-time change to the export scope doesn't overwrite the saved one.
  await page.click("#dashExport");
  await command("Edit settings");
  await dialog.getByLabel("Dashboard title").fill("Public report");
  await dialog.locator(".shareChoice").first().getByRole("textbox").fill("Public distance");
  await dialog.getByRole("checkbox",{name:"Include Rides",exact:true}).check();
  await command("Use dashboard filters");
  await dialog.getByText("Restore saved filters",{exact:true}).waitFor();
  assert.equal(await dialog.getByLabel("Include Miles per ride").isDisabled(),true);
  assert.equal(await dialog.getByLabel("Dashboard title").inputValue(),"Public report");
  assert.equal(await dialog.locator(".shareChoice").first().getByRole("textbox").inputValue(),"Public distance");
  assert.equal(await dialog.getByRole("checkbox",{name:"Include Rides",exact:true}).isChecked(),true);
  await dialog.getByRole("checkbox",{name:"Include Rides",exact:true}).uncheck();
  await command("Restore saved filters");
  await dialog.getByText("Use dashboard filters",{exact:true}).waitFor();
  assert.equal(await dialog.getByLabel("Include Miles per ride").isDisabled(),false);
  assert.equal(await dialog.locator(".shareChoice input:checked").count(),2);
  await command("Use dashboard filters");
  await command("Review export");
  await dialog.getByText("Download HTML",{exact:true}).waitFor();
  assert.equal(await dialog.locator(".shareTotal strong").first().textContent(),"91");
  await page.keyboard.press("Escape");
  await page.click("#dashExport");
  await dialog.getByText("Download HTML",{exact:true}).waitFor();
  assert.equal(await dialog.locator(".shareTotal strong").first().textContent(),"36");
  assert.deepEqual(errors,[]);
});
