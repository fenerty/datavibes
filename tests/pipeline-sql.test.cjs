const {test, before, after} = require("node:test");
const assert = require("node:assert/strict");
const duckdb = require("@duckdb/duckdb-wasm/blocking");
const {sourceSQL, prepareSQL, summarySQL} = require("../src/pipeline-sql.js");

let connection;
before(async () => {
  const mainModule = require.resolve("@duckdb/duckdb-wasm/dist/duckdb-base.wasm");
  const db = await duckdb.createDuckDB({base:{mainModule, mainWorker:""}},
    new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({maximumThreads:1, spill:false});
  connection = db.connect();
  connection.query([
    "SET autoinstall_known_extensions=false", "SET autoload_known_extensions=false",
    "SET enable_external_access=false", "SET lock_configuration=true",
    "CREATE SCHEMA bronze", "CREATE SCHEMA silver"
  ].join("; "));
});
after(() => connection?.close());

function columns(sql) {
  return connection.query("DESCRIBE SELECT * FROM (\n" + sql + "\n)").toArray()
    .map(row => [row.column_name, row.column_type]);
}
function view(name, sql, layer = "bronze") {
  connection.query("CREATE VIEW " + layer + "." + name + " AS\n" + sql);
  return {layer, name, columns:columns(sql)};
}
function records(sql) {
  return connection.query("SELECT COLUMNS(*)::VARCHAR FROM (\n" + sql + "\n)").toArray()
    .map(row => row.toJSON());
}

test("append checks originals before projecting and keeps a source for every row", () => {
  const old = view("old", `SELECT * FROM (VALUES
    ('001',' 12.50 ','east'), ('002','4','east'), ('003','bad','west')
  ) t(id,amount,branch)`);
  const next = view("next", `SELECT * FROM (VALUES
    ('east','001',' 12.50 '), ('west','002','4'), ('east','', '20')
  ) t(branch,id,amount)`);
  const sql = sourceSQL([old, next], {mode:"append"});
  const prepare = prepareSQL(sql, columns(sql), {
    columns:[{name:"id", as:"code"}, {name:"amount", type:"number"}, {name:"branch", keep:false}],
    dedup:{key:"id", measure:"amount"}, provenance:true
  });
  // Different branches remain a conflict even though that field was dropped.
  const checked = view("checked", prepare, "silver");
  assert.deepEqual(checked.columns.map(([name]) => name),
    ["code", "amount", "dv_source", "dv_row", "dv_value", "dv_status"]);
  const rows = records(prepare);
  assert.deepEqual(rows.map(r => r.dv_status), [
    "accepted", "conflict", "missing_key", "repeat", "conflict", "invalid_measure"
  ]);
  assert.deepEqual(rows.filter(r => r.code === "001").map(r => [r.dv_source, r.dv_row, r.amount]),
    [["bronze.next", "1", "12.500000"], ["bronze.old", "1", "12.500000"]]);
  assert.deepEqual(records(summarySQL(checked, {operation:"sum", measure:"amount", checked:true})),
    [{total:"12.500000", valid_count:"1", invalid_count:"0"}]);
  // A custom query's column named dv_input is ordinary data.
  const custom = prepareSQL(sql, columns(sql), {dedup:{key:"id", measure:"amount"}});
  assert.ok(records(custom).filter(r => r.id === "001").every(r => r.dv_status === "conflict"));
  const filtered = prepareSQL(sql, columns(sql), {
    columns:[{name:"id"}], filter:{name:"branch", op:"eq", value:"east"},
    dedup:{key:"id", measure:"amount"}, provenance:true
  });
  const east = records(filtered);
  assert.equal(east.length, 4);
  assert.equal(east.find(r => r.id === "002").dv_status, "accepted");
});

test("joins retain multiple matches, unmatched rows, and both sides of name collisions", () => {
  const left = view("sales", "SELECT * FROM (VALUES ('001'), ('1'), (NULL)) t(id)");
  const right = view("items", "SELECT * FROM (VALUES (1, 'x'), (1, 'y')) t(id, right_id)");
  const query = mode => sourceSQL([left, right], {mode, leftKey:"id", rightKey:"id"});
  const matches = records(query("inner") + " ORDER BY right_id");
  assert.deepEqual(matches, [
    {id:"1", right_id_2:"1", right_id:"x"},
    {id:"1", right_id_2:"1", right_id:"y"}
  ]);
  const joined = records(query("left"));
  assert.equal(joined.length, 4);
  assert.equal(joined.find(r => r.id === "001").right_id, null);
  assert.equal(joined.find(r => r.id === null).right_id, null);
});

test("ordinary preparation preserves exact types, trims, and never rounds an invalid conversion", () => {
  const s = view("raw", `SELECT * FROM (VALUES
    (1, '  abc ', '123456789012345678.123456', '9007199254740993', '2026-02-28', '2026-02-28 02:03:04'),
    (2, '  xyz ', '0.0000001', '3.9', '2026-02-29', 'oops')
  ) t(id, label, amount, n, d, ts)`);
  const sql = sourceSQL([s], {mode:"single"});
  const prepared = prepareSQL(sql + ";\n", s.columns, {
    columns:[{name:"id", type:"text"}, {name:"label", as:'a "label"', type:"trim"},
      {name:"amount", type:"number"}, {name:"n", type:"integer"},
      {name:"d", type:"date"}, {name:"ts", type:"timestamp"}]
  });
  assert.deepEqual(columns(prepared).map(c => c[1]),
    ["VARCHAR", "VARCHAR", "DECIMAL(24,6)", "BIGINT", "DATE", "TIMESTAMP"]);
  assert.deepEqual(records(prepared + " ORDER BY id"), [
    {id:"1", 'a "label"':"abc", amount:"123456789012345678.123456", n:"9007199254740993",
      d:"2026-02-28", ts:"2026-02-28 02:03:04"},
    {id:"2", 'a "label"':"xyz", amount:null, n:null, d:null, ts:null}
  ]);
});

test("filters use original columns and compare numbers numerically and quoted text literally", () => {
  const sql = `WITH values_list AS (SELECT * FROM (VALUES
    (1, '2'), (2, '10'), (3, 'O''Brien%'), (4, NULL), (5, ' '), (6, 'oops')
  ) t(id,"a""b")) SELECT * FROM values_list -- last line`;
  const cols = columns(sql);
  const ids = (op, value) => records(prepareSQL(sql, cols, {
    columns:[{name:"id", as:"record"}], filter:{name:'a"b', op, value}
  }) + " ORDER BY record").map(r => r.record);
  assert.deepEqual(ids("eq", "O'Brien%"), ["3"]);
  assert.deepEqual(ids("neq", "O'Brien%"), ["1", "2", "5", "6"]);
  assert.deepEqual(ids("contains", "'Brien%"), ["3"]);
  assert.deepEqual(ids("blank"), ["4", "5"]);
  assert.deepEqual(ids("present"), ["1", "2", "3", "6"]);
  assert.deepEqual(ids("gt", 2), ["2"]);
  assert.deepEqual(ids("gte", "2"), ["1", "2"]);
  assert.deepEqual(ids("lt", "10"), ["1"]);
  assert.deepEqual(ids("lte", "2"), ["1"]);
  assert.throws(() => ids("lt", "0.0000001"), /decimal/);
});

test("periods retain invalid dates in a NULL group and report invalid measures", () => {
  const s = view("daily", `SELECT * FROM (VALUES
    ('2025-01-02', '2'), ('2025-01-30', '9'), ('2025-02-03', 'bad'), ('?', '4')
  ) t(played, score)`);
  const result = (operation, period) => records(summarySQL(s, {
    group:"played", period, operation, measure:operation === "count" ? "" : "score"
  }));
  assert.deepEqual(result("min", "month"), [
    {played:"2025-01-01", minimum:"2.000000", valid_count:"2", invalid_count:"0"},
    {played:"2025-02-01", minimum:null, valid_count:"0", invalid_count:"1"},
    {played:null, minimum:"4.000000", valid_count:"1", invalid_count:"0"}
  ]);
  assert.deepEqual(result("max", "year")[0],
    {played:"2025-01-01", maximum:"9.000000", valid_count:"2", invalid_count:"1"});
  assert.equal(result("count", "day").length, 4);
  assert.equal(result("count", "year")[0].row_count, "3");
});

test("reject invalid modes, key choices, output names, and ambiguous append metadata", () => {
  const a = {layer:"bronze", name:"a", columns:[["id","VARCHAR"],["n","INTEGER"]]};
  const b = {...a, name:"b", columns:[["id","VARCHAR"],["n","VARCHAR"]]};
  const prepare = options => prepareSQL("SELECT * FROM bronze.a", a.columns, options);
  assert.throws(() => sourceSQL([a, b], {mode:"append"}), /same column/);
  assert.throws(() => sourceSQL([a, a], {mode:"append"}), /only once/);
  assert.throws(() => sourceSQL([{...a, columns:[["DV_INPUT","VARCHAR"]]}, b], {mode:"append"}), /Rename/);
  assert.throws(() => sourceSQL([a], {mode:"cross"}), /combine/);
  assert.throws(() => sourceSQL([a, b], {mode:"inner", leftKey:"none", rightKey:"id"}), /matching/);
  assert.throws(() => prepare({columns:[{name:"id", type:"unknown"}]}), /conversion/);
  assert.throws(() => prepare({columns:[{name:"id"}, {name:"n", as:"ID"}]}), /different/);
  assert.throws(() => prepare({columns:[]}), /Keep/);
  assert.throws(() => prepare({provenance:true}), /append/);
  assert.throws(() => prepare({dedup:{key:"id", measure:"id"}}), /different/);
  assert.throws(() => summarySQL(a, {period:"year", operation:"count"}), /date column/);
  assert.throws(() => summarySQL(a, {period:"other", group:"id", operation:"count"}), /period/);
});

test("two join keys, filters and grouping match independent SQL for every row beyond the preview",()=>{
  const sales=view("lines",`SELECT i AS line, (i % 9)::VARCHAR AS code,
    IF(i%13=0,NULL,IF(i%2=0,'E','W')) AS "s""ite",
    IF(i%3=0,'2026-01-10','2026-02-03') AS opened, (i%20)::VARCHAR AS price
    FROM range(260) AS t(i)
    UNION ALL SELECT 260,'01','E','2026-02-02','10'`);
  const returns=view("returns",`SELECT * FROM (VALUES
    (1,'E','3'),(1,'E','4'),(1,'W','1'),(2,'W','bad'),(0,NULL,'3')
    ) t(ref,site,refund)`);
  const keys={leftKey:"code",rightKey:"ref",leftKey2:'s"ite',rightKey2:"site"};
  for(const mode of ["left","inner"]) {
    const comparison='l.code = r.ref::VARCHAR AND l."s""ite" = r.site';
    const pairs=sourceSQL([sales,returns],{mode,...keys});
    const truth=`SELECT l.*,r.* FROM bronze.lines l ${mode} JOIN bronze.returns r ON ${comparison}`;
    const full=sql=>records(sql+" ORDER BY line, refund");
    assert.deepEqual(full(pairs),full(truth));
    const totals=sourceSQL([sales,returns],{mode,...keys,rightSum:"refund"});
    const baseline=`SELECT l.*, r.total AS refund_total, coalesce(r.n,0) AS right_matches,
        coalesce(r.invalid,0) AS invalid_amounts
      FROM bronze.lines l ${mode} JOIN (
        SELECT ref,site,sum(try_cast(refund AS DECIMAL(24,6))) AS total, count(*) AS n,
          count(*) FILTER (WHERE refund='bad') AS invalid
        FROM bronze.returns GROUP BY ref,site
      ) r ON ${comparison}`;
    assert.deepEqual(records(totals+" ORDER BY line"),records(baseline+" ORDER BY line"));
    if(mode==="inner") continue;
    for(const logic of ["and","or"]) {
      const options={filter:{name:"price",op:"gte",value:"7"},logic,
        filter2:{name:'s"ite',op:"eq",value:"E"},columns:[{name:"opened"},{name:'s"ite',as:"store"},{name:"price",as:"cost"}]};
      const prepared=prepareSQL(totals,columns(totals),options);
      const table=view("by_"+logic,prepared,"silver");
      const expected=`SELECT opened,"s""ite" AS store,price AS cost FROM bronze.lines
        WHERE price::INTEGER >= 7 ${logic} "s""ite" = 'E'`;
      assert.deepEqual(records(prepared+" ORDER BY 1, 2, 3"),records(expected+" ORDER BY 1, 2, 3"));
      const group={group:"opened",period:"month",group2:"store"};
      const counts=`SELECT date_trunc('month', opened::DATE)::DATE AS opened, store, count(*) AS row_count
        FROM (${expected}) GROUP BY 1,2 ORDER BY 1,2`;
      assert.deepEqual(records(summarySQL(table,{...group,operation:"count"})),records(counts));
      const sums=`SELECT date_trunc('month', opened::DATE)::DATE AS opened, store,
        sum(cost::DECIMAL(24,6)) AS total, count(*) AS valid_count, 0 AS invalid_count
        FROM (${expected}) GROUP BY 1,2 ORDER BY 1,2`;
      assert.deepEqual(records(summarySQL(table,{...group,operation:"sum",measure:"cost"})),records(sums));
    }
  }
});

test("secondary settings validate names, avoid aggregate collisions and keep filter values literal",()=>{
  const table=view("aliases",`SELECT 'A' AS total,'B' AS group_value,'C' AS row_count, 'O''Brien' AS value`);
  const settings={operation:"count",group:"total",group2:"group_value"};
  assert.deepEqual(records(summarySQL(table,settings)),[{group_value_2:"A",group_value:"B",row_count:"1"}]);
  assert.deepEqual(records(summarySQL(table,{...settings,group2:"row_count"})),
    [{group_value:"A",group_value_2:"C",row_count:"1"}]);
  for(const edit of [{group:""},{group2:"bad"},{group2:"total"}])
    assert.throws(()=>summarySQL(table,{...settings,...edit}),/second group/);
  const join={mode:"left",leftKey:"total",rightKey:"total",leftKey2:"value",rightKey2:"value"};
  for(const edit of [{leftKey2:undefined},{rightKey2:"x"},{leftKey2:"total"},{rightSum:"value"}])
    assert.throws(()=>sourceSQL([table,table],{...join,...edit}),/Choose/);
  const filter={name:"total",op:"present"};
  const filter2={name:"value",op:"eq",value:"O'Brien"};
  const prepare=opts=>prepareSQL("SELECT * FROM bronze.aliases",table.columns,{filter,filter2,logic:"and",...opts});
  assert.equal(records(prepare({})).length,1);
  assert.equal(records(prepare({filter2:{...filter2,value:"' OR true --"}})).length,0);
  for(const edit of [{logic:"AND TRUE --"},{filter:null},{filter2:null},{filter2:{...filter2,name:"no"}}])
    assert.throws(()=>prepare(edit),/Choose/);
});
