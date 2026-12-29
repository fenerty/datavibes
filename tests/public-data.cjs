const {openCycling}=require("../scripts/capture-start.cjs");
// Optional offline check. Build first, then put the green taxi Parquet,
// appliance CSV, and Jersey City CSV from docs/DATASETS.md in .work/examples
// as taxi.parquet, energy.csv, and rides.csv. Run node tests/public-data.cjs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");
const app = path.join(root, "dist/datavibes.html");
const files = ["energy.csv","rides.csv","taxi.parquet"].map(name =>
  path.join(root, ".work/examples", name));
const yellow = path.join(root, ".work/examples/yellow.parquet");
if (fs.existsSync(yellow)) files.push(yellow);

// Exercise the guide's actual examples, keeping the expected answers independent.
const guide = fs.readFileSync(path.join(root, "docs/DATASETS.md"), "utf8");
const queries = Array.from(guide.matchAll(/^```sql\r?\n([\s\S]*?)\r?\n```/gm), m => m[1]);
function example(name) {
  const source = new RegExp("\\bFROM\\s+bronze\\." + name + "\\b", "i");
  const matches = queries.filter(sql => source.test(sql));
  assert.equal(matches.length, 1, "Expected one example for bronze." + name);
  return matches[0];
}

async function run(page, sql, firstColumn) {
  await page.locator("#sql").fill(sql);
  await page.locator("#run").click();
  // A previous table may still be visible when the worker starts.
  const header = page.locator("#results").getByRole("columnheader", {name:firstColumn, exact:true});
  const error = page.locator("#notice:visible");
  await header.or(error).waitFor();
  assert.equal(await error.count(), 0, "Query failed for " + firstColumn);
  await page.locator("#results td").first().waitFor();
  return page.locator("#results tbody tr").evaluateAll(rows =>
    rows.map(row => Array.from(row.cells, cell => cell.textContent)));
}

async function main() {
  assert.ok(fs.existsSync(app), "Build dist/datavibes.html first.");
  for (const file of files) {
    assert.ok(fs.existsSync(file), "Missing .work/examples/" + path.basename(file) +
      ". Get the public inputs from docs/DATASETS.md.");
  }
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true,
    ...(process.env.DV_BROWSER ? {executablePath:process.env.DV_BROWSER} : {channel:"msedge"})
  });
  try {
    const context = await browser.newContext({offline:true, serviceWorkers:"block"});
    let webRequests = 0;
    context.on("request", req => { if (/^https?:/.test(req.url())) webRequests++; });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await openCycling(page,pathToFileURL(app).href);
    await page.locator("#connection.ready").waitFor();
    await page.locator("#import").click();
    await page.locator("dialog input[type=file]").first().setInputFiles(files);
    await page.locator("#actions").getByRole("button", {name:"Import tables", exact:true}).click();
    await page.locator("#dialog").waitFor({state:"hidden"});
    await page.locator("#results table").waitFor();
    await page.locator("#run:enabled").waitFor();

    // Build a real Silver and Gold pair without ever filling the SQL editor.
    const next = page.locator("#next:enabled");
    const choose = (name,value)=>page.getByRole("combobox",{name,exact:true}).selectOption(value);
    await choose("Source table","bronze.rides");
    await page.locator("#run").click();
    await next.click();
    await page.locator("#setupTitle").getByText("Prepare rows").waitFor();
    await next.click();
    await page.locator("#setupTitle").getByText("Summarize data").waitFor();
    await next.waitFor();
    assert.equal(await page.locator("#results td").innerText(),"50661");
    await choose("Group by","member_casual");
    await page.locator("#run").click();
    await next.click();
    await page.locator("#finish:visible").waitFor();
    const byMember = await page.locator("#results tbody tr").evaluateAll(rows=>
      rows.map(row=>Array.from(row.cells,cell=>cell.textContent)));
    assert.deepEqual(byMember,[["casual","7918"],["member","42743"]]);
    console.log("Built and saved the 50,661-ride summary offline using the pipeline controls.");
    await page.locator("#finish").getByRole("button",{name:"Create dashboard"}).click();
    await page.locator("#dialog").getByRole("button",{name:"Create dashboard"}).click();
    const total=page.locator("#dashboard .dashNumber").first();
    await total.waitFor();
    assert.equal(await total.innerText(),"50,661");
    await page.locator("#dashFilters select").selectOption({label:"member"});
    await total.waitFor();
    assert.equal(await total.innerText(),"42,743");
    await page.getByRole("button",{name:"Reset filters"}).click();
    await total.waitFor();
    assert.equal(await total.innerText(),"50,661");
    console.log("Created, filtered, and reset the Gold dashboard with the same ride totals.");
    await page.locator('[data-panel="editor"]').click();

    // Native DuckDB 1.5.6 baselines for the public files, checked independently.
    const counts = await run(page, `SELECT
      (SELECT count(*) FROM bronze.taxi) AS taxi_rows,
      (SELECT count(*) FROM bronze.energy) AS energy_rows,
      (SELECT count(*) FROM bronze.rides) AS ride_rows,
      (SELECT count(DISTINCT ride_id) FROM bronze.rides) AS ride_ids`, "taxi_rows");
    assert.deepEqual(counts, [["56551","19735","50661","50661"]]);

    const taxi = await run(page, example("taxi"), "pickup_hour");
    assert.equal(taxi.length, 24);
    assert.equal(taxi.reduce((n,row) => n + Number(row[1]), 0), 53681);
    assert.deepEqual(taxi[0], ["5","263","3.28"]);

    const energy = await run(page, example("energy"), "clock_hour");
    assert.equal(energy.length, 24);
    assert.equal(energy.reduce((n,row) => n + Number(row[1]), 0), 19735);
    assert.deepEqual(energy[0], ["18","823","190.36"]);

    const rides = await run(page, example("rides"), "member_casual");
    assert.deepEqual(rides, [["casual","7918","0","0"],["member","42743","0","0"]]);
    if (files.includes(yellow)) {
      const totals = await run(page, `SELECT count(*) AS yellow_trips,
        count(*) FILTER (WHERE trip_distance > 0 AND tpep_pickup_datetime IS NOT NULL)
        FROM bronze.yellow`, "yellow_trips");
      assert.deepEqual(totals, [["2964624","2904253"]]);
      const grouped = await run(page, example("taxi").replaceAll("lpep_", "tpep_")
        .replace("bronze.taxi","bronze.yellow"), "pickup_hour");
      assert.equal(grouped.length, 24);
      assert.equal(grouped.reduce((n,row) => n + Number(row[1]), 0), 2904253);
      console.log("Passed 2,964,624 yellow taxi records including the median grouped by hour.");
    }
    assert.deepEqual(errors, []);
    assert.equal(webRequests, 0);
    console.log("Passed offline. All three public examples match the native DuckDB checks.");
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
