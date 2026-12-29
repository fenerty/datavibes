const test = require("node:test");
const {openCycling}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const csv = (name, lines) => ({
  name, mimeType:"text/csv", buffer:Buffer.from(lines.join("\n") + "\n")
});
const files = [
  csv("orders.csv", [
    "id,amount",
    ...Array.from({length:202}, (_, i) => String(i + 1).padStart(4, "0") + "," + (i + 1)),
    "0203,900", "0203,901", "0202,202", "0204,bad", ",42"
  ]),
  csv("regions.csv", ["id,region", "0002,North", "0203,South"])
];

test("guided joins, late issues, filters, and recovery of an edited step", {timeout:90000}, async t => {
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const context = await browser.newContext({offline:true, serviceWorkers:"block"});
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const url = pathToFileURL(path.resolve(__dirname, "../dist/datavibes.html")).href;
  const unexpected = [];
  context.on("request", r => {
    if (r.url() !== url && !r.url().startsWith("blob:")) unexpected.push(r.url());
  });
  page.on("pageerror", e => unexpected.push(e.message));
  page.on("console", m => { if (m.type() === "error") unexpected.push(m.text()); });

  const step = page.locator("#settings");
  const control = name => step.getByLabel(name);
  const choose = (name, value) => control(name).selectOption(value);
  const rows = page.locator("#results tbody tr");
  const data = () => rows.evaluateAll(items => items.map(r => Array.from(r.cells, c => c.textContent)));
  const next = page.locator("#next");
  const sql = page.locator("#sql");
  const ready = async () => {
    await page.locator("#next:visible:enabled, #notice:visible, #error:visible").first().waitFor();
    assert.deepEqual(await page.locator("#notice:visible, #error:visible").allTextContents(), []);
    assert.ok(await next.isEnabled());
  };
  const run = async () => {
    await page.locator("#run").click();
    await ready();
  };
  await openCycling(page,url);
  await rows.first().waitFor();
  await page.locator("#import").click();
  await page.locator("#content input[type=file]").setInputFiles(files);
  await page.getByRole("button", {name:"Import tables", exact:true}).click();
  await page.locator("#dialog").waitFor({state:"hidden"});
  await ready();

  // One lookup row matches two different orders. Each matching pair survives.
  await choose("Combine tables", "inner");
  await choose("Left column", "id");
  await choose("Right column", "id");
  await run();
  assert.match(await sql.inputValue(), /INNER JOIN/);
  assert.deepEqual((await data()).sort(), [
    ["0002", "2", "0002", "North"], ["0203", "900", "0203", "South"], ["0203", "901", "0203", "South"]
  ]);
  await choose("Combine tables", "single");
  await run();
  assert.equal(await rows.count(), 200);
  await next.click();
  await control("Check repeats").waitFor();
  await ready();
  await control("Check repeats").check();
  await choose("Record key", "id");
  await choose("Numeric measure", "amount");
  await run();

  // Both conflicting rows lie beyond the first 200. The issue selector must
  // query the complete result and leave the transformation itself untouched.
  const issues = page.locator("#statuses");
  const conflicts = issues.getByRole("button", {name:/2 conflict/i});
  const before = await sql.inputValue();
  assert.equal(await rows.count(), 200);
  assert.match(await page.locator("#metrics").textContent(), /200 of 207 rows/);
  assert.ok((await data()).every(row => row[0] === "accepted"));
  await conflicts.click();
  await rows.first().getByText("conflict", {exact:true}).waitFor();
  const disputed = (await data()).map(([status, , id, amount]) => [status, id, amount]);
  assert.deepEqual(disputed, [["conflict", "0203", "900"], ["conflict", "0203", "901"]]);
  assert.equal(await sql.inputValue(), before);
  assert.ok(await page.locator("#download").isHidden());
  assert.match(await issues.innerText(), /All rows.+207/i);
  await issues.getByRole("button", {name:/All rows/i}).click();
  await rows.nth(199).waitFor();
  assert.ok(await page.locator("#download").isVisible());

  await control("Filter rows").check();
  await choose("Filter column", "amount");
  await choose("Comparison", "gt");
  await control("Filter value").fill("899");
  await run();
  assert.deepEqual((await data()).map(row => row[3]), ["900", "901"]);

  // A failed custom step cannot advance using the previously valid result.
  const custom = "SELECT absent_column FROM bronze.orders -- keep my draft";
  await sql.fill(custom);
  assert.ok(await next.isDisabled());
  assert.ok(await control("Filter rows").isDisabled());
  await page.locator("#run").click();
  await page.locator("#notice:visible").waitFor();
  assert.ok(await next.isDisabled());
  assert.deepEqual((await data()).map(row=>row[3]),["900","901"]);
  assert.match(await page.locator("#previousRun").innerText(),/Run failed/);
  assert.ok(await page.locator("#download").isHidden());
  await page.locator("#useControls").click();
  await ready();
  assert.ok(await control("Filter rows").isEnabled());
  assert.deepEqual((await data()).map(row => row[3]), ["900", "901"]);
  assert.doesNotMatch(await sql.inputValue(), /absent_column/);
  await page.locator('[data-panel="editor"]').click();
  await page.locator("#examples").selectOption({label:"Custom Prepare"});
  assert.equal(await sql.inputValue(), custom);
  assert.deepEqual(unexpected, []);
});

