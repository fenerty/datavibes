const assert=require("node:assert/strict");
const fs=require("node:fs");
const {practiceFiles,folderPicker}=require("./capture-folder.cjs");

// The exercise begins with Gold at ride grain and no dashboard definition.
// Use the same overlap and CSV downloads as the folder exercise.
const starter={
  version:3,sample:false,
  inputs:[{name:"rides",format:"csv",pattern:"rides-*.csv",recordKey:"ride_id",
    columns:["ride_id","miles","route"].map(name=>[name,"VARCHAR"])}],
  views:[
    {layer:"silver",name:"clean_rides",sql:"SELECT ride_id, miles::INTEGER AS miles, route FROM bronze.rides"},
    {layer:"gold",name:"ride_log",sql:"SELECT ride_id, route, miles, CASE WHEN miles < 15 THEN 'Under 15 mi' ELSE '15+ mi' END AS distance_band FROM silver.clean_rides"}
  ]
};
const filename="monthly-rides.datavibes.json";
const samples={[filename]:JSON.stringify(starter)};

async function captureReports({page,open,shot}) {
  await page.setViewportSize({width:1360,height:920});
  const board=page.locator("#dashboard"),dialog=page.locator("#dialog"),panel=page.locator("#dashInspector");
  const button=(scope,name)=>scope.getByRole("button",{name,exact:true});
  const command=name=>button(dialog,name).click();
  const click=name=>button(board,name).click();
  const ready=()=>page.locator("#dashboard:not([aria-busy]) .dashCard").first().waitFor();
  const tab=name=>board.getByRole("tab",{name,exact:true}).click();
  const winter={...practiceFiles};
  delete winter["rides-03.csv"];
  async function load(buffer) {
    await open("home");
    await folderPicker(page,winter);
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[type="file"]').setInputFiles({name:filename,mimeType:"application/json",buffer});
    await command("Review project");
    await command("Choose folder");
    await command("Open and run");
    await command("Open project");
    await dialog.waitFor({state:"hidden"});
    await page.locator("#dashboards:enabled").waitFor();
  }
  async function counters(...numbers) {
    await ready();
    assert.deepEqual(await board.locator(".dashNumber").allTextContents(),numbers.map(String));
  }
  async function sqlFor(title,filtered,{goldRows,count,image}={}) {
    await click("Inspect data and SQL for "+title);
    assert.equal((await dialog.locator(".readout").textContent()).includes("WHERE"),filtered);
    if (goldRows!==undefined) {
      const details=await dialog.innerText();
      assert.ok(details.includes("Reused in memory · "+goldRows+" rows before dashboard filters"));
      assert.match(details,/Query result · 1 row\b/);
      assert.deepEqual(await dialog.locator("tbody td").allTextContents(),[String(count)]);
    }
    if (image) await shot(image);
    await page.keyboard.press("Escape");
  }
  await load(Buffer.from(samples[filename]));
  await page.click("#dashboards");
  await board.getByRole("button",{name:"Create dashboard",description:"View gold.ride_log",exact:true}).click();
  await dialog.getByLabel("Dashboard name").fill("Monthly rides");
  await dialog.getByLabel("Group by").selectOption("distance_band");
  await command("Create dashboard");
  await counters(91,2,18.2);
  await click("Edit");
  await click("Edit Distinct distance band");
  await panel.getByLabel("Calculation").selectOption("count");
  await ready();
  await panel.getByLabel("Widget title").fill("Rides");
  assert.equal(await button(board,"Edit Rides").count(),1);
  assert.equal(await button(board,"Inspect data and SQL for Rides").count(),1);
  await click("Add page");
  const title=board.getByRole("textbox",{name:"Page name"});
  await title.fill("Ride details");
  await title.press("Enter");
  await tab("Overview");
  for (const name of ["Average of miles","Ride log records"]) {
    await click("Edit "+name);
    await panel.getByLabel("Move to page").selectOption({label:"Ride details"});
    await ready();
    await tab("Overview");
  }
  await click("Edit Rides");
  await button(panel,"← Earlier").click();
  await panel.getByLabel("Width").selectOption("half");
  await click("Edit Sum of miles");
  await panel.getByLabel("Width").selectOption("half");
  await page.evaluate(()=>window.scrollTo(0,0));
  await shot("report-pages");
  await click("Clone");
  await counters(5,91,91);
  await page.keyboard.press("Control+z");
  await counters(5,91);
  await page.keyboard.press("Control+Shift+z");
  await counters(5,91,91);
  await page.evaluate(()=>window.scrollTo(0,0));
  await shot("report-clone");
  await click("Undo");
  await counters(5,91);
  await click("Edit filter Distance band");
  await dialog.locator(".scopeGroup").first().getByText("Only this page").click();
  assert.equal(await dialog.getByLabel("Apply to").inputValue(),"page");
  await shot("report-page-filter");
  await command("Apply");
  await ready();
  await board.locator(".dashChoice select").selectOption({label:"Under 15 mi"});
  await counters(3,36);
  await click("Edit Sum of miles");
  await panel.getByLabel("Move to page").selectOption({label:"Ride details"});
  await counters(91,18.2);
  await click("Undo");
  await counters(3,36);
  await click("Reset filters");
  await counters(5,91);
  await click("Edit filter Distance band");
  const chart="Sum of miles by distance band";
  await dialog.locator("label").filter({hasText:chart}).locator("input").uncheck();
  assert.equal(await dialog.getByLabel("Apply to").inputValue(),"custom");
  await shot("report-scope");
  await command("Apply");
  await ready();
  await click("Done");
  await counters(5,91);
  const short=board.getByRole("button",{name:/^Under 15 mi/});
  const bars=board.locator(".plotPoint");
  await short.waitFor();
  const allBands=await bars.allTextContents();
  await short.press("Enter");
  await counters(3,36);
  await short.waitFor();
  assert.deepEqual(await bars.allTextContents(),allBands);
  await shot("report-filtered");
  await sqlFor("Rides",true,{goldRows:5,count:3,image:"report-gold"});
  await sqlFor(chart,false);
  await tab("Ride details");
  await counters(18.2);
  assert.equal(await board.locator("tbody tr").count(),5);
  await tab("Overview");
  await click("Reset filters");
  await counters(5,91);
  await click("Export HTML");
  assert.equal(await dialog.getByLabel("Include Average of miles").isChecked(),false);
  await dialog.getByLabel("Interactive filter").selectOption({label:chart});
  await dialog.getByRole("checkbox",{name:"Under 15 mi",exact:true}).check();
  await command("Review export");
  await command("Save settings");
  const [copy]=await Promise.all([page.waitForEvent("download"),command("Download HTML")]);
  const html=fs.readFileSync(await copy.path(),"utf8");
  assert.doesNotMatch(html,/Ride details|Average of miles|ride_id|gold\.ride_log|rides-\*|clean_rides/);
  await dialog.waitFor({state:"hidden"});
  await short.press("Enter");
  await counters(3,36);
  await page.click("#saveProject");
  const [project]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const buffer=fs.readFileSync(await project.path());
  const spec=JSON.parse(buffer);
  assert.equal(spec.version,13);
  assert.deepEqual(spec.workspace.boards.items[0].filters[0].targets,[0,1]);
  await load(buffer);
  await counters(5,91);
  await page.evaluate(files=>window.guideFiles=files,practiceFiles);
  await page.click("#refresh");
  await dialog.locator(".folderReview").waitFor();
  assert.match(await dialog.innerText(),/9 read.*2 repeats excluded.*5 → 7 kept/s);
  await command("Apply refresh");
  await counters(7,122);
  await short.waitFor();
  assert.match(await short.getAttribute("aria-label"),/Under 15 mi.*47/);
  assert.match(await board.getByRole("button",{name:/^15\+ mi/}).getAttribute("aria-label"),/15\+ mi.*75/);
  await shot("report-refresh");
  await sqlFor("Rides",false,{goldRows:7,count:7});
  await tab("Ride details");
  await counters(17.429);
  assert.equal(await board.locator("tbody tr").count(),7);
  await tab("Overview");
  await click("Export HTML");
  await button(dialog,"Edit settings").waitFor();
  assert.deepEqual(await dialog.locator(".shareTotal strong").allTextContents(),["7","122","4","47"]);
  await page.keyboard.press("Escape");
  return html;
}
module.exports={captureReports,samples};
