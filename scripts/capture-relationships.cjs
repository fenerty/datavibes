const assert = require("node:assert/strict");
const {openCatalogRelation} = require("./capture-catalog.cjs");

async function captureRelationships({page,open,shot}) {
  await open();
  const dialog=page.locator("#dialog"), panel=page.locator("#inspect");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const field=name=>dialog.getByRole("combobox",{name,exact:true});
  const relationships=panel.getByRole("button",{name:"View relationships",exact:true});
  const view=async(name,sql)=>{
    await page.click("#newMenu");
    await page.click("#newQuery");
    await page.fill("#sql",sql);
    await page.click("#saveView");
    await field("Schema").selectOption("silver");
    await dialog.getByLabel("View name").fill(name);
    await command("Save view");
    await dialog.waitFor({state:"hidden"});
  };
  // Both stores and both order numbers exist. Only the pair reveals the orphan.
  await view("orders",`SELECT * FROM (VALUES
  ('North', 101, 15), ('North', 102, 20), ('South', 101, 40)
) AS o(store_id, order_id, total)`);
  await view("returns",`SELECT * FROM (VALUES
  ('North', 101, 5), ('South', 101, 10), ('South', 102, 4)
) AS r(store_id, order_id, refund)`);
  await openCatalogRelation(page,"silver.orders");
  await relationships.click();
  await command("Add primary key");
  await field("Column 1").selectOption("store_id");
  await command("Add column");
  await field("Column 2").selectOption("order_id");
  await command("Save key");
  await command("Done");
  assert.ok(await relationships.evaluate(el=>document.activeElement===el));
  const badges=panel.getByLabel("Primary key",{exact:true});
  assert.deepEqual(await badges.allTextContents(),["PK","PK"]);
  // A key badge must not inherit the SQL Run button's play icon.
  assert.ok(await badges.evaluateAll(els=>els.every(el=>!getComputedStyle(el,"::before").content.includes("▶"))));

  await openCatalogRelation(page,"silver.returns");
  await relationships.click();
  await command("Add foreign key");
  assert.equal(await field("Referenced table").inputValue(),"");
  assert.equal(await field("Column 1").count(),0);
  await field("Referenced table").selectOption({label:"silver.orders"});
  assert.equal(await field("Column 1").locator("option[value=order_id]").count(),0);
  await field("Column 1").selectOption("store_id");
  await field("Column 2").selectOption("order_id");
  await shot("catalog-key");
  await command("Save key");
  await command("Check keys");
  await dialog.getByText(/1 orphan row/).waitFor();
  const result=await dialog.innerText();
  assert.match(result,/Passed\s*silver\.orders · 3 rows/);
  assert.match(result,/Failed\s*silver\.returns · 3 rows · 1 orphan row/);
  await shot("catalog-relationships");
  await command("silver.orders");
  await page.locator('[data-relation="silver.orders"] [aria-current="true"]').waitFor();
}

module.exports={captureRelationships};
