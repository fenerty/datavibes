const assert=require("node:assert/strict");

// Build a second rides view with a different grain, then replay the first query.
async function captureScope({page,open,shot}){
  await open();
  const dialog=page.locator("#dialog"),sql=page.locator("#sql"),scope=page.locator("#querySchema");
  const click=(where,name)=>where.getByRole("button",{name,exact:true}).click();
  const command=name=>click(dialog,name);
  const done=()=>dialog.waitFor({state:"hidden"});
  const short="SELECT count(*) AS total FROM rides";
  const check=async expected=>{
    await page.locator("#run:enabled").click();
    await page.locator("#previousRun").waitFor({state:"hidden"});
    await page.locator("#results tbody td").filter({hasText:new RegExp("^"+expected+"$")}).waitFor();
    assert.deepEqual(await page.locator("#results tbody td").allTextContents(),[String(expected)]);
  };
  await page.click("#newMenu");
  await page.click("#newQuery");
  assert.equal(await scope.inputValue(),"");
  await scope.selectOption("silver");
  await sql.fill("SELECT * FROM rides WHERE dv_status='accepted'");
  await page.click("#saveView");
  await dialog.getByRole("combobox",{name:"Schema",exact:true}).selectOption("gold");
  await dialog.getByLabel("View name").fill("rides");
  await command("Save view");
  await done();
  await page.locator("#run:enabled").waitFor();
  await page.click("#newMenu");
  await page.click("#newQuery");
  await scope.selectOption("silver");
  await sql.fill(short);
  await check(6);
  await shot("query-schema");
  await page.click("#saveQuery");
  await dialog.getByLabel("Name",{exact:true}).fill("Ride count");
  await command("Save");
  await done();
  await scope.selectOption("gold");
  await page.locator("#previousRun:visible").waitFor();
  assert.equal(await page.locator("#results tbody td").innerText(),"6");
  assert.ok(await page.locator("#download").isHidden());
  await check(5);
  await sql.evaluate(el=>{el.focus();el.setSelectionRange(el.value.length-5,el.value.length);});
  await page.click("#historyNav");
  const rows=page.locator("#historyList tbody tr");
  const old=rows.filter({hasText:"Schema silver"}).filter({hasText:short});
  await old.locator(".history-link").click();
  const detail=page.locator("#historyDetail");
  assert.equal(await detail.locator(".history-sql").innerText(),short);
  await shot("schema-history");
  await click(detail,"Open in editor");
  assert.equal(await scope.inputValue(),"silver");
  assert.equal(await sql.evaluate(el=>el.selectionStart===el.selectionEnd),true);
  await check(6);

}
module.exports={captureScope};
