const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {hash, randomUUID} = require("node:crypto");
const {pathToFileURL} = require("node:url");
const {testPage} = require("./helpers/browser.cjs");
const {silverSQL, goldSQL} = require("../src/transforms.js");
const {sourceSQL, prepareSQL} = require("../src/pipeline-sql.js");

async function workerPage(t) {
  // Use the release CSP and the exact script payloads shipped in the document.
  // Leave the app inert so that only this test's worker can handle messages.
  const html = fs.readFileSync(path.resolve(__dirname, "../dist/datavibes.html"), "utf8");
  const [script, body] = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(html.includes("'sha256-" + hash("sha256", body, "base64") + "'"), "stale CSP hash");
  const file = path.join(os.tmpdir(), "datavibes-" + randomUUID() + ".html");
  fs.writeFileSync(file, html.replace(script, ""), {flag: "wx"});
  t.after(() => fs.unlinkSync(file));
  const url = pathToFileURL(file).href;
  const page = await testPage(t);
  const unexpected = [];
  page.context().on("request", r => {
    if (r.url() !== url && !r.url().startsWith("blob:")) unexpected.push(r.url());
  });
  page.on("pageerror", e => unexpected.push(e.message));
  page.on("console", m => { if (m.type() === "error") unexpected.push(m.text()); });
  await page.goto(url);
  t.after(() => assert.deepEqual(unexpected, []));
  return page;
}

