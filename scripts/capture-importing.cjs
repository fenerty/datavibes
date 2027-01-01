const assert=require("node:assert/strict");
const {practiceFiles}=require("./capture-folder.cjs");

const inventory=units=>'item_id\titem\tunits\n001\t"Green\ttea"\t'+units+'\n002\tCoffee, dark\t6\n';
const stock={"stock.tsv":inventory(4),"stock.tab":inventory(7)};

async function captureTabs({page,shot,open}) {
  const file=name=>({name,mimeType:"text/tab-separated-values",buffer:Buffer.from(stock[name])});
  const expected=units=>["001","Green\ttea",units,"002","Coffee, dark","6"];
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const cells=dialog.locator(".import-preview tbody td");
  await open("home");
  await page.click("#import");
  await dialog.getByLabel("Choose files",{exact:true}).setInputFiles(file("stock.tsv"));
  await command("TSV options");
  assert.equal(await dialog.getByLabel("Separator").inputValue(),"\t");
  await cells.first().waitFor();
  await dialog.getByRole("combobox",{name:"Column",exact:true}).selectOption("units");
  await dialog.getByLabel("Read as").selectOption("integer");
  await dialog.locator(".import-preview th",{hasText:"BIGINT"}).waitFor();
  assert.deepEqual(await cells.allTextContents(),expected("4"));
  await shot("import-tabs",dialog);
  await command("Import tables");
  await dialog.waitFor({state:"hidden"});
  await page.click("#refresh");
  await dialog.getByLabel(/default\.stock/).setInputFiles(file("stock.tab"));
  await command("Review files");
  await command("Apply refresh");
  await dialog.waitFor({state:"hidden"});
  await page.locator("#next:enabled").waitFor();
  assert.deepEqual(await page.locator("#results tbody td").allTextContents(),expected("7"));
}

async function captureCombined({page,shot,open},files) {
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const ids=page.locator("#results tbody td:first-child");
  await open("home");
  await page.click("#import");
  await dialog.getByLabel("Choose files",{exact:true}).setInputFiles(files.slice(0,2));
  await dialog.getByRole("radio",{name:"Combine into one table"}).check();
  await dialog.getByRole("textbox",{name:"Table name"}).fill("rides");
  await dialog.getByText(/6 rows/).first().waitFor();
  await shot("import-combined",dialog);
  await command("Import table");
  await dialog.waitFor({state:"hidden"});
  await page.locator("#next:enabled").waitFor();
  assert.deepEqual((await ids.allTextContents()).sort(),["001","002","003","003","004","005"]);

  await page.click("#refresh");
  await dialog.getByLabel(/default\.rides/).setInputFiles(files);
  await command("Review files");
  await dialog.getByText(/9 rows/).waitFor();
  await shot("refresh-combined",dialog);
  await command("Apply refresh");
  await dialog.waitFor({state:"hidden"});
  await page.locator("#next:enabled").waitFor();
  assert.deepEqual((await ids.allTextContents()).sort(),["001","002","003","003","004","005","005","006","007"]);
  await page.click('[data-panel="columns"]');
  await page.getByText("Combined files · All rows",{exact:true}).click();
  assert.equal(await page.locator("#inspect .projectReview pre").innerText(),
    files.map(file=>file.name+" · 3 rows").join("\n"));
}

async function captureImporting({page,shot,open}) {
  await page.setViewportSize({width:1360,height:940});
  await captureTabs({page,shot,open});
  const files=Object.entries(practiceFiles).map(([name,text])=>({
    name,mimeType:"text/csv",buffer:Buffer.from(text)
  }));
  await captureCombined({page,shot,open},files);
  await open("home");
  await page.click("#import");
  const dialog=page.locator("#dialog");
  await dialog.getByLabel("Choose files",{exact:true}).setInputFiles(files.slice(0,2));
  assert.ok(await dialog.getByRole("radio",{name:"Separate tables"}).isChecked());
  await dialog.locator(".import-preview .grid").waitFor();
  assert.equal(await dialog.locator(".destinationSchema").first().inputValue(),"default");
  await dialog.getByRole("button",{name:"Import tables"}).click();

  const ready=()=>page.locator("#next:enabled").waitFor();
  const rows=page.locator("#results tbody tr");
  const setting=name=>page.locator("#settings").getByLabel(name);
  await ready();
  assert.equal(await rows.count(),3);
  await shot("home-two-files");
  await page.click("#appendAll");
  await ready();
  assert.equal(await rows.count(),6);

  // Show the next action and all six status rows together.
  await page.setViewportSize({width:1360,height:1140});
  await page.click("#next");
  await ready();
  await page.locator("#outputName input").fill("checked_rides");
  await setting("Check repeats").check();
  await setting("Record key").selectOption("ride_id");
  await setting("Numeric measure").selectOption("miles");
  await page.click("#run");
  await ready();
  const status=page.locator("#statuses");
  await status.getByText("5 accepted",{exact:true}).waitFor();
  await status.getByText("1 repeat",{exact:true}).waitFor();
  await page.click("#next");
  await page.locator("#finish",{hasText:"checked_rides"}).waitFor();
  await page.evaluate(()=>scrollTo(0,0));
  await shot("home-checked");

  await page.setViewportSize({width:1360,height:940});
  await page.click("#next");
  await ready();
  assert.equal(await setting("Calculation").inputValue(),"sum");
  assert.equal(await setting("Measure").inputValue(),"dv_value");
  await page.locator("#outputName input").fill("weekly_total");
  await page.click("#next");
  await page.locator("#finish",{hasText:"weekly_total"}).waitFor();
  await page.locator("#answer",{hasText:"91 miles"}).waitFor();
  await shot("home-total");
}

module.exports={captureImporting,stock};
