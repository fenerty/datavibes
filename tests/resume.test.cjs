const test = require("node:test");
const {openHome,openCycling}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const {openCatalogRelation}=require("../scripts/capture-catalog.cjs");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const url = pathToFileURL(path.resolve(__dirname, "../dist/datavibes.html")).href;
const csv = (name, rows) => ({
  name, mimeType:"text/csv", buffer:Buffer.from("id,amount,detail\n" + rows.join("\n") + "\n")
});
const january = [
  csv("ledger.csv", ["001,12.25,PRIVATE_JAN", "002,2.00,PRIVATE_JAN"]),
  csv("extra.csv", ["003,14.50,PRIVATE_JAN"])
];
const february = [
  csv("feb-primary.csv", ["011,5,PRIVATE_FEB", "012,32.25,PRIVATE_FEB", "013,24.50,PRIVATE_FEB"]),
  {name:"feb-secondary.csv", mimeType:"text/csv", buffer:Buffer.from("detail,id,amount\nPRIVATE_FEB,014,100.25\n")}
];
const march = [
  csv("march-a.csv", ["021,10,PRIVATE_MAR", "022,3.30,PRIVATE_MAR"]),
  csv("march-b.csv", ["023,12.25,PRIVATE_MAR"])
];

// Each open uses a fresh browser context. The downloaded document and newly
// chosen files are the only state carried from one month to the next.
async function fresh(browser, unexpected, visit) {
  const context = await browser.newContext({offline:true, serviceWorkers:"block", acceptDownloads:true});
  context.on("request", r => {
    if (r.url() !== url && !/^(blob:|edge:\/\/(downloads-hub|fileicon|resources)\/)/.test(r.url()))
      unexpected.push(r.url());
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => unexpected.push(error.message));
  page.on("console", msg => {
    if (msg.type() === "error" || msg.text().includes("PRIVATE_")) unexpected.push(msg.text());
  });
  await visit(page,url);
  return page;
}

const hit = (page, selector) => page.locator(selector).click();
const command = (page, name) => page.locator("#dialog").getByRole("button", {name, exact:true}).click();
const sql = page => page.locator("#sql");
const field = (page, name) => page.locator("#settings").getByLabel(name);
const rows = page => page.locator("#results tbody tr").evaluateAll(records =>
  records.map(r => Array.from(r.cells, c => c.textContent)));

async function ready(page) {
  await page.locator("#dialog").waitFor({state:"hidden"});
  await page.locator("#project:enabled").waitFor();
  assert.deepEqual(await page.locator("#notice:visible, #error:visible").allTextContents(), []);
}
async function run(page) {
  await hit(page, "#run");
  await ready(page);
  return rows(page);
}

async function downloadProject(page, name, previous) {
  await hit(page, "#project");
  await command(page, "Save project");
  const input = page.locator("#dialog").getByLabel("Project name", {exact:true});
  if (previous) assert.equal(await input.inputValue(), previous);
  await input.fill(name);
  const [download] = await Promise.all([
    page.waitForEvent("download"), command(page, "Download project")
  ]);
  const buffer = fs.readFileSync(await download.path());
  const spec = JSON.parse(buffer);
  assert.equal(spec.version, 2);
  assert.equal(spec.name, name);
  return buffer;
}

async function save(page, name, previous) {
  const buffer = await downloadProject(page, name, previous);
  const spec = JSON.parse(buffer);
  assert.deepEqual(spec.inputs.map(t => t.name), ["ledger", "extra"]);
  assert.deepEqual(spec.views.map(t => t.name), ["payments", "monthly"]);
  assert.ok(spec.workspace.drafts.length >= 2);
  assert.equal(spec.workspace.pipeline.steps.length, 2);
  assert.doesNotMatch(buffer.toString(),
    /PRIVATE_|ledger\.csv|extra\.csv|feb-primary\.csv|feb-secondary\.csv|26\.750000|157\.000000|"(?:results|rows|stats|plan|error)"\s*:/);
  return buffer;
}

async function open(page, buffer, inputs) {
  await hit(page, "#project");
  await command(page, "Open project");
  const files = page.locator('#dialog input[type="file"]');
  await files.setInputFiles({name:"snapshot.json", mimeType:"application/json", buffer});
  await command(page, "Review project");
  await page.getByRole("heading", {name:"Review project", exact:true}).waitFor();
  assert.equal(await files.count(), inputs.length);
  for (const [i, file] of inputs.entries()) await files.nth(i).setInputFiles(file);
  await command(page, "Open and run");
  await page.waitForFunction(() => !document.querySelector("#dialog").open || !document.querySelector("#error").hidden);
}

test("resume unfinished Prepare and editor drafts with two months of replacement files", {timeout:120000}, async t => {
  const browser = await chromium.launch({headless:true, chromiumSandbox:true, executablePath:process.env.DV_BROWSER || undefined});
  t.after(() => browser.close());
  const unexpected = [];
  let page = await fresh(browser, unexpected, openCycling);
  await hit(page, "#import");
  await page.locator('#dialog input[type="file"]').setInputFiles(january);
  await command(page, "Import tables");
  await ready(page);
  await field(page, "Combine tables").selectOption("append");
  await page.getByRole("checkbox", {name:"bronze.extra", exact:true}).check();
  assert.equal((await run(page)).length, 3);
  await hit(page, "#next");
  await ready(page);
  await page.getByLabel("Silver view name").fill("payments");
  await hit(page, "#settings .projection summary");
  await page.locator("#settings").getByRole("button", {name:"amount", exact:true}).click();
  await field(page, "Output column").fill("charge");
  await field(page, "Convert to").selectOption("number");
  await field(page, "Keep detail").uncheck();
  await field(page, "Filter rows").check();
  await field(page, "Filter column").selectOption("amount");
  await field(page, "Comparison").selectOption("gte");
  await field(page, "Filter value").fill("10");
  assert.deepEqual((await run(page)).map(r => r[1]), ["12.250000", "14.500000"]);
  const generated = await sql(page).inputValue();
  await hit(page, "#next");
  await ready(page);
  await page.getByLabel("Gold view name").fill("monthly");
  await field(page, "Calculation").selectOption("sum");
  await field(page, "Measure").selectOption("charge");
  assert.deepEqual(await run(page), [["26.750000", "2", "0"]]);
  await hit(page, "#next");
  await page.locator("#finish:visible").waitFor();

  // Preserve two ordinary drafts and a third unfinished edit inside Prepare.
  // None of them should change the committed Silver and Gold definitions.
  await hit(page, '[data-panel="editor"]');
  const original = await sql(page).inputValue();
  assert.match(original, /bronze\."ledger"/);
  const firstTitle = await page.locator("#examples option:checked").textContent();
  const report = "SELECT total FROM gold.monthly; -- working copy";
  await sql(page).fill(report);
  await hit(page, "#newMenu");
  await hit(page, "#newQuery");
  const inactiveTitle = await page.locator("#examples option:checked").textContent();
  const unfinished = "SELECT * FROM -- next report";
  await sql(page).fill(unfinished);
  await page.locator("#examples").selectOption({label:firstTitle});
  await hit(page, "#pipeline");
  await ready(page);
  await hit(page, "#steps .silver");
  await ready(page);
  const custom = "SELECT broken_field FROM bronze.ledger -- unfinished preparation";
  await sql(page).fill(custom);
  const pendingName = await page.getByLabel("Silver view name").inputValue();
  const first = await save(page, "January payments");
  const {workspace, views} = JSON.parse(first);
  assert.equal(views[0].sql, generated);
  assert.equal(workspace.panel, "pipeline");
  assert.equal(workspace.pipeline.index, 1);
  assert.equal(workspace.pipeline.steps[1].customSql, custom);
  assert.equal(workspace.drafts[workspace.active].sql, report);
  assert.equal(workspace.drafts[workspace.active].original, original);
  assert.ok(workspace.drafts.some(d => d.sql === unfinished));
  await page.context().close();

  page = await fresh(browser, unexpected, openHome);
  await open(page, first, february);
  await ready(page);
  assert.ok(await page.locator('#steps .silver[aria-current="step"]').isVisible());
  assert.equal(await page.getByLabel("Silver view name").inputValue(), pendingName);
  assert.equal(await sql(page).inputValue(), custom);
  assert.ok(await field(page, "Filter rows").isDisabled());
  assert.ok(await page.locator("#next").isDisabled());
  assert.deepEqual(await rows(page), []);
  await hit(page, "#run");
  await page.locator("#notice:visible").waitFor();
  await hit(page, "#useControls");
  await ready(page);
  assert.equal(await sql(page).inputValue(), generated);
  assert.equal(await field(page, "Filter column").inputValue(), "amount");
  assert.equal(await field(page, "Comparison").inputValue(), "gte");
  assert.equal(await field(page, "Filter value").inputValue(), "10");
  if (!await field(page, "Output column").isVisible()) await hit(page, "#settings .projection summary");
  await page.locator("#settings").getByRole("button", {name:"amount", exact:true}).click();
  assert.equal(await field(page, "Output column").inputValue(), "charge");
  assert.equal(await field(page, "Convert to").inputValue(), "number");
  assert.ok(!await field(page, "Keep detail").isChecked());
  assert.deepEqual((await rows(page)).map(r => r[1]), ["32.250000", "24.500000", "100.250000"]);

  await hit(page, '[data-panel="editor"]');
  assert.equal(await page.locator("#examples option:checked").textContent(), firstTitle);
  assert.equal(await sql(page).inputValue(), report);
  assert.deepEqual(await run(page), [["157.000000"]]);
  const second = await save(page, "February payments", "January payments");
  assert.deepEqual(JSON.parse(second).views, views);
  assert.equal(JSON.parse(second).workspace.panel, "editor");
  await page.context().close();

  page = await fresh(browser, unexpected, openHome);
  await open(page, second, march);
  await ready(page);
  assert.ok(await page.locator("#examples").isVisible());
  assert.equal(await page.locator("#examples option:checked").textContent(), firstTitle);
  assert.equal(await sql(page).inputValue(), report);
  assert.deepEqual(await rows(page), []);
  assert.deepEqual(await run(page), [["22.250000"]]);

  // Failed project replacement leaves the existing selection, query, and answer intact.
  const changed = {...march[1], buffer:Buffer.from("id,amount,renamed\n101,100,other\n")};
  await open(page, first, [march[0], changed]);
  assert.match(await page.locator("#error").textContent(), /bronze\.extra/i);
  await hit(page, "#close");
  assert.equal(await sql(page).inputValue(), report);
  assert.deepEqual(await rows(page), [["22.250000"]]);
  await hit(page, "#reset");
  await command(page, "Reset query");
  await ready(page);
  assert.equal(await sql(page).inputValue(), original);
  assert.equal((await rows(page))[0][0], "021");
  await page.locator("#examples").selectOption({label:inactiveTitle});
  assert.equal(await sql(page).inputValue(), unfinished);
  assert.deepEqual(await rows(page), []);
  await page.locator("#examples").selectOption({label:"Custom Prepare"});
  assert.equal(await sql(page).inputValue(), custom);
  await hit(page, "#pipeline");
  await ready(page);
  assert.ok(await page.locator('#steps .silver[aria-current="step"]').isVisible());
  assert.deepEqual((await rows(page)).map(r => r[1]), ["10.000000", "12.250000"]);
  assert.deepEqual(unexpected, []);
});

test("replacing a Gold definition preserves both visual pipelines and the previous controls", {timeout:90000}, async t => {
  const browser = await chromium.launch({headless:true, chromiumSandbox:true, executablePath:process.env.DV_BROWSER || undefined});
  t.after(() => browser.close());
  const unexpected = [];
  let page = await fresh(browser, unexpected, openCycling);
  await hit(page, "#buildExample");
  await ready(page);
  await hit(page, "#next");
  await ready(page);
  await hit(page, "#next");
  await ready(page);
  await page.getByLabel("Gold view name").fill("weekly_high");
  await field(page, "Calculation").selectOption("max");
  const answer = [["30.000000", "5", "0"]];
  assert.deepEqual(await run(page), answer);
  const generated = await sql(page).inputValue();
  await hit(page, "#next");
  await page.locator("#finish").getByRole("button", {name:"New pipeline"}).click();
  await ready(page);

  // Keep a second, unfinished Prepare step active while editing the first pipeline.
  await field(page, "Combine tables").selectOption("single");
  await run(page);
  await hit(page, "#next");
  await ready(page);
  await page.getByLabel("Silver view name").fill("pending");
  await field(page, "Filter rows").check();
  await field(page, "Filter column").selectOption("miles");
  await field(page, "Comparison").selectOption("gte");
  await field(page, "Filter value").fill("20");
  const filtered = [["001", "Mon", "30"], ["002", "Tue", "25"]];
  assert.deepEqual(await run(page), filtered);
  const pending = await sql(page).inputValue();
  const before = JSON.parse(await downloadProject(page, "Ride reports")).workspace;
  assert.equal(before.pipeline.index, 1);
  assert.equal(before.others.length, 1);
  assert.equal(before.others[0].steps[2].saved, "gold.weekly_high");
  assert.equal(before.others[0].steps[2].customSql, null);

  await hit(page, '[data-panel="editor"]');
  await openCatalogRelation(page,"gold.weekly_high");
  await page.locator("#inspect").getByRole("button", {name:"Edit definition"}).click();
  assert.equal(await sql(page).inputValue(), generated);
  const revised = generated + "\n-- Longest accepted ride this week";
  await sql(page).fill(revised);
  await hit(page, "#saveView");
  await command(page, "Replace view");
  await ready(page);
  const project = await downloadProject(page, "Updated ride reports", "Ride reports");
  const {workspace, views} = JSON.parse(project);
  assert.equal(views.find(v => v.name === "weekly_high").sql, revised);
  const editDrafts=workspace.drafts.filter(d=>d.title==="Edit gold.weekly_high");
  assert.deepEqual(editDrafts.map(d=>d.original),[revised]);
  await openCatalogRelation(page,"gold.weekly_high");
  await page.locator("#inspect").getByRole("button",{name:"Edit definition"}).click();
  assert.equal(await sql(page).inputValue(),revised);
  const edits=page.locator("#openTabs .item-select",{hasText:"Edit gold.weekly_high"});
  assert.equal(await edits.count(),1);
  assert.doesNotMatch(await edits.innerText(),/Edited/);
  assert.deepEqual(workspace.pipeline, before.pipeline);
  assert.equal(workspace.others.length, 1);
  assert.deepEqual(workspace.others[0].steps[2], {...before.others[0].steps[2], customSql:revised});
  await page.context().close();

  page = await fresh(browser, unexpected, openHome);
  await open(page, project, []);
  await ready(page);
  await hit(page, "#pipeline");
  await ready(page);
  assert.ok(await page.locator('#steps .silver[aria-current="step"]').isVisible());
  assert.equal(await page.getByLabel("Silver view name").inputValue(), "pending");
  assert.equal(await field(page, "Filter value").inputValue(), "20");
  assert.equal(await sql(page).inputValue(), pending);
  assert.deepEqual(await rows(page), filtered);

  await hit(page, "#project");
  await page.locator("#dialog .pipelineList").getByRole("button", {name:/weekly_high.*Custom SQL/}).click();
  await ready(page);
  assert.ok(await page.locator('#steps .gold[aria-current="step"]').isVisible());
  assert.equal(await sql(page).inputValue(), revised);
  assert.ok(await field(page, "Calculation").isDisabled());
  assert.deepEqual(await run(page), answer);
  await hit(page, "#useControls");
  await ready(page);
  assert.ok(await field(page, "Calculation").isEnabled());
  assert.equal(await field(page, "Calculation").inputValue(), "max");
  assert.equal(await sql(page).inputValue(), generated);
  assert.deepEqual(await rows(page), answer);
  await hit(page, "#project");
  await page.locator("#dialog .pipelineList").getByRole("button", {name:/pending.*Prepare/}).click();
  await ready(page);
  assert.equal(await sql(page).inputValue(), pending);
  assert.deepEqual(await rows(page), filtered);
  assert.deepEqual(unexpected, []);
});