test("offline worker reconciles CSV, views, and full Parquet exports", {timeout: 60000}, async t => {
  const page = await workerPage(t);
  const columns = [["ride_id", "VARCHAR"], ["miles", "VARCHAR"]];
  const tables = ["first", "second"].map(name => ({name, layer: "bronze", columns}));
  const silver = {name: "checked", layer: "silver",
    sql: silverSQL(tables, {key: "ride_id", measure: "miles"})};
  const measured = { ...silver, columns: [...columns, ["dv_source", "VARCHAR"], ["dv_row", "BIGINT"],
    ["dv_value", "DECIMAL(24,6)"], ["dv_status", "VARCHAR"]]};
  const gold = {name: "total", layer: "gold",
    sql: goldSQL(measured, {operation: "sum", measure: "dv_value", checked:true})};
  const stack = {name:"stacked", layer:"silver", sql:sourceSQL(tables, {mode:"append"})};
  const subset = {name:"subset", layer:"silver",
    sql:prepareSQL("SELECT * FROM silver.stacked", [...columns, ["dv_input", "VARCHAR"]], {
      columns:[{name:"ride_id"}, {name:"miles"}],
      filter:{name:"ride_id", op:"eq", value:"0203"}
    }) + "; -- only these records"};
  const join = sourceSQL(tables, {mode:"inner", leftKey:"ride_id", rightKey:"ride_id"});

  const result = await page.evaluate(async ({views, join}) => {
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
    const guided = (sql, status) => checked({op: "run", sql, guided:true, inspectChecks:true, status});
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
        for (const op of ["run", "describe"]) {
          const reply = await request({op, sql});
          rejected.push(Boolean(reply.error));
        }
      }
      const checkedSql = "SELECT * FROM silver.checked";
      const accepted = await guided(checkedSql, "accepted");
      const conflicts = await guided(checkedSql, "conflict");
      const unusual = await guided("SELECT * REPLACE (CASE WHEN dv_row = 1 THEN NULL " +
        "ELSE 'unrecognized' END AS dv_status) FROM silver.checked");
      const partial = await guided("SELECT dv_status FROM silver.checked LIMIT 3");
      const empty = await guided(checkedSql + " WHERE false", "repeat");

      // Compose a new step using validated SQL, including literals and comments
      // with embedded semicolons. A trailing terminator must not enter the step.
      const appendSql = views.find(view => view.name === "stacked").sql;
      const appended = await guided(appendSql + "; -- café; ignored");
      const saved = await guided("SELECT * FROM silver.subset ORDER BY miles");
      const filtered = await guided("SELECT 'café; ☀' AS label, ride_id FROM (\n" +
        appended.canonicalSql + "\n) WHERE ride_id = '0203'; /* done; */");
      const extraColumns = length => Array.from({length}, (_, i) => i + " AS c" + i).join(", ");
      const extras = extraColumns(155);
      const wideSql = 'SELECT 7 AS "quoted; ""column", ' + extras + ", * FROM silver.checked LIMIT 1";
      const wide = await guided(wideSql);
      const metadata = await checked({op:"describe", sql:wideSql + "; -- end"});
      const projected = await guided("SELECT c154 FROM (\n" + wide.canonicalSql + "\n)");
      for (const options of [
        {status:"other"}, {status:null}, {status:"accepted", guided:false},
        {sql:"SELECT dv_status FROM silver.checked", status:"accepted"},
        {sql:wideSql, guided:false}, {sql:"SELECT 1; SELECT 2"},
        {sql:"SELECT * FROM (SELECT * FROM read_csv('unselected.csv'))"}
      ]) {
        const reply = await request({op:"run", sql:checkedSql, guided:true, inspectChecks:true, ...options});
        rejected.push(Boolean(reply.error));
      }
      const guide = {conflicts, count:accepted.rows.length, more:accepted.more, stats:accepted.stats, metadata,
        joined:await guided(join),
        unusual:unusual.stats, partial:partial.stats, empty, appended:appended.stats, saved,
        canonical:appended.canonicalSql, filtered, wide, projected};
      const query = "WITH kept AS (SELECT ride_id, dv_value FROM silver.checked WHERE dv_status='accepted') " +
        "SELECT * FROM kept ORDER BY ride_id";
      const preview = await run(query);
      // Exercise the editor's lookahead in this worker, then re-import the full
      // export below. Send just the dimensions of large previews to Node.
      const scope = async (sql, rowLimit) => {
        const {rows, more} = await checked({op:"run", sql, interactive:true, rowLimit});
        return [rows.length, rows[0].length, more];
      };
      const sizes = {
        short:await scope(query, 50),
        exact:await scope(query + " LIMIT 50", 50),
        normal:await scope(query, 200),
        large:await scope("SELECT * FROM range(1001)", 1000),
        limited:await scope("SELECT " + extraColumns(41) + " FROM range(1001)", 1000),
        wide:await scope("SELECT " + extras + " FROM range(201)", 1000)
      };
      const oversized = await request({op:"run", sql:"SELECT repeat('x', 2001) FROM range(1000)",
        interactive:true, rowLimit:1000});
      const nulls = await checked({op:"run", sql:"SELECT NULL::VARCHAR, 'NULL'", interactive:true, rowLimit:50});
      const invalid = [];
      for (const options of [
        {rowLimit:"50"}, {rowLimit:null}, {rowLimit:0}, {rowLimit:201}, {rowLimit:1001},
        {interactive:false}, {guided:true}, {workflow:true}, {op:"dashboard"}, {op:"notebook"}
      ]) {
        const reply = await request({op:"run", sql:"SELECT * FROM gold.total", interactive:true, rowLimit:50, ...options});
        invalid.push(reply.error);
      }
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
      return {boot, summary, counts, exact, rejected, guide, full, small, sizes, nulls, invalid,
        sizeError:oversized.error, more: preview.more,
        length: preview.rows.length, first: preview.rows[0], depends: preview.depends};
    } finally {
      worker.terminate();
      URL.revokeObjectURL(workerURL);
    }
  }, {views:[silver, gold, stack, subset], join});
  assert.equal(result.boot.version, "v2.0.1");
  assert.deepEqual(result.boot.catalog.map(t => t.depends), [
    [], [], ["bronze.first", "bronze.second"], ["silver.checked"],
    ["bronze.first", "bronze.second"], ["silver.stacked"]
  ]);
  assert.deepEqual(result.counts.rows, [
    ["accepted", 202], ["conflict", 2], ["invalid_measure", 2], ["missing_key", 1], ["repeat", 1]
  ]);
  assert.deepEqual(result.summary.rows, [["252.500000", 202, 0]]);
  assert.deepEqual(result.exact.rows, [["café; ☀", "9007199254740993", "value"]]);
  assert.ok(result.rejected.every(Boolean), "a disallowed command ran");
  const {conflicts, count, more, stats, unusual, partial, empty, appended, canonical,
    filtered, wide, projected} = result.guide;
  assert.deepEqual(stats, {total:208, statuses:{
    accepted:202, repeat:1, conflict:2, invalid_measure:2, missing_key:1, other:0
  }});
  assert.equal(count, 200);
  assert.equal(more, true);
  assert.deepEqual(conflicts.stats, stats);
  assert.equal(conflicts.more, false);
  assert.deepEqual(conflicts.rows.map(row => row.slice(0, 4)), [
    ["conflict", "bronze.first", "0203", "900"], ["conflict", "bronze.second", "0203", "901"]
  ]);
  assert.deepEqual(conflicts.fields.slice(0, 2), ["dv_status", "dv_source"]);
  assert.deepEqual(conflicts.types.slice(0, 2), ["VARCHAR", "VARCHAR"]);
  assert.deepEqual(conflicts.allColumns, measured.columns);
  assert.equal(unusual.statuses.other, 208);
  assert.deepEqual(partial, {total:3, statuses:null});
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.stats.total, 0);
  assert.ok(Object.values(empty.stats.statuses).every(n => n === 0));
  assert.deepEqual(appended, {total:208, statuses:null});
  assert.equal(canonical, stack.sql);
  assert.deepEqual(result.guide.saved.rows, [["0203", "900"], ["0203", "901"]]);
  assert.deepEqual(result.guide.saved.stats, {total:2, statuses:null});
  assert.deepEqual(result.guide.joined.allColumns, [...columns, ["right_ride_id", "VARCHAR"], ["right_miles", "VARCHAR"]]);
  assert.deepEqual(result.guide.joined.rows.sort(), [
    ["0202", "1.25", "0202", "1.25"], ["0203", "900", "0203", "901"]
  ]);
  assert.equal(filtered.stats.total, 2);
  assert.deepEqual(filtered.rows, [["café; ☀", "0203"], ["café; ☀", "0203"]]);
  assert.equal(wide.fields.length, 150);
  assert.equal(wide.types.length, 150);
  assert.equal(wide.rows[0].length, 150);
  assert.equal(wide.allColumns.length, 162);
  assert.deepEqual(result.guide.metadata, {canonicalSql:wide.canonicalSql, allColumns:wide.allColumns});
  assert.deepEqual(wide.allColumns.at(-1), ["dv_status", "VARCHAR"]);
  assert.deepEqual(wide.fields.slice(0, 4), ["dv_status", "dv_source", 'quoted; "column', "c0"]);
  assert.deepEqual(wide.rows[0].slice(0, 4), ["accepted", "bronze.first", 7, 0]);
  assert.deepEqual(projected.rows, [[154]]);
  assert.deepEqual(result.depends, ["silver.checked"]);
  assert.equal(result.more, true);
  assert.equal(result.length, 200);
  assert.deepEqual(result.first, ["0001", "1.250000"]);
  assert.deepEqual(result.sizes, {
    short:[50,2,true], exact:[50,2,false], normal:[200,2,true],
    large:[1000,1,true], limited:[731,41,true], wide:[200,150,true]
  });
  assert.match(result.sizeError, /preview is too large/);
  assert.deepEqual(result.nulls.rows, [[null,"NULL"]]);
  for (const error of result.invalid) assert.match(error, /preview limit/);
  assert.deepEqual(result.full.rows, [[202, 202, "0001", "0202", "252.500000"]]);
  assert.deepEqual(result.small.rows, result.summary.rows);
});

