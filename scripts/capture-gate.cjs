const assert=require("node:assert/strict");

const first="order_id,region,amount\n101,North,15\n102,East,10\n103,West,60\n";
const samples={
  "orders.csv":first,
  "orders-duplicate.csv":first+"102,South,25\n",
  "orders-corrected.csv":first+"104,South,25\n"
};

async function captureGate({page,open,shot}) {
  await open("home");
  const dialog=page.locator("#dialog"), catalog=page.locator("#inspect");
  const click=(scope,name)=>scope.getByRole("button",{name,exact:true}).click();
  const command=name=>click(dialog,name);
  const choose=name=>dialog.locator('input[type=file]').first().setInputFiles({
    name,mimeType:"text/csv",buffer:Buffer.from(samples[name])
  });
  const metric=page.locator("#dashboard:not([aria-busy]) .dashNumber").first();
  const status=page.locator("#refreshStatus");
  const replace=async name=>{
    await choose(name);
    await command("Review files");
    await command("Apply refresh");
  };

  await page.click("#newMenu");
  await page.click("#newData");
  await choose("orders.csv");
  await dialog.locator(".import-preview .grid").waitFor();
  await command("Import tables");
  await page.locator("#next:enabled").waitFor();
  await page.click('[data-panel="columns"]');
  await catalog.getByRole("tab",{name:"Quality",exact:true}).click();
  await click(catalog,"Add expectation");
  await dialog.getByLabel("Column",{exact:true}).selectOption("order_id");
  await dialog.getByLabel("Expectation",{exact:true}).selectOption("unique");
  await dialog.getByLabel("Block data refresh").check();
  await shot("quality-gate");
  await command("Add expectation");
  await click(catalog,"Run checks");
  await catalog.locator(".catalogStatus.pass").waitFor();
  await click(catalog,"Create dashboard");
  await dialog.getByLabel("Dashboard name").fill("Orders");
  await command("Create dashboard");
  await metric.filter({hasText:/^3$/}).waitFor();
  await page.click("#refresh");
  await replace("orders-duplicate.csv");
  await dialog.getByText("Refresh blocked",{exact:true}).waitFor();
  assert.match(await dialog.innerText(),/2 of 4 rows failed/);
  await shot("refresh-blocked");
  await click(page.locator("#actions"),"Close");
  await status.waitFor();
  assert.equal(await metric.innerText(),"3");
  await shot("refresh-kept");
  await click(status,"Retry");
  await replace("orders-corrected.csv");
  await metric.filter({hasText:/^4$/}).waitFor();
  assert.ok(await status.isHidden());
}

module.exports={captureGate,samples};
