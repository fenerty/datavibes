const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const {run} = require("../cli/datavibes.cjs");

test("offline Catalog follows CLI impact to an exact check and widget, then back to the traced column",
  {timeout:120000}, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dv-impact-"));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const dir = path.join(root,"rides");
  const file = name => path.join(dir,name);
  await run(["init",dir,"--example","rides"]);
  const manifest = JSON.parse(fs.readFileSync(file("datavibes.json"),"utf8"));
  const table = "gold.ride_log";
  // Exercise an inactive dashboard and an unsupported scalar subquery.
  manifest.dashboards.push({name:"Training",source:table,filters:[{column:"miles",mode:"multi",targets:[1]}],widgets:[
    {kind:"counter",title:"Ride count",op:"count"},
    {kind:"bar",title:"Daily distance",op:"sum",measure:"miles",group:"ride_day"}
  ]});
  manifest.views.push({name:"gold.other",file:"gold/other.sql"});
  fs.writeFileSync(file("gold/other.sql"),"SELECT (SELECT max(miles) FROM bronze.rides) AS longest");
  fs.writeFileSync(file("datavibes.json"),JSON.stringify(manifest));
  const {lineage} = await run(["lineage",dir,"--table",table,"--column","miles"]);
  const built = await run(["build",dir]);
  assert.ok(built.output,built.error);

  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(18000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
  const dialog = page.locator("#dialog");
  const command = name => dialog.getByRole("button",{name,exact:true}).click();
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input").setInputFiles(built.output);
  await command("Review project");
  await dialog.locator('input[accept=".csv"]').setInputFiles(file("data/rides.csv"));
  await command("Open and run");
  await page.locator("#dashboard:not([aria-busy]) .plotPoint").first().waitFor();
  await page.keyboard.press("Control+k");
  await dialog.getByRole("searchbox").fill("gold.ride_log.miles");
  await dialog.locator("#matches button",{hasText:table}).click();
  await page.locator(".catalogSelected .catalogField",{hasText:"miles"}).click();

  const trace = page.locator("#catalogTrace");
  const back = page.locator("#catalogReturn");
  const target = page.locator(".catalogTarget");
  async function expectField(name,field) {
    assert.equal(await trace.inputValue(),field);
    assert.equal(await target.locator("span").textContent(),name);
  }
  await expectField(table,"miles");
  const links = title => page.locator(".catalogImpact section")
    .filter({has:page.getByRole("heading",{name:title})}).locator(".impactLink");
  const checks = links("Quality checks"), charts = links("Dashboard items");
  const summary = page.locator(".impactCounts");
  assert.equal(await summary.evaluate(el=>el.nextElementSibling.classList.contains("catalogFlow")),true);
  assert.match(await summary.innerText(),/0 views/);
  await summary.getByRole("button",{name:lineage.charts.length+" dashboard items"}).press("Enter");
  assert.equal(await charts.first().evaluate(el=>document.activeElement===el),true);
  await summary.getByRole("button",{name:lineage.checks.length+" quality checks"}).press("Enter");
  assert.equal(await checks.first().evaluate(el=>document.activeElement===el),true);
  assert.equal(await checks.count(),lineage.checks.length);
  assert.equal(await charts.count(),lineage.charts.length);
  for (const widget of lineage.charts)
    assert.equal(await charts.filter({hasText:widget.name+" / "+widget.title}).count(),1);
  const labels = {not_null:"Not null", range:"In range"};
  for (const check of lineage.checks) {
    const link = checks.filter({hasText:labels[check.type]+" · "+check.table+"."+check.column});
    assert.equal(await link.locator(".catalogStatus").textContent(),"Passed");
  }

  await checks.filter({hasText:"In range"}).press("Enter");
  const rule = page.locator(".catalogQuality tr.catalogSelected");
  assert.deepEqual((await rule.locator("td").allTextContents()).slice(0,4),["miles","At least 0","0","Passed"]);
  assert.equal(await rule.locator("button:focus").count(),1);
  await back.click();
  await expectField(table,"miles");

  // The Training filter opens a picker button, not a legacy dropdown.
  await charts.filter({hasText:"Training / miles"}).press("Enter");
  await page.locator("#dashFilters .dvPickerButton:focus").waitFor();
  await back.click();
  await expectField(table,"miles");

  const daily = lineage.charts.find(w=>w.title==="Daily distance");
  await charts.filter({hasText:daily.title}).press("Enter");
  const focused = page.locator("#dashGrid article:focus");
  await focused.waitFor();
  assert.equal(await focused.locator("h3").textContent(),daily.title);
  assert.equal(await page.locator("#dashGrid article").nth(daily.index).evaluate(el=>el===document.activeElement),true);
  await back.click();
  await expectField(table,"miles");

  const [silver,bronze] = lineage.upstream;
  await page.locator(".catalogFlow button",{hasText:silver.table}).click();
  await expectField(silver.table,silver.column);
  await page.locator(".catalogFlow button",{hasText:bronze.table}).click();
  await expectField(bronze.table,bronze.column);
  assert.match(await summary.innerText(),/views \(1 possible\)/);
  assert.match(await page.locator("#catalogContent").innerText(),/File boundary.*Python.*dbt/);
  await page.locator(".impactRelated summary").click();
  await page.locator(".impactRelated button",{hasText:"gold.other"}).click();
  await trace.selectOption("longest");
  await expectField("gold.other","longest");
  assert.match(await page.locator("#catalogContent").innerText(),/Partial lineage/);
  assert.deepEqual(errors,[]);
});
