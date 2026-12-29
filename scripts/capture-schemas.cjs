async function captureSchemas({page,shot,open}) {
  await open();
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  await page.click("#createSchema");
  await dialog.getByLabel("Schema name").fill("training");
  await command("Create");
  await page.locator('[data-schema="training"] summary').waitFor();
  await page.fill("#sql","SELECT ride_id, weekday, dv_value AS miles\nFROM silver.rides\nWHERE dv_status = 'accepted'");
  await page.click("#run");
  await page.locator("#results tbody tr").nth(4).waitFor();
  await page.click("#saveView");
  await dialog.getByRole("combobox",{name:"Schema",exact:true}).selectOption("training");
  await dialog.getByLabel("View name").fill("valid_rides");
  await shot("schema-save");
  await command("Save view");
  await dialog.waitFor({state:"hidden"});
  await page.locator('[data-schema="training"]').getByRole("button",{name:"valid_rides",exact:true}).click();
  await page.getByRole("button",{name:"Edit definition",exact:true}).waitFor();
  await shot("schema-view");

  // Add the upstream view last. The existing view can read it immediately.
  const edit=()=>page.getByRole("button",{name:"Edit definition",exact:true}).click();
  const view=(schema,name)=>page.locator('[data-schema="'+schema+'"]').getByRole("button",{name,exact:true});
  const accepted="SELECT * FROM silver.rides\nWHERE dv_status = 'accepted'";
  await page.click("#newMenu");
  await page.click("#newQuery");
  await page.fill("#sql",accepted);
  await page.click("#saveView");
  await dialog.getByLabel("Schema").selectOption("gold");
  await dialog.getByLabel("View name").fill("accepted");
  await command("Save view");
  await dialog.waitFor({state:"hidden"});
  await view("training","valid_rides").click();
  await edit();
  await page.fill("#sql","SELECT ride_id, weekday, dv_value AS miles\nFROM gold.accepted");
  await page.click("#saveView");
  await command("Replace view");
  await dialog.waitFor({state:"hidden"});
  await page.locator("#results tbody tr").nth(4).waitFor();
  await view("gold","accepted").click();
  await edit();
  await page.fill("#sql",accepted+" AND dv_value > 0");
  await page.click("#saveView");
  await dialog.locator(".viewTarget").filter({hasText:"training.valid_rides"}).waitFor();
  await shot("schema-replace");
  await command("Replace view");
  await dialog.waitFor({state:"hidden"});
  // Reuse the downloadable practice files for a pair of local schemas.
  await open();
  await page.click("#import");
  const {practiceFiles}=require("./capture-folder.cjs");
  const months=["january","february"];
  await dialog.locator("input[type=file]").setInputFiles(months.map((_,i)=>{
    const name="rides-0"+(i+1)+".csv";
    return {name,mimeType:"text/csv",buffer:Buffer.from(practiceFiles[name])};
  }));
  for(const [i,month] of months.entries()){
    const row=dialog.locator(".import-files-row").nth(i);
    await row.getByRole("combobox").selectOption("");
    await dialog.getByLabel("Schema name").fill(month);
    await command("Create");
    await row.getByRole("textbox").fill("rides");
  }
  await dialog.locator(".import-preview tbody td").filter({hasText:"005"}).waitFor();
  await shot("schema-files",dialog);
  await command("Import tables");
  await dialog.waitFor({state:"hidden"});
  await page.locator("#next:enabled").waitFor();
  for(const month of months)await page.locator('[data-schema="'+month+'"]').getByText("rides",{exact:true}).first().waitFor({state:"attached"});
}
module.exports={captureSchemas};