test("reconnecting checks each Bronze schema before views and retains positional order", {timeout:60000}, async t => {
  const page = await workerPage(t);
  const result = await page.evaluate(async () => {
    const binary = id => Uint8Array.from(atob(document.getElementById(id).textContent), c => c.charCodeAt(0));
    const blob = URL.createObjectURL(new Blob([binary("worker")], {type:"text/javascript"}));
    const modules = {core:binary("core"), parquet:binary("parquet"), json:binary("json")};
    const columns = [["code", "VARCHAR"], ['unit "cost"', "VARCHAR"]];
    const order = {name:"orders", format:"csv", columns};
    const seed = {...order, name:"seed"};
    const input = (name, text) => ({name, format:"csv", file:new File([text], "replacement.csv")});
    const orders = input("orders", '"unit ""cost""",code\n12.00,002\nbad,001\n');
    const first = input("seed", 'code,"unit ""cost"""\n000,10.50\n');
    const union = {layer:"silver", name:"combined",
      sql:"SELECT * FROM bronze.seed UNION ALL SELECT * FROM bronze.orders"};
    let worker;
    function request(message) {
      return new Promise((resolve, reject) => {
        worker.onmessage = e => resolve(e.data);
        worker.onerror = e => reject(new Error(e.message));
        worker.postMessage(message);
      });
    }
    function start(sources, expected, views) {
      worker?.terminate();
      worker = new Worker(blob);
      return request({op:"start", ...modules, sources, views, expected});
    }
    try {
      // Both the input list and the CSV columns are in a different order.
      const opened = await start([first, orders], [order, seed], [union]);
      if (opened.error) throw Error(opened.error);
      const sql = "SELECT * FROM silver.combined ORDER BY 1";
      const before = await request({op:"run", sql});
      // Binding should work even when evaluating a value would fail.
      const cast = 'SELECT "unit ""cost"""::INTEGER AS amount FROM bronze.orders';
      const metadata = await request({op:"describe", sql:cast + "; -- end"});
      const invalid = await request({op:"run", sql:cast});
      const restart = await start([first, {...orders, columns}], undefined, [union]);
      if (restart.error) throw Error(restart.error);
      const after = await request({op:"run", sql});
      // If dependent SQL were bound first this missing column would hide
      // the project input error behind an unrelated binder error.
      const broken = [{...union, sql:"SELECT unrelated FROM bronze.orders"}];
      const changed = await start([input("orders", "code,amount\n005,4\n")], [order], broken);
      const type = await start([orders], [{...order, columns:[["code", "INTEGER"], columns[1]]}], broken);
      const format = await start([orders], [{...order, format:"parquet"}], broken);
      const missing = await start([], [order], broken);
      const extra = await start([orders], [], broken);
      return {schema:opened.catalog[1].columns, before, after, metadata, cast, invalid,
        changed, type, format, missing, extra};
    } finally {
      worker?.terminate();
      URL.revokeObjectURL(blob);
    }
  });
  assert.deepEqual(result.schema, [["code", "VARCHAR"], ['unit "cost"', "VARCHAR"]]);
  assert.deepEqual(result.before.rows, [["000", "10.50"], ["001", "bad"], ["002", "12.00"]]);
  assert.deepEqual(result.after.rows, result.before.rows);
  assert.deepEqual(result.metadata, {canonicalSql:result.cast, allColumns:[["amount", "INTEGER"]]});
  assert.ok(result.invalid.error);
  for (const [key, detail] of Object.entries({
    changed:/missing unit "cost".*extra amount/, type:/code.*INTEGER.*VARCHAR/,
    format:/parquet.*csv/, missing:/missing input/, extra:/extra/
  })) {
    assert.match(result[key].error, /changed.*bronze\.orders/);
    assert.match(result[key].error, detail);
    assert.doesNotMatch(result[key].error, /unrelated/);
  }
});

