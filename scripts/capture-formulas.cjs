const assert=require("node:assert/strict");

const orders="order_id,quantity,unit_price\n001,3,12.50\n002,2,9.25\n003,0,4.75\n004,1,\n005,?,8.50\n006,-1,6.00\n";
const file={name:"order_lines.csv",mimeType:"text/csv",buffer:Buffer.from(orders)};

async function captureFormulas({page,open,shot}){
  await page.setViewportSize({width:1360,height:950});
  await open("home");
  await page.click("#import");
  const dialog=page.locator("#dialog"),settings=page.locator("#settings");
  await dialog.locator("input[type=file]").setInputFiles(file);
  await dialog.getByRole("button",{name:"Import tables"}).click();
  const ready=()=>page.locator("#next:enabled:visible").waitFor();
  const pick=(name,value)=>settings.getByRole("combobox",{name,exact:true}).selectOption(value);
  const run=async()=>{await page.click("#run");await ready();};
  const advance=async()=>{await page.click("#next");await ready();};
  const rows=page.locator("#results tbody tr");
  await ready();
  await advance();
  await page.locator("#outputName input").fill("priced_lines");
  await settings.getByRole("button",{name:"+ Add calculated column"}).press("Enter");
  const alias=settings.getByLabel("New column name");
  assert.ok(await alias.evaluate(el=>document.activeElement===el));
  assert.equal(await settings.getByLabel("First column").inputValue(),"");
  assert.equal(await settings.getByLabel("Second column").inputValue(),"");
  assert.ok(await page.isDisabled("#run"));
  await alias.fill("line_total");
  await pick("First column","quantity");
  await pick("Second column","unit_price");
  assert.equal(await settings.getByLabel("Operation").inputValue(),"multiply");
  assert.ok(await page.isDisabled("#next"));
  await run();
  const amounts=async()=>rows.locator("td:last-child").evaluateAll(cells=>
    cells.map(c=>c.textContent==="NULL"?null:Number(c.textContent)));
  const expected=[37.5,18.5,0,null,null,-6];
  assert.deepEqual(await amounts(),expected);
  await shot("formula-lines");
  await settings.locator(".projection summary").click();
  await settings.getByRole("button",{name:"unit_price",exact:true}).click();
  await settings.getByLabel("Output column").fill("price_each");
  await settings.locator(".projection summary").click();
  assert.equal(await settings.getByLabel("Second column").inputValue(),"unit_price");
  assert.match(await settings.locator(".formulaExpression").innerText(),/price_each/);
  assert.ok(await page.isVisible("#previousRun"));
  await run();
  assert.deepEqual(await amounts(),expected);
  assert.match(await page.inputValue("#sql"),/"unit_price" AS "price_each"/);
  await advance();
  await advance();
  await pick("Calculation","sum");
  assert.equal(await settings.getByLabel("Measure").inputValue(),"line_total");
  await page.locator("#outputName input").fill("order_total");
  await run();
  assert.deepEqual((await rows.locator("td").allTextContents()).map(Number),[50,4,2]);
  await shot("formula-total");
}

module.exports={captureFormulas,orders,file};
