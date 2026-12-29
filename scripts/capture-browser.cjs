const assert=require("node:assert/strict");

async function captureBrowser({page,open,shot}){
  await open();
  const sql=page.locator("#sql");
  const original=await sql.inputValue();
  await sql.evaluate(el=>{
    el.focus();
    const start=el.value.indexOf("all_rows");
    el.setSelectionRange(start,start+8);
  });
  await page.selectOption("#catalogKind","view");
  await page.locator('[data-relation="gold.weekly_miles"] .relationName').click();
  const insert=page.getByRole("button",{name:"Insert gold.weekly_miles.by_ride_id",exact:true});
  await insert.focus();
  await shot("sql-browser");
  await insert.press("Enter");
  assert.equal(await sql.inputValue(),original.replace("all_rows",'"by_ride_id"'));
  assert.match(await page.locator("#results tbody").innerText(),/104/);
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),original);
}
module.exports={captureBrowser};
