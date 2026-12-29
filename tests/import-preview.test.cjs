const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");

async function workspace(t) {
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  const errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push(r.url());});
  page.on("pageerror",e=>errors.push(e.message));
  page.on("console",m=>{if (m.type()==="error" || m.text().includes("PRIVATE_ROW")) errors.push(m.text());});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#results td").first().waitFor();
  const dialog=page.locator("#dialog");
  const files=dialog.getByLabel("Choose CSV or Parquet files");
  const button=name=>dialog.getByRole("button",{name,exact:true});
  const cells=dialog.locator(".import-preview tbody td");
  return {page,dialog,files,button,cells};
}

const csv=(name,text)=>({name,mimeType:"text/csv",buffer:Buffer.from(text)});

test("local preview follows the selected file, preserves editable aliases and imports only on confirmation",
  {timeout:90000},async t=>{
  const {page,dialog,files,button,cells}=await workspace(t);
  await page.click("#import");
  assert.ok(await files.evaluate(input=>input===document.activeElement));
  const html="<img src=x onerror=alert(1)>";
  const first=csv("first.csv","id,memo\n001,"+html+"\n002,PRIVATE_ROW\n");
  const second=csv("second.csv","label,value\n"+Array.from({length:23},(_,i)=>"item,"+i).join("\n"));
  await files.setInputFiles([first,second]);
  await cells.first().waitFor();
  assert.deepEqual(await cells.allTextContents(),["001",html,"002","PRIVATE_ROW"]);
  assert.equal(await dialog.locator("img").count(),0);
  await dialog.getByLabel(/first\.csv →/).fill("orders");
  await button("Schema").click();
  assert.deepEqual(await cells.allTextContents(),["id","VARCHAR","memo","VARCHAR"]);
  await button("second.csv").press("Enter");
  await cells.first().waitFor();
  assert.deepEqual(await cells.allTextContents(),["label","VARCHAR","value","VARCHAR"]);
  await button("Sample data").click();
  await cells.first().waitFor();
  assert.equal(await cells.count(),20);
  assert.equal(await cells.last().textContent(),"9");
  assert.match(await dialog.innerText(),/First 10 rows · 2 columns/);
  assert.equal(await dialog.getByLabel(/first\.csv →/).inputValue(),"orders");
  await dialog.getByLabel(/second\.csv →/).fill("orders");
  await button("Import tables").click();
  await dialog.locator("#error",{hasText:"already in use"}).waitFor();
  assert.equal(await dialog.getByLabel(/second\.csv →/).getAttribute("aria-invalid"),"true");
  assert.match(await page.locator("#results").innerText(),/91/);
  await dialog.getByLabel(/second\.csv →/).fill("items");
  assert.equal(await dialog.locator("[aria-invalid]").count(),0);
  await button("Import tables").click();
  await dialog.waitFor({state:"hidden"});
  await page.locator("#next:enabled").waitFor();
  assert.match(await page.inputValue("#sql"),/orders/);
  assert.doesNotMatch(await page.inputValue("#sql"),/items/);
  assert.deepEqual(await page.locator("#results tbody td").allTextContents(),["001",html,"002","PRIVATE_ROW"]);
});

test("Parquet retains types, failed files and cancelled previews leave the current workspace alone",
  {timeout:90000},async t=>{
  const {page,dialog,files,button,cells}=await workspace(t);
  const [download]=await Promise.all([page.waitForEvent("download"),page.click("#download")]);
  const parquet={name:"rides.parquet",mimeType:"application/octet-stream",buffer:fs.readFileSync(await download.path())};
  await page.click("#theme");
  await page.setViewportSize({width:320,height:680});
  await page.click("#import");
  await files.setInputFiles(parquet);
  await button("Schema").click();
  await cells.first().waitFor();
  assert.deepEqual(await cells.allTextContents(),["counting_rule","VARCHAR","miles","INTEGER"]);
  await button("Sample data").click();
  await cells.filter({hasText:"91"}).first().waitFor();
  await files.setInputFiles(csv("empty.csv",""));
  await dialog.locator(".import-preview .warning").waitFor();
  assert.equal(await cells.count(),0);
  await button("Import tables").click();
  await dialog.locator("#error",{hasText:"empty"}).waitFor();
  const wide=csv("x".repeat(158)+".csv",Array.from({length:151},(_,i)=>"column_"+i).join(",")+"\n"+"a,".repeat(150)+"b\n");
  await files.setInputFiles([wide,parquet]);
  await cells.first().waitFor();
  assert.equal(await cells.count(),10);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await button("Schema").click();
  assert.equal(await cells.count(),302);
  await button("rides.parquet").click();
  await page.keyboard.press("Escape");
  assert.equal(await dialog.isVisible(),false);
  assert.match(await page.locator("#results").innerText(),/91/);
  await page.click("#import");
  assert.equal(await dialog.locator(".import-files-row").count(),0);
  await dialog.locator(".import-drop").evaluate(zone=>{
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(new File(["id,memo\n002,PRIVATE_ROW\n"],"dropped.csv",{type:"text/csv"}));
    zone.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer}));
  });
  await cells.first().waitFor();
  assert.deepEqual(await cells.allTextContents(),["002","PRIVATE_ROW"]);
  assert.equal(await dialog.getByLabel(/dropped\.csv →/).inputValue(),"dropped");
  await button("Cancel").click();
  assert.equal(await dialog.isVisible(),false);
  assert.deepEqual(await page.evaluate(async()=>[localStorage.length,sessionStorage.length,(await indexedDB.databases()).length]),[0,0,0]);
});
