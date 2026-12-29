const assert=require("node:assert/strict");
const {openCatalogRelation}=require("./capture-catalog.cjs");

const source=`SELECT * FROM (VALUES
  ('01', 'West', 25),
  ('02', 'East', 18),
  ('03', 'West', 40)
) AS orders(order_id, region, amount)`;

async function captureDetail({page,open,shot}){
  await page.setViewportSize({width:1360,height:920});
  await open();
  const dialog=page.locator("#dialog"),editor=page.locator("#sql");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const ready=()=>page.locator("#next:enabled:visible").waitFor();
  const fields=page.locator("#settings");
  await page.click("#project");
  await command("Clear workspace");
  await command("Clear workspace");
  await editor.fill(source);
  await page.click("#saveView");
  await dialog.getByLabel("View name").fill("orders");
  await command("Save view");
  await dialog.waitFor({state:"hidden"});
  await openCatalogRelation(page,"default.orders");
  await page.getByRole("button",{name:"View actions",exact:true}).click();
  await page.getByRole("button",{name:"Start pipeline",exact:true}).click();
  await ready();
  assert.equal(await fields.getByLabel("Table or view").inputValue(),"default.orders");
  await page.click("#next");
  await ready();
  await page.locator("#outputName input").fill("west_orders");
  await fields.getByLabel("Filter rows").check();
  await fields.getByLabel("Filter column").selectOption("region");
  await fields.getByLabel("Filter value").fill("West");
  await page.click("#run");
  await ready();
  const rows=page.locator("#results tbody tr");
  assert.deepEqual(await rows.locator("td:first-child").allTextContents(),["01","03"]);
  assert.doesNotMatch(await editor.inputValue(),/dv_(value|status)/);
  await shot("detail-filter");
  await page.click("#next");
  await page.locator("#finish:visible").waitFor();
  assert.equal(await page.locator("#next").innerText(),"Summarize");
  await page.click("#flowMap");
  await page.locator("#flowGraph [aria-current]").waitFor();
  await shot("detail-output");
}

module.exports={captureDetail,source};
