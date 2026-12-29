const test = require("node:test");
const {startCycling}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {chromium} = require("playwright");

test("the hosted workspace runs offline after the initial request", {timeout:90000},t=>checkSession(t,true));
test("the hosted workspace makes no additional requests online", {timeout:90000},t=>checkSession(t,false));

async function checkSession(t,offline) {
  const dist = path.resolve(__dirname,"../dist");
  const app = path.join(dist,"pages/app/index.html");
  assert.ok(fs.readFileSync(app).equals(fs.readFileSync(path.join(dist,"datavibes.html"))),
    "The hosted workspace must match the offline build byte for byte");

  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(()=>browser.close());
  const context = await browser.newContext({acceptDownloads:true});
  const url = "https://host.test/datavibes/app/";
  const requests = [], errors = [];
  context.on("request",request=>{
    if (/^https?:/.test(request.url())) requests.push([request.method(),request.url()]);
  });
  await context.route(/^https?:/,route=>route.request().url()===url
    ? route.fulfill({path:app,contentType:"text/html; charset=utf-8"})
    : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror",error=>errors.push(error.message));
  page.on("console",message=>{
    if (message.type()==="error" || /A001|A002|weekly\.csv/.test(message.text())) errors.push(message.text());
  });
  const command = name=>page.locator("dialog").getByRole("button",{name,exact:true}).click();
  const storage = ()=>page.evaluate(async()=>[localStorage.length,sessionStorage.length,
    (await indexedDB.databases()).length,(await caches.keys()).length,document.cookie]);

  await page.goto(url);
  await context.setOffline(offline);
  await startCycling(page);
  await page.locator("#results").getByText("91",{exact:true}).waitFor();
  await page.click("#import");
  await page.locator("#content input[type=file]").setInputFiles({
    name:"weekly.csv",mimeType:"text/csv",buffer:Buffer.from("ride,miles\nA001,17\nA002,25\n")
  });
  await command("Import tables");
  await page.locator("#results").getByText("A001",{exact:true}).waitFor();
  await page.fill("#sql","SELECT sum(miles::INTEGER) AS total FROM bronze.weekly");
  await page.click("#run");
  await page.locator("#results").getByText("42",{exact:true}).waitFor();
  assert.equal(await page.locator("#results tbody td").textContent(),"42");
  const [download] = await Promise.all([page.waitForEvent("download"),page.click("#download")]);
  assert.equal(fs.readFileSync(await download.path()).subarray(0,4).toString(),"PAR1");
  assert.deepEqual(await storage(),[0,0,0,0,""]);
  assert.equal(context.serviceWorkers().length,0);

  await page.click("#project");
  await command("Clear workspace");
  await command("Clear workspace");
  assert.equal(await page.locator("#sql").inputValue(),"");
  assert.equal(await page.locator("#tree [data-relation], #results td").count(),0);
  assert.deepEqual(await storage(),[0,0,0,0,""]);
  assert.equal(page.url(),url);
  assert.deepEqual(requests,[["GET",url]]);
  assert.deepEqual(errors,[]);
}