test("folder snapshots check every file, count overlap per record and evaluate saved views", {timeout:90000}, async t => {
  const page = await workerPage(t);
  const result = await page.evaluate(async () => {
    const binary = id => Uint8Array.from(atob(document.getElementById(id).textContent), c => c.charCodeAt(0));
    const blob = URL.createObjectURL(new Blob([binary("worker")], {type:"text/javascript"}));
    const modules = {core:binary("core"), parquet:binary("parquet"), json:binary("json")};
    let worker;
    function request(message) {
      return new Promise((resolve, reject) => {
        worker.onmessage = e => resolve(e.data);
        worker.onerror = e => reject(new Error(e.message));
        worker.postMessage(message);
      });
    }
    function start(sources, views = [], checkViews = false, expected, reviewAdditions=false) {
      worker?.terminate();
      worker = new Worker(blob);
      return request({op:"start", ...modules, sources, views, checkViews, expected, reviewAdditions});
    }
    function checked(reply) {
      if (reply.error) throw Error(reply.error);
      return reply;
    }
    async function run(sql) {
      return checked(await request({op:"run", sql})).rows;
    }
    async function parquet(sql) {
      const {bytes} = checked(await request({op:"export", sql}));
      return new File([bytes], "part.parquet");
    }
    const id = 'key "field"';
    const csv = (text, name = "part.csv") => new File([text], name);
    // The labels deliberately overlap internal bookkeeping names. Each A
    // record has the same null cell, repeated two, three, and one times.
    const header = '"key ""field""",raw,kept,copies,c0\n';
    const files = [
      csv(header + "A,5,,1,x\nA,5,,1,x\nB,12,b,1,y\n"),
      csv('raw,c0,copies,kept,"key ""field"""\n5,x,1,,A\n5,x,1,,A\n5,x,1,,A\n11,z,1,c,C\n'),
      csv(header + "B,12,b,1,y\nA,5,,1,x\n")
    ];
    const logs = {name:"logs", format:"csv", files, recordKey:null};
    const keyed = {...logs, name:"keyed", recordKey:id};
    const events = {...logs, name:"events", rowMode:"append", files:[csv(header),...files]};
    const empty = {...logs, name:"empty", files:[csv("file_index\n"),csv("file_index\n")]};
    const ordinary = {name:"single", format:"csv", file:csv('n;v\n9;""\n')};
    const codes = {...keyed, name:"codes", recordKey:"id",
      files:[csv('id,label\n#A,"first, ""part""\nnext"\n#B,""\nC,\n')]};
    const empties = {...logs, name:"empties", files:[csv("id,label\nA,\n"), csv('id,label\nA,""\n')]};
    const silver = {layer:"silver", name:"priced",
      sql:'SELECT "key ""field""" AS id, raw::INTEGER AS price, kept FROM bronze.logs'};
    const gold = {layer:"gold", name:"total", sql:"SELECT sum(price) FROM silver.priced"};
    try {
      const boot = checked(await start([logs, ordinary, keyed, codes, empties, events, empty], [silver, gold], true, undefined, true));
      const rows = await run("SELECT * FROM silver.priced ORDER BY id");
      const appended = await run('SELECT "key ""field""", raw, count(*)::INT FROM bronze.events GROUP BY ALL ORDER BY 1');
      const total = await run("SELECT * FROM gold.total");
      const distinct = await run('SELECT * FROM bronze.keyed ORDER BY 1');
      const single = await run("SELECT * FROM bronze.single");
      const labels = await run("SELECT * FROM bronze.codes ORDER BY id");
      const both = await run("SELECT * FROM bronze.empties ORDER BY label NULLS LAST");
      const first = await parquet("SELECT id, price::DECIMAL(12,2) AS amount FROM silver.priced");
      const second = await parquet("SELECT DISTINCT price::DECIMAL(12,2) AS amount, id FROM silver.priced");
      const drift = await parquet("SELECT id, price AS amount FROM silver.priced");
      const typed = {name:"typed", format:"parquet", recordKey:null, files:[second, first]};
      const expected = [{name:"typed", format:"parquet", columns:[["id","VARCHAR"],["amount","DECIMAL(12,2)"]]}];
      const typedBoot = checked(await start([typed], [], true, expected));
      const typedRows = await run("SELECT * FROM bronze.typed ORDER BY 1");
      const restart = checked(await start([{...typed, columns:typedBoot.catalog[0].columns}]));
      const again = await run("SELECT * FROM bronze.typed ORDER BY 1");
      const mismatched = await start([{...typed, files:[first, drift]}]);
      const mixed = await start([{...keyed, rowMode:"append"}]);
      const unknownMode = await start([{...logs, rowMode:"other"}]);
      const renamed = await start([{...logs, files:[files[0], csv("other,raw,kept,copies,c0\nA,5,,1,x\n", "changed.csv")]}]);
      const noFiles = await start([{...logs, files:[]}]);
      const unknown = await start([{...keyed, recordKey:"unknown"}]);
      const conflict = await start([{...keyed, files:[...files, csv(header + "A,5,changed,1,x\n")]}]);
      const within = await start([{...keyed, files:[csv(header + "A,5,,1,x\nA,6,,1,x\n")]}]);
      const missing = await start([{...keyed, files:[csv(header + ",5,,1,x\n")]}]);
      const blank = await start([{...keyed, files:[csv(header + '"  \t",5,,1,x\n')]}]);
      const quotedBlank = await start([{...codes, files:[csv('id,label\n"",x\n')]}]);
      const emptyConflict = await start([{...empties, recordKey:"id"}]);
      // Sniffing can mistake both the ID and a malformed row for comments.
      const short = await start([{...logs, files:[csv("id,label\n#A,1\n# note\nB,2\nC,3\n")]}]);
      const long = await start([{...logs, files:[csv("id,label\n#A,1\n#B,2,extra\nC,3\n")]}]);
      // A binding check and a downstream count can both miss this late cast.
      const lines = Array.from({length:205}, (_, i) => i + "," + (i===204?"bad":"1") + ",,1,x\n");
      const late = {...logs, files:[csv(header + lines.join(""))]};
      const views = [silver, {...gold, sql:"SELECT count(*) FROM silver.priced"}];
      const bound = checked(await start([late], views));
      const cast = await start([late], views, true);
      return {boot, rows, appended, mixed, unknownMode, total, distinct, single, labels, both, typedBoot, typedRows, restart, again, mismatched,
        renamed, noFiles, unknown, conflict, within, missing, blank, quotedBlank, emptyConflict, short, long, bound, cast};
    } finally {
      worker?.terminate();
      URL.revokeObjectURL(blob);
    }
  });
  // Snapshot A belongs to the second file by multiplicity. B ties and
  // goes to the first. Keys always go to the first file, regardless of A's count.
  assert.deepEqual(result.boot.folderStats, [
    {name:"logs", raw:9, kept:5, contributions:[{raw:3,kept:1},{raw:4,kept:4},{raw:2,kept:0}]},
    {name:"keyed", raw:9, kept:3, contributions:[{raw:3,kept:2},{raw:4,kept:1},{raw:2,kept:0}]},
    {name:"codes", raw:3, kept:3, contributions:[{raw:3,kept:3}]},
    {name:"empties", raw:2, kept:2, contributions:[{raw:1,kept:1},{raw:1,kept:1}]},
    {name:"events", raw:9, kept:9, contributions:[{raw:0,kept:0},{raw:3,kept:3},{raw:4,kept:4},{raw:2,kept:2}]},
    {name:"empty", raw:0, kept:0, contributions:[{raw:0,kept:0},{raw:0,kept:0}]}
  ]);
  assert.deepEqual(result.appended,[["A","5",6],["B","12",2],["C","11",1]]);
  assert.match(result.mixed.error,/append mode/);
  assert.match(result.unknownMode.error,/append mode/);
  assert.deepEqual(result.boot.catalog[0].columns.map(([name]) => name), ['key "field"', "raw", "kept", "copies", "c0"]);
  assert.deepEqual(result.rows, [["A",5,null], ["A",5,null], ["A",5,null], ["B",12,"b"], ["C",11,"c"]]);
  assert.deepEqual(result.total, [[38]]);
  assert.deepEqual(result.distinct, [["A","5",null,"1","x"], ["B","12","b","1","y"], ["C","11","c","1","z"]]);
  assert.deepEqual(result.single, [["9",null]]);
  assert.deepEqual(result.labels, [["#A",'first, "part"\nnext'], ["#B",""], ["C",null]]);
  assert.deepEqual(result.both, [["A",""], ["A",null]]);
  assert.deepEqual(result.typedBoot.folderStats, [{name:"typed", raw:8, kept:5}]);
  assert.deepEqual(result.typedRows, [["A","5.00"], ["A","5.00"], ["A","5.00"], ["B","12.00"], ["C","11.00"]]);
  assert.deepEqual(result.restart.folderStats, result.typedBoot.folderStats);
  assert.deepEqual(result.again, result.typedRows);
  assert.match(result.mismatched.error, /changed.*bronze\.typed.*type of amount/);
  assert.match(result.renamed.error, /changed.*bronze\.logs.*missing key.*extra other.*changed\.csv/);
  assert.match(result.noFiles.error, /files.*bronze\.logs/);
  assert.match(result.unknown.error, /key column.*bronze\.keyed/);
  for (const failed of [result.conflict,result.within]) assert.match(failed.error, /conflict.*bronze\.keyed/i);
  for (const failed of [result.missing,result.blank]) assert.match(failed.error, /blank.*bronze\.keyed/i);
  assert.match(result.quotedBlank.error, /blank.*bronze\.codes/i);
  assert.match(result.emptyConflict.error, /conflict.*bronze\.empties/i);
  for (const failed of [result.short,result.long]) {
    assert.match(failed.error, /part\.csv.*bronze\.logs.*CSV/);
    assert.doesNotMatch(failed.error, /#A|#B|strict_mode/);
  }
  assert.deepEqual(result.bound.folderStats, [{name:"logs", raw:205, kept:205}]);
  assert.match(result.cast.error, /silver\.priced.*conversion/i);
});

test("dashboard tables reuse full typed Gold rows and fall back without truncating", {timeout:60000}, async t => {
  const page = await workerPage(t);
  const out = await page.evaluate(async () => {
    const binary = id => Uint8Array.from(atob(document.getElementById(id).textContent), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([binary("worker")], {type:"text/javascript"}));
    const worker = new Worker(url);
    const request = message => new Promise((resolve,reject) => {
      worker.onmessage = e => resolve(e.data);
      worker.onerror = e => reject(new Error(e.message));
      worker.postMessage(message);
    });
    const view = (name, sql, layer="gold") => ({name, sql, layer});
    const dash = (table, fields="count(*)", where="") =>
      request({op:"dashboard",sql:'SELECT ' + fields + '\nFROM "gold"."' + table + '" AS g' + where});
    try {
      const start = await request({op:"start",core:binary("core"),parquet:binary("parquet"),json:binary("json"),
        sources:[],views:[
          view("clock","SELECT current_timestamp AS observed","silver"),
          view("dated","SELECT * FROM silver.clock"),
          view("sampled","SELECT * FROM range(5) USING SAMPLE 1 ROWS"),
          view("bad","SELECT CAST(CASE WHEN i=999 THEN 'bad' ELSE '1' END AS INT) AS x FROM range(1000) n(i)"),
          view("sales",'SELECT i AS "café", i::DECIMAL(22,2) AS price FROM range(301) n(i)'),
          view("big","SELECT * FROM range(16385)"),
          view("edge","SELECT * FROM range(16384)"),
          view("wide","SELECT repeat('x', 2048) AS label FROM range(9000)"),
          view("fourth","SELECT '004' AS code"),
          view("fifth","SELECT '005' AS code"),
          view("nested","SELECT [1,2,3] AS items"),
          view("empty","SELECT 1 AS id WHERE false")
        ]});
      if (start.error) throw Error(start.error);
      const filtered = await dash("sales",'sum(g.price)', ' WHERE g."café" > 298');
      const all = await dash("sales",'max(g."café"), sum(g.price), \'"gold"."sales" AS g\'');
      const big = await dash("big");
      const edge = await dash("edge");
      const wide = await dash("wide");
      const empty = await dash("empty");
      const nested = await dash("nested");
      const volatile = [await dash("dated"), await dash("sampled")];
      const fourth = await dash("fourth", "g.code");
      const fifth = await dash("fifth", "g.code");
      const live = await request({op:"run",sql:"SELECT sum(price) FROM gold.sales"});
      const rebuilt = await dash("sales");
      const count = await dash("bad");
      const error = await dash("bad","sum(x)");
      const blocked = await request({op:"dashboard",sql:"SELECT * FROM temp.main.dv_gold_0"});
      return {filtered, all, big, edge, wide, empty, nested, fourth, fifth, volatile, count, error, blocked, live, rebuilt};
    } finally {
      worker.terminate();
      URL.revokeObjectURL(url);
    }
  });
  assert.deepEqual(out.filtered.materialization, {mode:"built",rows:301}, JSON.stringify(out.filtered));
  assert.deepEqual(out.filtered.rows, [["599.00"]]);
  assert.deepEqual(out.all.materialization, {mode:"reused",rows:301});
  assert.deepEqual(out.all.rows, [[300,"45150.00",'"gold"."sales" AS g']]);
  assert.deepEqual(out.all.depends, ["gold.sales"]);
  for (const reply of [out.big, out.wide, out.nested, out.fifth, out.count, ...out.volatile])
    assert.deepEqual(reply.materialization, {mode:"live"}, JSON.stringify(reply));
  assert.deepEqual(out.big.rows, [[16385]]);
  assert.deepEqual(out.edge.materialization, {mode:"built",rows:16384});
  assert.deepEqual(out.wide.rows, [[9000]]);
  assert.deepEqual(out.empty.materialization, {mode:"built",rows:0});
  assert.deepEqual(out.fourth.materialization, {mode:"built",rows:1});
  assert.deepEqual(out.fourth.rows, [["004"]]);
  assert.deepEqual(out.fifth.rows, [["005"]]);
  assert.deepEqual(out.count.rows, [[1000]]);
  assert.match(out.error.error, /conversion/i);
  assert.match(out.blocked.error, /catalog/i);
  assert.equal(out.live.materialization, undefined);
  assert.deepEqual(out.live.rows, [["45150.00"]]);
  assert.equal(out.rebuilt.materialization.mode, "built");
});

test("named Gold reuse reads full saved definitions, shares only eligible results and releases slots", {timeout:60000}, async t => {
  const page = await workerPage(t);
  const out = await page.evaluate(async () => {
    const binary = id => Uint8Array.from(atob(document.getElementById(id).textContent), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([binary("worker")], {type:"text/javascript"}));
    const worker = new Worker(url);
    const request = message => new Promise((resolve,reject) => {
      worker.onmessage = e => resolve(e.data);
      worker.onerror = e => reject(new Error(e.message));
      worker.postMessage(message);
    });
    const view = (name, sql, layer="gold") => ({name, sql, layer});
    const dash = (table, fields="count(*)", where="") =>
      request({op:"dashboard",sql:'SELECT ' + fields + '\nFROM "gold"."' + table + '" AS g' + where});
    const preview=(name,sample=false)=>request({op:"goldPreview",key:"gold."+name,sample});
    const toggle=(name,enabled)=>request({op:"reuse",key:"gold."+name,enabled});
    try{
      const start=await request({op:"start",core:binary("core"),parquet:binary("parquet"),json:binary("json"),
        sources:[],views:[
          view("daily","SELECT i AS id, i*2 AS n FROM range(301) t(i)"),
          view("other","SELECT 17 AS n"),
          view("big","SELECT * FROM range(16385)"),
          view("timed","SELECT current_timestamp AS observed")
        ].map(v=>({...v,reuse:true}))});
      if(start.error) throw Error(start.error);
      const first=await preview("daily");
      const other=await preview("other");
      await request({op:"dependencies",sql:"SELECT * FROM gold.daily"});
      const sample=await preview("daily",true);
      const sum=await dash("daily","sum(g.n)");
      await toggle("daily",false);
      const disabled=await preview("daily");
      await toggle("daily",true);
      const rebuild=await preview("daily");
      const kept=await preview("other");
      const big=await preview("big");
      const timed=await preview("timed");
      const live=await request({op:"run",sql:"SELECT sum(n) FROM gold.daily",interactive:true});
      const cleared=await preview("daily");
      const unknown=await toggle("missing",true);
      return {first,other,sample,sum,disabled,rebuild,kept,big,timed,live,cleared,unknown};
    }finally{worker.terminate();URL.revokeObjectURL(url);}
  });
  for(const key of ["first","other","sample","sum","rebuild","kept","big","timed","live","cleared"])
    assert.equal(out[key].error,undefined,key+" "+out[key].error);
  assert.equal(out.first.stats.total,301);
  assert.equal(out.first.rows.length,200);
  assert.deepEqual(out.sample.rows,out.first.rows.slice(0,5));
  assert.deepEqual(out.sum.rows,out.live.rows);
  assert.equal(Number(out.sum.rows[0][0]),90300);
  assert.match(out.disabled.error,/Enable reuse/);
  assert.match(out.unknown.error,/saved Gold/);
  assert.deepEqual(out.kept.rows,[[17]]);
  assert.deepEqual(out.cleared.rows,out.first.rows);
  for(const key of ["first","other","rebuild","cleared"]) assert.equal(out[key].materialization.mode,"built",key);
  for(const key of ["sample","sum","kept"]) assert.equal(out[key].materialization.mode,"reused",key);
  for(const key of ["big","timed"]) assert.equal(out[key].materialization.mode,"live",key);
  assert.equal(out.big.stats.total,16385);
});
