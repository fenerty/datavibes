const assert=require("node:assert/strict");
const {folderPicker}=require("./capture-folder.cjs");

const january="ride_id;ride_date;route;miles\n001;03/01/2026;Road;30\n002;08/01/2026;Trail;25\n003;24/01/2026;Road;13\n";
const february="ride_id;ride_date;route;miles;elevation\n003;24/01/2026;Road;13;140\n004;02/02/2026;Trail;10;80\n005;11/02/2026;Road;13;100\n";

// January introduces explicit CSV settings. February adds a field and
// repeats a prior ride. Preserve every saved column and compare the totals.
async function captureParsing({page,shot,open}){
  await open();
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const first=dialog.locator(".import-preview tbody td").first();
  async function ready(){
    await dialog.waitFor({state:"hidden"});
    await page.locator("#project:enabled").waitFor();
    assert.deepEqual(await page.locator("#error:visible,#notice:visible").allTextContents(),[]);
  }
  await folderPicker(page,{"rides-01.csv":january});
  await page.click("#import");
  await dialog.locator('input[type="file"]').setInputFiles({name:"rides-01.csv",mimeType:"text/csv",buffer:Buffer.from(january)});
  await dialog.getByLabel(/rides-01\.csv →/).fill("rides");
  await command("CSV options");
  await dialog.getByLabel("Separator").selectOption(";");
  await first.waitFor();
  const column=dialog.getByRole("combobox",{name:"Column",exact:true});
  const read=dialog.getByLabel("Read as");
  await column.selectOption("ride_date");
  await read.selectOption("dmy");
  await first.waitFor();
  await column.selectOption("miles");
  await read.selectOption("integer");
  await first.waitFor();
  assert.equal(await first.innerText(),"001");
  assert.match(await dialog.innerText(),/2026-01-24/);
  await shot("import-options");
  await command("Import tables");
  await ready();
  await page.click("#project");
  await command("Connect folder");
  await command("Choose folder");
  await dialog.getByRole("combobox",{name:"Destination",exact:true}).selectOption("rides");
  await dialog.getByLabel("Filename pattern").fill("rides-*.csv");
  assert.equal(await dialog.getByLabel("CSV separator").inputValue(),";");
  await command("Review files");
  await dialog.getByText("3 kept",{exact:true}).waitFor();
  await command("Connect folder");
  await ready();
  await page.click("#next:enabled");
  await ready();
  await page.getByLabel("Silver view name").fill("clean_rides");
  await page.click("#next:enabled");
  await ready();
  const setting=name=>page.locator("#settings").getByLabel(name);
  await page.getByLabel("Gold view name").fill("route_totals");
  await setting("Calculation").selectOption("sum");
  await setting("Measure").selectOption("miles");
  await setting("Group by").selectOption("route");
  await page.click("#run");
  await ready();
  await page.click("#next:enabled");
  await page.locator("#finish").getByRole("button",{name:"Create dashboard"}).click();
  await dialog.getByLabel("Dashboard name").fill("Miles by route");
  await command("Create dashboard");
  const counter=page.locator(".dashNumber");
  await counter.filter({hasText:/^68$/}).waitFor();
  await page.evaluate(file=>{window.guideFiles["rides-02.csv"]=file;},february);
  await page.click("#refresh");
  await dialog.locator(".folderReview,#error:visible").waitFor();
  assert.deepEqual(await dialog.locator("#error:visible").allTextContents(),[]);
  assert.match(await dialog.innerText(),/6 read.*1 repeat excluded.*3 → 5 kept.*elevation.*2 views.*1 dashboard.*silver.clean_rides.*gold.route_totals/s);
  assert.equal(await dialog.getByRole("button",{name:"Apply refresh"}).isDisabled(),true);
  await shot("folder-fields");
  await dialog.getByLabel("Exclude this field from bronze.rides").check();
  await command("Apply refresh");
  await counter.filter({hasText:/^91$/}).waitFor();
}
module.exports={captureParsing,january,february};
