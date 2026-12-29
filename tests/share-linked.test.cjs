const test = require("node:test");
const {startCycling}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {randomUUID} = require("node:crypto");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

test("linked snapshots keep active restrictions and only approved views, including on a phone",
  {timeout:120000}, async t => {
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const file = path.join(os.tmpdir(), "datavibes-linked-" + randomUUID() + ".html");
  t.after(() => { if (fs.existsSync(file)) fs.unlinkSync(file); });
  const page = await browser.newPage({serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const board = page.locator("#dashboard");
  const dialog = page.locator("#dialog");
  const command = name => dialog.getByRole("button", {name,exact:true}).click();
  // Also cover the hosted entry point. Only its initial request can succeed.
  const url="https://host.test/datavibes/app/";
  const requests=[];
  await page.route(/^https?:/,route=>{
    requests.push(route.request().url());
    return requests.length===1 && requests[0]===url
      ? route.fulfill({path:path.resolve(__dirname,"../dist/pages/app/index.html"),contentType:"text/html"})
      : route.abort();
  });
  await page.goto(url);
  await page.context().setOffline(true);
  await startCycling(page);
  await page.locator("#dashboards").click();
  await board.locator(".plotPoint").first().waitFor();

  // A counter from a different source stays fixed when the view changes.
  await page.locator("#dashEdit").click();
  await board.getByRole("button",{name:/Add visualization$/}).click();
  await dialog.getByLabel("Dataset").selectOption("gold.weekly_miles");
  await dialog.getByLabel("Visualization").selectOption("counter");
  await command("Add visualization");
  for (const [name,value] of [["Calculation","sum"],["Field","by_ride_id"]]) {
    await page.locator("#dashboard:not([aria-busy])").waitFor();
    await page.locator("#dashInspector").getByLabel(name).selectOption(value);
  }
  await page.locator("#dashboard:not([aria-busy])").waitFor();
  await page.locator("#dashInspector").getByLabel("Widget title").fill("Whole week");
  await page.locator("#dashEdit").click();
  await board.locator("#dashFilters select").nth(1).selectOption({label:"Under 15 mi"});
  await board.locator(".dashNumber").filter({hasText:/^36$/}).waitFor();
  await page.locator("#dashExport").click();
  await dialog.locator(".shareChoice input[type=checkbox]").nth(2).uncheck();
  await dialog.locator("#shareDriver").selectOption({label:"Miles by riding day"});
  await command("Review export");
  await dialog.locator("#error:visible").waitFor();
  assert.equal(await dialog.getByText("Download HTML").count(),0);
  const choices = dialog.locator(".shareGroup input");
  assert.equal(await choices.count(),3);
  await choices.first().check();
  await choices.last().check();
  assert.equal(await dialog.locator("#error").isVisible(),false);
  // Interrupt before even the first worker response. No partial snapshot
  // should be downloadable, and the same selections must work on retry.
  await dialog.evaluate(el=>{
    el.querySelector("#actions .accent").click();
    el.querySelector(".shareProgress button").click();
  });
  await dialog.locator("#error:visible").waitFor();
  assert.match(await dialog.locator("#error").innerText(),/Stopped/);
  assert.equal(await dialog.getByText("Download HTML").count(),0);
  await command("Review export");
  await command("Back");
  assert.equal(await dialog.locator(".shareGroup input:checked").count(),2);
  assert.equal(await dialog.locator(".shareChoice input:checked").count(),5);
  await command("Review export");
  await dialog.getByText("Download HTML").waitFor();
  assert.equal(await dialog.locator(".shareList").count(),3);
  assert.equal(await dialog.locator(".shareList details[open]").count(),6);
  const [download] = await Promise.all([page.waitForEvent("download"),command("Download HTML")]);
  await download.saveAs(file);
  const html = fs.readFileSync(file,"utf8");
  assert.doesNotMatch(html,/ride_day|weekly_miles|gold\.ride_log|Miles per ride|1 Mon|2 Tue|25\+ mi/);
  await page.close();
  assert.deepEqual(requests,[url]);

  const viewer = await browser.newPage({offline:true,serviceWorkers:"block",
    viewport:{width:390,height:820},colorScheme:"dark"});
  viewer.setDefaultTimeout(15000);
  viewer.on("pageerror", error => errors.push(error.message));
  viewer.on("console", m => {if (m.type()==="error") errors.push(m.text());});
  await viewer.goto(pathToFileURL(file).href);
  const data = JSON.parse(await viewer.locator("#snapshot").textContent());
  assert.equal(data.filtered,true);
  assert.equal(data.driver,2);
  assert.deepEqual(data.choices,[0,2]);
  const [overview,...linked] = data.views;
  assert.deepEqual(overview[2].rows,[["4 Thu",13],["6 Sat",10],["7 Sun",13]]);
  assert.deepEqual(overview[3].rows,[["Under 15 mi",3]]);
  assert.equal(overview[4].title,"Whole week");
  for (const view of linked) {
    assert.deepEqual(view[2],overview[2]);
    assert.deepEqual(view[3].rows,[["Under 15 mi",1]]);
    assert.deepEqual(view[4],overview[4]);
  }
  const counters = async (miles,count) => assert.deepEqual(
    await viewer.locator(".dashNumber").allTextContents(),[miles,count,"91"]);
  const driver = viewer.getByRole("group",{name:"Miles by riding day"});
  const points = driver.locator(".plotPoint");
  const picker = viewer.locator("#viewChoice");
  await points.first().waitFor();
  await counters("36","3");
  await points.first().press("Enter");
  await counters("13","1");
  assert.equal(await picker.inputValue(),"1");
  await viewer.keyboard.press("ArrowRight");
  assert.equal(await points.nth(1).getAttribute("aria-disabled"),"true");
  await viewer.keyboard.press("Enter");
  assert.equal(await points.first().getAttribute("aria-pressed"),"true");
  assert.equal(await picker.inputValue(),"1");
  await points.last().click();
  assert.equal(await picker.inputValue(),"2");
  await viewer.locator("#resetView").click();
  await counters("36","3");
  await picker.selectOption("2");
  await counters("13","1");
  await viewer.getByRole("button",{name:"Values for Miles by riding day"}).click();
  assert.equal(await viewer.locator(".shareValues tbody tr").count(),3);
  await viewer.getByRole("button",{name:"Light mode"}).click();
  assert.equal(await viewer.evaluate(()=>document.documentElement.dataset.theme),"light");
  assert.equal(await viewer.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);
});
