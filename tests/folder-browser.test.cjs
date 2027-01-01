const test = require("node:test");
const {openCycling}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const {openCatalogRelation}=require("../scripts/capture-catalog.cjs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const url = pathToFileURL(path.resolve(__dirname, "../dist/datavibes.html")).href;
const csv = (...rows) => "ride_id,miles,detail\n" + rows.join("\n") + "\n";
const overlap = "002,20,PRIVATE_OVERLAP";
const january = csv("001,10,PRIVATE_JAN", overlap);
const february = csv(overlap, "003,30,PRIVATE_FEB", "004,30,PRIVATE_OTHER");

test("refresh a folder through Gold without double counting or replacing a good workspace on failure",
  {timeout:120000}, async t => {
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const context = await browser.newContext({offline:true, serviceWorkers:"block"});
  const unexpected = [];
  context.on("request", r => {
    if (r.url() !== url && !r.url().startsWith("blob:")) unexpected.push(r.url());
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", e => unexpected.push(e.message));
  page.on("console", m => {
    if (m.type() === "error" || m.text().includes("PRIVATE_")) unexpected.push(m.text());
  });

  // Each scan sees the current file list. Every file has the same timestamp,
  // including corrections with the same filename and byte length.
  await page.addInitScript(() => {
    const folder = window.syntheticFolder = {files:{}, modes:[]};
    window.showDirectoryPicker = async ({mode = "read"} = {}) => {
      folder.modes.push(mode);
      return {
        kind:"directory", name:"PRIVATE_FOLDER",
        async *values() {
          for (const [name, text] of Object.entries(folder.files)) {
            yield {
              kind:"file", name,
              getFile:async () => new File([text], name, {type:"text/csv", lastModified:1704067200000})
            };
          }
        }
      };
    };
  });
  const files = inputs => page.evaluate(data => { window.syntheticFolder.files = data; }, inputs);
  const click = selector => page.locator(selector).click();
  const dialog = page.locator("#dialog");
  const button = name => dialog.getByRole("button", {name, exact:true});
  const field = name => page.locator("#settings").getByLabel(name);
  const data = () => page.locator("#results tbody tr").evaluateAll(items =>
    items.map(row => Array.from(row.cells, cell => cell.textContent)));
  async function ready() {
    await dialog.waitFor({state:"hidden"});
    await page.locator("#project:enabled").waitFor();
    assert.deepEqual(await page.locator("#notice:visible, #error:visible").allTextContents(), []);
  }
  async function review() {
    await click("#refresh");
    await button("Apply refresh").waitFor();
    return page.locator("#content").innerText();
  }
  async function checkGold(total, count) {
    await ready();
    await page.locator("#finish:visible").waitFor();
    assert.equal(await page.locator("#sql").inputValue(), goldSql);
    assert.deepEqual(await data(), [[total + ".000000", String(count), "0"]]);
  }

  await openCycling(page,url);
  await page.locator("#results td").first().waitFor();
  // Start with a single CSV, then reconnect that same Bronze table to a
  // folder while still on Source. Prepare must remain saveable after rebind.
  await click("#import");
  await dialog.locator('input[type="file"]').setInputFiles({
    name:"rides.csv",mimeType:"text/csv",buffer:Buffer.from(january)
  });
  await button("Import tables").click();
  await ready();
  const initial = {"rides-jan.csv":january, "notes.csv":"other\nPRIVATE_IGNORED\n"};
  await files(initial);
  await click("#import");
  await button("Choose folder").click();
  await button("Choose folder").click();
  await dialog.getByRole("combobox",{name:"Destination",exact:true}).selectOption("rides");
  await dialog.getByLabel("Filename pattern").fill("rides-*.csv");
  await button("Review files").click();
  await button("Connect folder").click();
  await ready();
  assert.equal((await data()).length, 2);

  // Leave Silver repeat checks off so they cannot mask a Bronze double count.
  await click("#next:enabled");
  await ready();
  await click("#saveProject");
  assert.deepEqual(await dialog.locator("#error:visible").allTextContents(),[]);
  assert.equal(JSON.parse(await dialog.locator(".projectReview pre").textContent()).workspace.pipeline.steps[1].checking,false);
  await click("#close");
  await page.getByLabel("Silver view name").fill("clean_rides");
  await click("#next:enabled");
  await ready();
  await page.getByLabel("Gold view name").fill("monthly");
  await field("Calculation").selectOption("sum");
  await field("Measure").selectOption("miles");
  await click("#run");
  await ready();
  const goldSql = await page.locator("#sql").inputValue();
  await click("#next:enabled");
  await checkGold(30, 2);

  // Five records in two distinct exports. One record overlaps and the third
  // matching file is a byte-for-byte copy, even though its name differs.
  const both = {...initial, "rides-feb.csv":february, "rides-copy.csv":january};
  await files(both);
  const added = await review();
  assert.match(added, /5 read/);
  assert.match(added, /1 repeats? excluded/);
  assert.match(added, /2 → 4 kept/);
  assert.match(added, /1 copy skipped/);
  assert.match(added, /2 saved views checked/);
  await dialog.locator(".folderReview summary").click();
  const breakdown=await dialog.locator(".folderReview ul").innerText();
  assert.match(breakdown,/rides-copy.csv.*Copy of rides-jan.csv/s);
  assert.match(breakdown,/rides-jan.csv.*2 read · 1 excluded · 1 kept/s);
  await button("Apply refresh").click();
  await checkGold(90, 4);
  assert.match(await review(), /3 unchanged/);
  await button("Apply refresh").click();
  await checkGold(90, 4);

  await files({...both, "rides-feb.csv":february.replace("003,30", "003,35")});
  assert.match(await review(), /1 changed/);
  await button("Apply refresh").click();
  await checkGold(95, 4);

  // An incompatible refresh must preserve both the visible preview and the
  // running database. Execute the saved calculation again to check the latter.
  await files({...initial, "rides-mar.csv":"ride_id,distance,detail\n005,40,PRIVATE_MAR\n"});
  await click("#refresh");
  await page.locator("#error:visible").waitFor();
  await click("#close");
  await checkGold(95, 4);
  await click("#run");
  await checkGold(95, 4);

  await files({...initial, "rides-mar.csv":"ride_id,distance,detail\n005,40,PRIVATE_MAR\n"});
  await click("#refresh");
  await page.locator("#error:visible").waitFor();
  // Fix the folder on disk and retry from the existing dialog.
  await files(initial);
  await button("Review files").click();
  await button("Apply refresh").waitFor();
  const removed = await page.locator("#content").innerText();
  assert.match(removed, /2 removed/);
  assert.match(removed, /4 → 2 kept/);
  await button("Back").click();
  assert.ok(await button("Review files").evaluate(b=>b===document.activeElement));
  assert.equal(await dialog.getByLabel("Table name").inputValue(), "rides");
  assert.equal(await dialog.getByLabel("Filename pattern").inputValue(), "rides-*.csv");
  await click("#close");
  await checkGold(95, 4);
  await click("#run");
  await checkGold(95, 4);

  await click("#saveProject");
  await click("#content .projectReview summary");
  const json = await page.locator("#content pre").innerText();
  const project = JSON.parse(json);
  assert.equal(project.version, 3);
  assert.deepEqual(project.views.map(view => view.name), ["clean_rides", "monthly"]);
  assert.deepEqual(project.inputs.map(({name, pattern, recordKey}) => [name, pattern, recordKey]),
    [["rides", "rides-*.csv", null]]);
  assert.doesNotMatch(json, /PRIVATE_|rides-(jan|feb|copy|mar)\.csv|notes\.csv|95\.000000|[0-9a-f]{64}/i);
  await click("#close");
  // One unexpected repeated value is deliberately held for inspection.
  // The refresh review can be cancelled without changing the last run.
  await click('[data-panel="columns"]');
  await openCatalogRelation(page,"bronze.rides");
  await click("#catalogTab-quality");
  await page.locator("#inspect").getByText("Add expectation",{exact:true}).click();
  await dialog.getByLabel("Column",{exact:true}).selectOption("miles");
  await dialog.getByLabel("Expectation",{exact:true}).selectOption("unique");
  await button("Add expectation").click();
  await click("#runExpectations");
  const status=page.locator(".catalogStatus");
  await status.filter({hasText:"Passed"}).waitFor();
  await files(both);
  const candidate=await review();
  assert.match(candidate,/0 of 1 expectation passed/);
  assert.match(candidate,/2 failed rows/);
  await button("Back").click();
  // A table first added during Refresh needs its own choice. While
  // changing it, hide checks calculated for the previous configuration.
  await button("Add table").click();
  await dialog.getByLabel("Table name").last().fill("notes");
  await dialog.getByLabel("Filename pattern").last().fill("notes.csv");
  await button("Review files").click();
  const notes=dialog.getByRole("region",{name:"bronze.notes"});
  await notes.getByLabel("Combine rows").selectOption("append");
  assert.doesNotMatch(await dialog.innerText(),/2 failed rows/);
  await button("Recheck rows").click();
  await button("Apply refresh").waitFor();
  assert.equal(await notes.getByLabel("Combine rows").inputValue(),"append");
  assert.match(await dialog.innerText(),/2 failed rows/);
  await button("Back").click();
  await click("#close");
  assert.equal(await status.innerText(),"Passed");
  await review();
  await button("Apply refresh").click();
  await ready();
  assert.equal(await status.innerText(),"Failed");
  assert.equal(await page.locator("#tree .qualityWarning").count(),1);
  assert.deepEqual(await page.evaluate(() => window.syntheticFolder.modes), ["read"]);
  assert.deepEqual(await page.evaluate(async () => [
    localStorage.length, sessionStorage.length, (await indexedDB.databases()).length, (await caches.keys()).length
  ]), [0, 0, 0, 0]);
  assert.equal(page.url(), url);
  assert.deepEqual(unexpected, []);
});