test("editable steps keep user SQL, safe defaults, and saved definitions on narrow screens", {timeout:90000}, async t=>{
  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(()=>browser.close());
  const page = await browser.newPage({offline:true,serviceWorkers:"block",viewport:{width:390,height:760}});
  page.setDefaultTimeout(12000);
  const click = selector=>page.locator(selector).click();
  const sql = page.locator("#sql");
  const ready = async () => {
    await page.locator("#next:visible:enabled, #notice:visible").first().waitFor();
    assert.deepEqual(await page.locator("#notice:visible").allTextContents(),[]);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  };
  const edit = async text=>{
    await sql.fill(text);
    assert.ok(await page.locator("#next").isDisabled());
    await sql.press("Control+Enter");
    await ready();
  };
  await openCycling(page);
  await click("#buildExample");
  await ready();
  assert.ok(await page.locator("#runOptions").isHidden());
  await page.locator("#run").press("ArrowDown");
  assert.ok(await page.locator("#runChoices").isHidden());
  // The preconfigured cycling example leaves room for SQL and results.
  assert.equal(await page.locator("#toggleSettings").getAttribute("aria-expanded"),"false");
  assert.ok(await page.locator("#settings").isHidden());
  await edit("SELECT ride_id, miles FROM bronze.rides_a; -- a note");
  await click("#next");
  await ready();
  assert.match(await sql.inputValue(),/FROM bronze.rides_a/);
  assert.ok(await sql.isEditable());
  await click("#toggleSettings");
  await click(".projection summary");
  await page.locator(".columnList").getByRole("button",{name:"miles"}).click();
  await page.getByLabel("Output column").fill("distance");
  await page.getByLabel("Convert to").selectOption("number");
  await click("#run");
  await ready();
  assert.deepEqual(await page.locator("#results th").allTextContents(),["ride_id","distance"]);
  assert.deepEqual(await page.locator("#results tbody tr").first().locator("td").allTextContents(),["001","30.000000"]);

  // User-provided fields resembling a check are ordinary data. Even an
  // exact marker set must not silently exclude the three nonstandard rows.
  const custom = "SELECT 'own' AS dv_source, ride_id AS dv_row, miles AS dv_value, 'own' AS dv_status FROM bronze.rides_a";
  await edit(custom);
  assert.ok(await page.locator("#statuses").isHidden());
  await click("#next");
  await ready();
  assert.doesNotMatch(await sql.inputValue(),/WHERE/);
  assert.equal(await page.locator("#results td").innerText(),"3");
  await edit("SELECT count(*) AS selected FROM silver.prepared WHERE dv_value='13'");
  assert.equal(await page.locator("#results td").innerText(),"1");
  await click("#next");
  await page.locator("#finish:visible").waitFor();
  await click("#steps .silver");
  assert.equal(await sql.inputValue(),custom);
  await edit(custom+" WHERE ride_id='001'");
  await click("#toggleSettings");
  assert.equal(await page.getByLabel("Silver view name").inputValue(),"prepared_2");
  await click("#next");
  await ready();
  assert.equal(await page.locator("#results td").innerText(),"1");
  await click("#project");
  await page.locator("#dialog").getByRole("button",{name:"Save project",exact:true}).click();
  await click("#content .projectReview summary");
  const spec = JSON.parse(await page.locator("#content pre").innerText());
  assert.equal(spec.views.find(t=>t.name==="prepared").sql,custom);
  assert.match(spec.views.find(t=>t.name==="prepared_2").sql,/001/);
  assert.match(spec.views.find(t=>t.name==="summary").sql,/AS selected/);
});
