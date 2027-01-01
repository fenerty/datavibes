const assert = require("node:assert/strict");
const fs = require("node:fs");

const rides = (...rows) => "ride_id,miles,route\n"+rows.join("\n")+"\n";
const winter = {
  "rides-01.csv":rides("001,30,Road","002,25,Trail","003,13,Road"),
  "rides-02.csv":rides("003,13,Road","004,10,Trail","005,13,Road")
};
const spring = {...winter,"rides-03.csv":rides("005,13,Road","006,20,Trail","007,11,Road")};

// Substitute only the native directory chooser. The app still reads each
// File, matches the pattern, compares overlaps, and builds the real views.
async function folderPicker(page, files) {
  await page.evaluate(input => {
    window.guideFiles=input;
    window.showDirectoryPicker=async ({mode})=>{
      if (mode!=="read") throw Error("Expected a read-only folder");
      return {
        kind:"directory",name:"Cycling exports",
        async *values() {
          for (const [name,text] of Object.entries(window.guideFiles))
            yield {kind:"file",name,getFile:async()=>new File([text],name,{type:"text/csv"})};
        }
      };
    };
  },files);
}

async function captureFolder({page,shot,open}) {
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const field=name=>page.locator("#settings").getByLabel(name);
  async function ready() {
    await dialog.waitFor({state:"hidden"});
    await page.locator("#project:enabled").waitFor();
    assert.deepEqual(await page.locator("#notice:visible, #error:visible").allTextContents(),[]);
  }

  await open();
  await folderPicker(page,winter);
  await page.click("#import");
  await dialog.locator('input[type="file"]').setInputFiles({
    name:"rides-01.csv",mimeType:"text/csv",buffer:Buffer.from(winter["rides-01.csv"])
  });
  await dialog.getByLabel(/rides-01\.csv →/).fill("rides");
  await dialog.locator(".import-preview tbody td").first().waitFor();
  await shot("import",dialog);
  await command("Import tables");
  await ready();

  await page.click("#project");
  await command("Connect folder");
  await command("Choose folder");
  await dialog.getByRole("combobox",{name:"Destination",exact:true}).selectOption("rides");
  await dialog.getByLabel("Filename pattern").fill("rides-*.csv");
  await dialog.getByLabel("Combine rows").selectOption("key");
  await dialog.getByLabel("Match records by").selectOption("ride_id");
  await dialog.locator(".matchList summary").click();
  await shot("folder",dialog);
  await command("Review files");
  await dialog.getByText("5 kept",{exact:true}).waitFor();
  await dialog.getByLabel("Combine rows").selectOption("append");
  await command("Recheck rows");
  await dialog.getByText("6 kept",{exact:true}).waitFor();
  await dialog.locator(".folderReview summary").click();
  await shot("folder-events",dialog);
  await dialog.getByLabel("Combine rows").selectOption("key");
  await dialog.getByLabel("Match records by").selectOption("ride_id");
  await command("Recheck rows");
  await dialog.getByText("5 kept",{exact:true}).waitFor();
  await command("Connect folder");
  await ready();

  await page.click("#next:enabled");
  await ready();
  await page.getByLabel("Silver view name").fill("clean_rides");
  await page.click("#next:enabled");
  await ready();
  await page.getByLabel("Gold view name").fill("route_totals");
  await field("Calculation").selectOption("sum");
  await field("Measure").selectOption("miles");
  await field("Group by").selectOption("route");
  await page.click("#run");
  await ready();
  await page.click("#next:enabled");
  await page.locator("#finish").getByRole("button",{name:"Create dashboard"}).click();
  await dialog.getByLabel("Dashboard name").fill("Miles by route");
  await command("Create dashboard");
  await page.locator(".dashNumber").filter({hasText:/^91$/}).waitFor();

  await page.evaluate(files=>{window.guideFiles=files;},spring);
  await page.click("#refresh");
  await dialog.locator(".folderReview, #error:visible").waitFor();
  assert.deepEqual(await dialog.locator("#error:visible").allTextContents(),[]);
  await dialog.locator(".folderReview summary").click();
  assert.match(await dialog.innerText(),/9 read.*2 repeats excluded.*5 → 7 kept/s);
  await shot("refresh",dialog);
  await command("Apply refresh");
  await page.locator(".dashNumber").filter({hasText:/^122$/}).waitFor();
  await page.click("#saveProject");
  await dialog.getByLabel("Project name").fill("Monthly rides");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const buffer=fs.readFileSync(await download.path());

  await open("home");
  await folderPicker(page,spring);
  await page.click("#project");
  await command("Open project");
  await dialog.locator('input[type="file"]').setInputFiles({
    name:download.suggestedFilename(),mimeType:"application/json",buffer
  });
  await command("Review project");
  await command("Choose folder");
  await dialog.locator(".matchList summary").click();
  await shot("reopen",dialog);
  await command("Open and run");
  await command("Open project");
  await page.locator(".dashNumber").filter({hasText:/^122$/}).waitFor();
}

module.exports={captureFolder,practiceFiles:spring,folderPicker};
