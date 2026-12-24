const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {hash, randomUUID} = require("node:crypto");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const {silverSQL, goldSQL} = require("../src/transforms.js");

test("offline worker reconciles CSV, views, and full Parquet exports", {timeout: 60000}, async t => {
  // Use the release CSP and the exact script payloads shipped in the document.
  // Leave the app inert so that only this test's worker can handle messages.
  const html = fs.readFileSync(path.resolve(__dirname, "../dist/datavibes.html"), "utf8");
  const [script, body] = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(html.includes("'sha256-" + hash("sha256", body, "base64") + "'"), "stale CSP hash");
  const file = path.join(os.tmpdir(), "datavibes-" + randomUUID() + ".html");
  fs.writeFileSync(file, html.replace(script, ""), {flag: "wx"});
  t.after(() => fs.unlinkSync(file));
  const url = pathToFileURL(file).href;
  const browser = await chromium.launch({
    chromiumSandbox: true, headless: true, executablePath: process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const context = await browser.newContext({offline: true, serviceWorkers: "block"});
  const unexpected = [];
  context.on("request", r => {
    if (r.url() !== url && !r.url().startsWith("blob:")) unexpected.push(r.url());
  });
  const page = await context.newPage();
  page.on("pageerror", e => unexpected.push(e.message));
  page.on("console", m => { if (m.type() === "error") unexpected.push(m.text()); });
  await page.goto(url);

  const columns = [["ride_id", "VARCHAR"], ["miles", "VARCHAR"]];
  const tables = ["first", "second"].map(name => ({name, layer: "bronze", columns}));
  const silver = {name: "checked", layer: "silver",
    sql: silverSQL(tables, {key: "ride_id", measure: "miles"})};
  const measured = { ...silver, columns: [...columns, ["dv_source", "VARCHAR"], ["dv_row", "BIGINT"],
    ["dv_value", "DECIMAL(24,6)"], ["dv_status", "VARCHAR"]]};
  const gold = {name: "total", layer: "gold",
    sql: goldSQL(measured, {operation: "sum", measure: "dv_value"})};

  const result = await page.evaluate(async views => {
    const binary = id => Uint8Array.from(atob(document.getElementById(id).textContent), c => c.charCodeAt(0));
    const workerURL = URL.createObjectURL(new Blob([binary("worker")], {type: "text/javascript"}));
    const modules = {core: binary("core"), parquet: binary("parquet"), json: binary("json")};
    let worker = new Worker(workerURL);
    function request(message) {
      return new Promise((resolve, reject) => {
        worker.onerror = e => reject(new Error(e.message));
        worker.onmessage = e => resolve(e.data);
        worker.postMessage(message);
      });
    }
    async function checked(message) {
      const reply = await request(message);
      if (reply.error) throw Error(reply.error);
      return reply;
    }
    const run = sql => checked({op: "run", sql});
    const csv = (name, lines) => ({name, format: "csv",
      file: new File(["ride_id,miles\n" + lines.join("\n") + "\n"], name + ".csv")});
    const valid = Array.from({length: 202}, (_, i) => String(i + 1).padStart(4, "0") + ",1.25");
    try {
      const sources = [csv("first", [...valid, "0203,900"]),
        csv("second", ["0202,1.25", "0203,901", "0204,bad", ",42", "0205,0.0000001"])];
      const boot = await checked({op: "start", ...modules, sources, views});
      const summary = await run("SELECT * FROM gold.total");
      const counts = await run("SELECT dv_status, count(*) FROM silver.checked GROUP BY 1 ORDER BY 1");
      const exact = await run("-- naïve; comment\nSELECT 'café; ☀', 9007199254740993::BIGINT, " +
        "json_extract_string('{\"key\":\"value\"}', '$.key'); -- end");
      const rejected = [];
      for (const sql of ["DROP VIEW gold.total", "LOAD json", "SELECT 1; SELECT 2",
        "SELECT * FROM read_csv('unselected.csv')", "COPY bronze.first TO 'other.csv'"]) {
        const reply = await request({op: "run", sql});
        rejected.push(Boolean(reply.error));
      }
      const query = "WITH kept AS (SELECT ride_id, dv_value FROM silver.checked WHERE dv_status='accepted') " +
        "SELECT * FROM kept ORDER BY ride_id";
      const preview = await run(query);
      const {bytes} = await checked({op: "export", sql: query});
      const smaller = await checked({op: "export", sql: "SELECT * FROM gold.total"});
      worker.terminate();

      // Reopen both exports together in a fresh engine. Reusing a virtual
      // output path must never return the preceding export's cached bytes.
      worker = new Worker(workerURL);
      const parquet = (name, data) => ({name, format: "parquet", file: new File([data], name + ".parquet")});
      await checked({op: "start", ...modules, views: [],
        sources: [parquet("full", bytes), parquet("small", smaller.bytes)]});
      const full = await run("SELECT count(*), count(DISTINCT ride_id), min(ride_id), " +
        "max(ride_id), sum(dv_value) FROM bronze.full");
      const small = await run("SELECT * FROM bronze.small");
      return {boot, summary, counts, exact, rejected, full, small, more: preview.more,
        length: preview.rows.length, first: preview.rows[0], depends: preview.depends};
    } finally {
      worker.terminate();
      URL.revokeObjectURL(workerURL);
    }
  }, [silver, gold]);
  assert.equal(result.boot.version, "v2.0.1");
  assert.deepEqual(result.boot.catalog.map(t => t.depends), [[], [], ["bronze.first", "bronze.second"], ["silver.checked"]]);
  assert.deepEqual(result.counts.rows, [
    ["accepted", 202], ["conflict", 2], ["invalid_measure", 2], ["missing_key", 1], ["repeat", 1]
  ]);
  assert.deepEqual(result.summary.rows, [["252.500000", 202, 0]]);
  assert.deepEqual(result.exact.rows, [["café; ☀", "9007199254740993", "value"]]);
  assert.ok(result.rejected.every(Boolean), "a disallowed command ran");
  assert.deepEqual(result.depends, ["silver.checked"]);
  assert.equal(result.more, true);
  assert.equal(result.length, 200);
  assert.deepEqual(result.first, ["0001", "1.250000"]);
  assert.deepEqual(result.full.rows, [[202, 202, "0001", "0202", "252.500000"]]);
  assert.deepEqual(result.small.rows, result.summary.rows);
  assert.deepEqual(unexpected, []);
});
