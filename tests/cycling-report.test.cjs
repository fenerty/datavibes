const test = require("node:test");
const {openCycling}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

test("the downloadable cycling sample matches a full two-group export and works offline", async t=>{
  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(()=>browser.close());
  const options = {offline:true,serviceWorkers:"block"};
  const pages = path.resolve(__dirname,"../dist/pages");
  const report = path.join(pages,"cycling.html");
  const page = await browser.newPage(options);
  await page.clock.setFixedTime(new Date("2026-03-31T15:00:00Z"));
  await openCycling(page,pathToFileURL(path.join(pages,"app/index.html")).href);
  await page.locator("#dashboards").click();
  await page.locator("#dashboard:not([aria-busy]) .plotPoint").first().waitFor();
  await page.locator("#dashExport").click();
  const dialog = page.locator("#dialog");
  await dialog.getByLabel("Interactive filter").selectOption({label:"Rides by distance"});
  for (const name of ["Under 15 mi","25+ mi"])
    await dialog.getByRole("checkbox",{name,exact:true}).check();
  await dialog.getByRole("button",{name:"Review export"}).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"), dialog.getByRole("button",{name:"Download HTML"}).click()
  ]);
  assert.ok(fs.readFileSync(await download.path()).equals(fs.readFileSync(report)), "Sample differs from the browser export");
  await page.close();

  const reader = await browser.newPage(options);
  const requests = [];
  reader.on("request",r=>requests.push(r.url()));
  const url = pathToFileURL(report).href;
  await reader.goto(url);
  const counters = ()=>reader.locator(".dashNumber").allTextContents();
  assert.deepEqual(await counters(),["91","5","18.2"]);
  await reader.locator("#viewChoice").selectOption("1");
  assert.deepEqual(await counters(),["36","3","12"]);
  await reader.locator("#viewChoice").selectOption("2");
  assert.deepEqual(await counters(),["55","2","27.5"]);
  await reader.locator("#resetView").click();
  assert.deepEqual(await counters(),["91","5","18.2"]);
  assert.deepEqual(requests,[url]);
});
