const {test, before, after} = require("node:test");
const assert = require("node:assert/strict");
const duckdb = require("@duckdb/duckdb-wasm/blocking");
let connection, silverSQL, goldSQL;

// Execute generated SQL with the same Wasm core as the browser. No fixtures
// on disk, DuckDB extensions, or external databases are needed here.
before(async () => {
  ({silverSQL, goldSQL} = await import("../src/transforms.js"));
  const mainModule = require.resolve("@duckdb/duckdb-wasm/dist/duckdb-base.wasm");
  const db = await duckdb.createDuckDB({base:{mainModule, mainWorker:""}},
    new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({maximumThreads:1, spill:false});
  connection = db.connect();
  connection.query([
    "SET autoinstall_known_extensions=false", "SET autoload_known_extensions=false",
    "SET enable_external_access=false", "SET lock_configuration=true",
    "CREATE SCHEMA bronze", "CREATE SCHEMA silver", "CREATE SCHEMA gold"
  ].join("; "));
});
after(() => connection?.close());

function view(layer, name, sql) {
  connection.query("CREATE VIEW " + layer + "." + name + " AS\n" + sql);
  const meta = connection.query("DESCRIBE " + layer + "." + name);
  const columns = meta.toArray().map(row => [row.column_name, row.column_type]);
  return {layer, name, columns};
}

function rows(sql) {
  const result = connection.query("SELECT COLUMNS(*)::VARCHAR FROM (\n" + sql + "\n)");
  return result.toArray().map(row => row.toJSON());
}

test("overlap and reordered headers keep 104, 91, and 78 distinct", () => {
  const first = view("bronze", "first_week", `SELECT * FROM (VALUES
    ('001', 'Mon', '30'), ('002', 'Tue', '25'), ('003', 'Thu', '13')
  ) t(ride_id, weekday, miles)`);
  const second = view("bronze", "second_week", `SELECT * FROM (VALUES
    ('Thu', '13', '003'), ('Sat', '10', '004'), ('Sun', '13', '005')
  ) t(weekday, miles, ride_id)`);
  const sql = silverSQL([first, second], {key:"ride_id", measure:"miles"});
  const silver = view("silver", "rides", sql);
  assert.deepEqual(rows(`SELECT count(*) AS n, sum(dv_value) AS raw,
    sum(DISTINCT dv_value) AS by_distance FROM silver.rides`),
    [{n:"6", raw:"104.000000", by_distance:"78.000000"}]);
  assert.deepEqual(rows(`SELECT ride_id, dv_source, dv_row, dv_status FROM silver.rides
    WHERE miles = '13' ORDER BY dv_source, dv_row`), [
    {ride_id:"003", dv_source:"bronze.first_week", dv_row:"3", dv_status:"accepted"},
    {ride_id:"003", dv_source:"bronze.second_week", dv_row:"1", dv_status:"repeat"},
    {ride_id:"005", dv_source:"bronze.second_week", dv_row:"3", dv_status:"accepted"}
  ]);
  const gold = goldSQL(silver, {operation:"sum", measure:"dv_value", checked:true});
  assert.match(gold, /WHERE dv_status = 'accepted'/);
  assert.deepEqual(rows(gold), [{total:"91.000000", valid_count:"5", invalid_count:"0"}]);
  assert.deepEqual(rows(goldSQL(silver, {operation:"count", checked:true})), [{row_count:"5"}]);
  assert.deepEqual(rows(goldSQL(silver, {operation:"count"})), [{row_count:"6"}]);
  assert.deepEqual(rows(goldSQL(silver, {operation:"count", group:"dv_source", checked:true})), [
    {dv_source:"bronze.first_week", row_count:"3"},
    {dv_source:"bronze.second_week", row_count:"2"}
  ]);
});

test("all conflicting copies stay out, including changes in a non-measure field", () => {
  const source = view("silver", "logs", `SELECT * FROM (VALUES
    ('a', '10', NULL), ('a', '10', NULL), ('a', '10', ''),
    ('b', '10', 'x'), ('b', '10.0', 'x'),
    ('c', NULL, 'x'), ('d', 'oops', 'y'), ('e', '', 'x'),
    (NULL, '3', 'z'), ('   ', '4', 'z'), (chr(9), '4', 'z'),
    ('f', '-2.5', NULL), ('f', '-2.5', NULL)
  ) t(id, amount, note)`);
  const sql = silverSQL([source], {key:"id", measure:"amount"});
  const records = rows(sql);
  assert.deepEqual(records.map(r => r.dv_status), [
    "conflict", "conflict", "conflict", "conflict", "conflict",
    "invalid_measure", "invalid_measure", "invalid_measure",
    "missing_key", "missing_key", "missing_key", "accepted", "repeat"
  ]);
  assert.equal(records[4].amount, "10.0");
  assert.equal(records[11].dv_value, "-2.500000");
});

test("invalid decimals stay null and a group with no valid measures has no sum", () => {
  const source = view("bronze", "precision_rows", `SELECT * FROM (VALUES
    ('a', '123456789012345678.123456'), ('a', '0.0000010'), ('a', '0'),
    ('b', '1.1234567'), ('b', '1e-10'), ('b', '1234567890123456789'), ('b', NULL)
  ) t(bucket, amount)`);
  const opts = {measure:"amount", group:"bucket"};
  assert.deepEqual(rows(goldSQL(source, {...opts, operation:"sum"})), [
    {bucket:"a", total:"123456789012345678.123457", valid_count:"3", invalid_count:"0"},
    {bucket:"b", total:null, valid_count:"0", invalid_count:"4"}
  ]);
  assert.deepEqual(rows(goldSQL(source, {...opts, operation:"count"})), [
    {bucket:"a", row_count:"3", valid_count:"3", invalid_count:"0"},
    {bucket:"b", row_count:"4", valid_count:"0", invalid_count:"4"}
  ]);
});

test("quotes unusual fields, avoids group label collisions, ignores an unrelated status", () => {
  const table = view("silver", "labels", `SELECT * FROM (VALUES
    ('α','1','A','other'), ('β','2','A','other'), ('γ','bad','B','other')
  ) t("key;--", "size ""inches""", "average", dv_status)`);
  const sql = goldSQL(table, {operation:"avg", measure:'size "inches"', group:"average"});
  assert.deepEqual(rows(sql), [
    {group_value:"A", average:"1.5", valid_count:"2", invalid_count:"0"},
    {group_value:"B", average:null, valid_count:"0", invalid_count:"1"}
  ]);
  const renamed = view("bronze", "quoted", "SELECT * EXCLUDE(dv_status) FROM silver.labels");
  const checked = silverSQL([renamed], {key:"key;--", measure:'size "inches"'});
  assert.deepEqual(rows(checked).map(r => r.dv_status), ["accepted", "accepted", "invalid_measure"]);
});

test("rejects invalid aliases, incompatible inputs, reserved columns, and unknown options", () => {
  const base = {layer:"bronze", name:"t", columns:[["id","VARCHAR"], ["n","INTEGER"]]};
  const opts = {key:"id", measure:"n"};
  const pair = changes => silverSQL([base, {...base, name:"other", ...changes}], opts);
  assert.throws(() => silverSQL([], opts), /source/);
  assert.throws(() => pair({name:"t"}), /once/);
  assert.throws(() => pair({name:"x'y"}), /catalog/);
  assert.throws(() => pair({layer:"gold"}), /Bronze or Silver/);
  assert.throws(() => pair({columns:[["id","VARCHAR"]]}), /same column/);
  assert.throws(() => pair({columns:[["id","INTEGER"], ["n","INTEGER"]]}), /same column/);
  assert.throws(() => silverSQL([{...base, columns:[...base.columns, ["DV_Key","VARCHAR"]]}], opts), /Rename/);
  assert.throws(() => silverSQL([base], {key:"n", measure:"n"}), /different/);
  assert.throws(() => goldSQL(base, {operation:"sum"}), /measure/);
  assert.throws(() => goldSQL(base, {operation:"count", group:"missing"}), /group/);
  assert.throws(() => goldSQL(base, {operation:"sum(n)"}), /Choose/);
});
