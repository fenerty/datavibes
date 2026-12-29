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
}
module.exports={captureSchemas};
