const assert=require("node:assert/strict");
const {openExample}=require("./dashboard-example.cjs");

async function captureDatasets({page,open,shot}){
  await page.setViewportSize({width:1360,height:960});
  await open("home");
  await openExample(page);
  const dialog=page.locator("#dialog"),panel=page.locator("#dashInspector"),board=page.locator("#dashboard");
  const ready=()=>page.locator("#dashboard:not([aria-busy]) #dashEdit").waitFor();
  const click=(root,name)=>root.getByRole("button",{name,exact:true}).click();
  const command=name=>click(dialog,name);
  await click(board,"Edit");
  await click(board,"Data");
  await board.getByLabel("Start from").selectOption("gold.weather");
  await board.getByLabel("Dataset name").fill("weather");
  await click(board,"Run preview");
  await board.locator(".dvResult table").waitFor();
  assert.match(await board.locator(".dvStatus").innerText(),/21 rows/);
  await shot("report-dataset");
  await page.click("#saveProject");
  await dialog.locator(".pendingEdits").waitFor();
  await shot("pending-edits",dialog);
  await dialog.getByRole("button",{name:/Return to dataset/}).click();
  assert.ok(await board.getByRole("button",{name:"Create dataset",exact:true}).isEnabled());
  await click(board,"Create dataset");
  await ready();
  const add=async(title,source,measure,group)=>{
    await click(board,"Add visualization");
    await dialog.getByLabel("Dataset").selectOption(source);
    await dialog.getByLabel("Visualization").selectOption(group?"bar":"counter");
    await command("Add visualization");
    await ready();
    for(const [name,value] of [["Calculation","sum"],["Field",measure],...(group?[["Group by",group]]:[])]){
      await panel.getByRole("combobox",{name,exact:true}).selectOption(value);
      await ready();
    }
    await panel.getByLabel("Widget title").fill(title);
  };
  await add("Selected trips","gold.trips","trips");
  await add("Rainfall total (mm)","dataset.weather","rain_mm");
  await add("All trips","gold.trips","trips");
  await add("Trips by borough","gold.trips","trips","borough");
  await panel.getByLabel("Width").selectOption("full");
  const map=async(mode,field,mapping)=>{
    await click(board,"Add filter");
    await dialog.getByLabel("Filter type").selectOption(mode);
    await dialog.getByLabel("Filter field").selectOption(field);
    await dialog.getByLabel("Map to weather (dashboard)").selectOption(mapping);
    await dialog.locator(".scopeList label").filter({hasText:"All trips"}).locator("input").uncheck();
    if(mode==="range") await shot("report-fields");
    await command("Add filter");
    await ready();
  };
  await map("multi","borough","district");
  await map("range","pickup_date","observed_on");
  const choose=async(index,fill)=>{
    await board.locator(".dvPickerButton").nth(index).click();
    await fill();
    await dialog.getByLabel("Save as default in this project").check();
    await command("Apply");
    await ready();
  };
  await choose(0,async()=>{
    for(const name of ["Brooklyn","Queens"]) await dialog.getByLabel(name,{exact:true}).check();
  });
  await choose(1,async()=>{
    await dialog.getByLabel("Start date").fill("2026-03-02");
    await dialog.getByLabel("End date").fill("2026-03-04");
  });
  await click(board,"Done");
  await ready();
  await board.locator(".plotPoint").first().waitFor();
  assert.deepEqual(await board.locator(".dashNumber").evaluateAll(items=>items.map(n=>n.title)),["726","44","3737"]);
  await page.evaluate(()=>window.scrollTo(0,0));
  await shot("report-mapped");
  const mode=async value=>{
    await click(board,"Dashboard settings");
    await dialog.getByLabel("Apply filters").selectOption(value);
    await command("Apply");
  };
  const controls=board.locator("#dashFilters");
  const totals=()=>board.locator(".dashNumber").evaluateAll(items=>items.map(n=>n.title));
  await mode("manual");
  await controls.locator(".dvPickerButton").first().click();
  await dialog.getByLabel("Queens",{exact:true}).uncheck();
  await command("Done");
  await controls.locator(".dvPickerButton").last().click();
  await dialog.getByLabel("End date").fill("2026-03-03");
  await command("Done");
  assert.deepEqual(await totals(),["726","44","3737"]);
  assert.equal(await board.locator("#dashExport").isDisabled(),true);
  await shot("report-pending");
  await click(controls,"Apply");
  await ready();
  assert.deepEqual(await totals(),["335","16","3737"]);
  await click(controls,"Reset to defaults");
  await click(controls,"Apply");
  await ready();
  assert.deepEqual(await totals(),["726","44","3737"]);
  await mode("");
  await click(board,"Edit");
  await click(board,"Edit All trips");
  await panel.getByLabel("Widget title").fill("Reference trips");
  await click(panel,"+ Filter field");
  await dialog.getByLabel("Filter field").selectOption("borough");
  await dialog.getByLabel("Manhattan",{exact:true}).check();
  await command("Apply");
  await ready();
  await panel.getByRole("button",{name:"Edit widget filter"}).waitFor();
  assert.deepEqual(await totals(),["726","44","1741"]);
  await page.evaluate(()=>window.scrollTo(0,0));
  await shot("widget-filter");
  await click(board,"Done");
  await ready();
  await click(board,"Filters for Reference trips");
  assert.match(await dialog.innerText(),/Manhattan/);
  await command("Done");
  // Return to the same three totals used in the export exercise.
  await click(board,"Edit");
  await click(board,"Edit Reference trips");
  await click(panel,"Edit widget filter");
  await command("Remove filter");
  await ready();
  await panel.getByLabel("Widget title").fill("All trips");
  await click(board,"Done");
  await ready();
  assert.deepEqual(await totals(),["726","44","3737"]);
}
module.exports={captureDatasets};
