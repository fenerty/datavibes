const {test, before, after} = require("node:test");
const assert = require("node:assert/strict");
const duckdb = require("@duckdb/duckdb-wasm/blocking");
const {dashboardSQL, numeric, optionsSQL} = require("../src/dashboard-sql.js");

let connection, sales;
const counter = {kind:"counter", op:"count", measure:null, group:null, sort:"value", limit:1};
const chart = {...counter, kind:"bar", op:"sum", measure:"value", group:"label"};
const table = {...counter, kind:"table"};

before(async () => {
  const mainModule = require.resolve("@duckdb/duckdb-wasm/dist/duckdb-base.wasm");
  const db = await duckdb.createDuckDB({base:{mainModule, mainWorker:""}},
    new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({maximumThreads:1, spill:false});
  connection = db.connect();
  connection.query([
    "SET autoinstall_known_extensions=false", "SET autoload_known_extensions=false",
    "SET enable_external_access=false", "SET lock_configuration=true", "CREATE SCHEMA gold"
  ].join("; "));
  // The source uses both chart output names as column names.
  sales = view("sales", `SELECT * FROM (VALUES
    (2, 30.00, 'O''Brien; blue'), (2, 0.00, 'O''Brien; blue'),
    (10, 30.00, NULL), (20, NULL, 'NULL'), (NULL, 1.00, '')
  ) AS t(label, value, "item ""name""")`);
});
after(() => connection?.close());

function columns(sql) {
  return connection.query("DESCRIBE SELECT * FROM (" + sql + ")").toArray()
    .map(row => [row.column_name, row.column_type]);
}

function view(name, sql) {
  connection.query("CREATE VIEW gold." + name + " AS " + sql);
  return {name, layer:"gold", columns:columns("SELECT * FROM gold." + name)};
}

function rows(sql) {
  // Match the worker's text projection to retain exact numeric values.
  const data = connection.query("SELECT COLUMNS(*)::VARCHAR FROM (\n" + sql + "\n)");
  return Array.from({length:data.numRows}, (_, r) =>
    Array.from({length:data.numCols}, (_, c) => data.getChildAt(c).get(r)));
}

test("numeric measures include unsigned and decimal scalars, excluding nested types", () => {
  for (const type of ["TINYINT", "USMALLINT", "INTEGER", "UINTEGER", "BIGINT", "UBIGINT",
    "HUGEINT", "UHUGEINT", "BIGNUM", "DECIMAL(38,6)", "FLOAT", "DOUBLE"])
    assert.equal(numeric(type), true, type);
  for (const type of ["VARCHAR", "DATE", "INTERVAL", "BOOLEAN", "INTEGER[]", "DECIMAL(18,2)[]",
    "INTEGER[3]", "STRUCT(x INTEGER)", "INTEGER EXTRA", "", null, 12])
    assert.equal(numeric(type), false, String(type));
});

test("counters aggregate Gold rows and preserve empty results and decimals", () => {
  for (const [op, measure, expected] of [
    ["count", null, "5"], ["count", "value", "5"], ["distinct", 'item "name"', "3"],
    ["sum", "value", "61.00"], ["avg", "value", "15.25"], ["min", "value", "0.00"], ["max", "value", "30.00"]
  ]) {
    const sql = dashboardSQL(sales, {...counter, op, measure});
    assert.deepEqual(rows(sql), [[expected]], op);
  }
  const none = [{column:"label", value:"77"}];
  assert.deepEqual(rows(dashboardSQL(sales, counter, none)), [["0"]]);
  assert.deepEqual(rows(dashboardSQL(sales, {...counter, op:"sum", measure:"value"}, none)), [[null]]);
});

test("tables and views in arbitrary schemas use quoted names and keep private SQL separate",()=>{
  for(const [layer,kind] of [["silver","view"],["select","table"],["dataset","table"]]){
    const ref='"'+layer+'"."order"';
    const sql="SELECT 2 AS label, 7 AS value";
    connection.query('CREATE SCHEMA "'+layer+'"; CREATE '+kind+' '+ref+' AS '+sql);
    const t={layer,kind,name:"order",columns:columns(sql)};
    for(const item of layer==="dataset"?[t,{...t,layer:"catalog:dataset"}]:[t]){
      const query=dashboardSQL(item,chart);
      assert.ok(query.includes("FROM "+ref+" AS g"));
      assert.deepEqual(rows(query),[["2","7"]]);
      assert.deepEqual(rows(optionsSQL(item,"label")),[["2"]]);
    }
  }
  const sql='SELECT label, value * 2 AS value FROM "dataset"."order"';
  const dataset={layer:"dataset",name:"order",sql,columns:columns(sql)};
  assert.deepEqual(rows(dashboardSQL(dataset,chart)),[["2","14"]]);
});

test("grouped charts sort by value or typed group and keep nullable labels", () => {
  const a = ["2","30.00"], b = ["10","30.00"], c = ["20",null], d = [null,"1.00"];
  const ranked = dashboardSQL(sales, chart);
  assert.deepEqual(columns(ranked), [["label","VARCHAR"], ["value","DECIMAL(38,2)"]]);
  assert.deepEqual(rows(ranked), [a,b,d,c]);
  assert.deepEqual(rows(dashboardSQL(sales, {...chart, sort:"label"})), [a,b,c,d]);
  assert.deepEqual(rows(dashboardSQL(sales, {...chart, kind:"line", sort:"recent"})), [c,b,a,d]);
  assert.deepEqual(rows(optionsSQL(sales, "label")), [["2"],["10"],["20"],[null]]);
  const groupedCount = {...chart, op:"count", measure:null, group:"value"};
  assert.deepEqual(rows(dashboardSQL(sales, groupedCount)), [["30.00","2"],["0.00","1"],["1.00","1"],[null,"1"]]);
});

test("filters match exact displayed text and distinguish NULL, literal NULL, and empty text", () => {
  const item = 'item "name"';
  const filter = value => [{column:item, value}];
  assert.deepEqual(rows(dashboardSQL(sales, chart, filter(null))), [["10","30.00"]]);
  assert.deepEqual(rows(dashboardSQL(sales, chart, filter("NULL"))), [["20",null]]);
  assert.deepEqual(rows(dashboardSQL(sales, chart, filter(""))), [[null,"1.00"]]);
  assert.deepEqual(rows(dashboardSQL(sales, counter, filter("o'Brien; blue"))), [["0"]]);
  const both = [...filter("O'Brien; blue"), {column:"value", value:"30.00"}];
  assert.deepEqual(rows(dashboardSQL(sales, table, both)), [["2","30.00","O'Brien; blue"]]);
  assert.deepEqual(rows(optionsSQL(sales, item)), [[""],["NULL"],["O'Brien; blue"],[null]]);
});

test("choices union matching scopes in one query and exclude the picker on every binding",()=>{
  const {choiceScopes,activeFilters}=require("../src/dashboard-layout.js");
  const source="gold.sales",other="gold.orders";
  const picker={source:other,column:"id",mappings:[{source,column:"label"}]};
  const name={source,column:'item "name"',targets:[0,2]},value={source,column:"value",targets:[1]};
  const board={widgets:[{source},{source},{source},{source:other}],filters:[picker,name,value]};
  const active=activeFilters(board,[{...picker,value:"20"},{...name,value:["O'Brien; blue",null]},{...value,value:"1.00"}]);
  const scope=()=>choiceScopes(board,picker,picker.mappings[0],active);
  assert.deepEqual(choiceScopes(board,picker,picker,active),[]);
  assert.equal(scope().length,2);
  const sql=optionsSQL(sales,"label",true,scope());
  assert.deepEqual(rows(sql),[[null],["2"],["10"]]);
  assert.equal(sql.match(/FROM/g).length,1);
  picker.targets=[0,3];
  assert.deepEqual(rows(optionsSQL(sales,"label",true,scope())),[["2"],["10"]]);
  board.widgets.push({source});
  delete picker.targets;
  assert.deepEqual(scope(),[]); // An unfiltered target admits the full domain.
});

test("fixed filters intersect shared choices before grouping and include the last calendar day",()=>{
  const column='item "name"';
  const fixed={...chart,fixedFilter:{column,value:["O'Brien; blue",null]}};
  assert.deepEqual(rows(dashboardSQL(sales,fixed)),[["2","30.00"],["10","30.00"]]);
  assert.deepEqual(rows(dashboardSQL(sales,fixed,[{column,value:null}])),[["10","30.00"]]);
  assert.deepEqual(rows(dashboardSQL(sales,fixed,[{column,value:"NULL"}])),[]);
  assert.deepEqual(rows(dashboardSQL(sales,fixed,[{column:"value",value:"0.00"}])),[["2","0.00"]]);
  const sql="SELECT TIMESTAMP '2024-02-29 23:59:59' + i * INTERVAL '1 second' AS stamp FROM range(3) r(i)";
  const dataset={layer:"dataset",name:"events",sql,columns:columns(sql)};
  const value={from:"2024-02-29",to:"2024-02-29"};
  assert.deepEqual(rows(dashboardSQL(dataset,{...counter,fixedFilter:{column:"stamp",value}})),[["1"]]);
  assert.throws(()=>dashboardSQL(sales,{...counter,fixedFilter:{column,value}}),/date or timestamp/);
});

test("selecting floating zero includes both signs grouped into the same chart mark", () => {
  const readings = view("signed_zero", `SELECT x::DOUBLE AS precise, y::FLOAT AS single, x AS raw
    FROM (VALUES ('0.0','-0.0'), ('-0.0','0.0'), ('-2.5','-2.5'), (NULL,NULL)) t(x,y)`);
  for (const group of ["precise", "single"]) {
    const plot = {...chart, group, measure:null, op:"count", sort:"label"};
    const choices = rows(optionsSQL(readings, group));
    assert.deepEqual(choices, [["-2.5"],["0.0"],[null]]);
    assert.deepEqual(rows(dashboardSQL(readings, plot)), [["-2.5","1"],["0.0","2"],[null,"1"]]);
    const filter = [{column:group, value:choices[1][0]}];
    assert.deepEqual(rows(dashboardSQL(readings, counter, filter)), [["2"]]);
    assert.deepEqual(rows(dashboardSQL(readings, plot, filter)), [["0.0","2"]]);
  }
  assert.deepEqual(rows(dashboardSQL(readings, counter, [{column:"raw", value:"0.0"}])), [["1"]]);
});

test("pivot and two-series charts aggregate the full source, scatter keeps filtered row pairs", () => {
  const daily=view("daily",`SELECT i % 3 AS x, (i * .25)::DECIMAL(10,2) AS cost,
    CASE WHEN i%4=0 THEN NULL ELSE i%2 END AS zone, (i%2)::INT AS "day"
    FROM range(300) t(i)`);
  const pivot={...chart,kind:"pivot",group:"zone",split:"day",measure:"cost",sort:"label",limit:1};
  assert.deepEqual(rows(dashboardSQL(daily,pivot)),rows(
    "SELECT zone, day, SUM(cost) FROM gold.daily GROUP BY zone, day ORDER BY zone NULLS LAST, day"));
  const plot={...chart,group:"zone",measure:"cost",secondMeasure:"x",sort:"label"};
  for (const op of ["sum","avg","min","max"]) {
    assert.deepEqual(rows(dashboardSQL(daily,{...plot,op})),rows(
      `SELECT zone, ${op}(cost), ${op}(x) FROM gold.daily GROUP BY zone ORDER BY zone NULLS LAST`));
  }
  const scatter={...chart,kind:"scatter",op:"count",group:"zone",measure:"cost",sort:"label"};
  assert.deepEqual(rows(dashboardSQL(daily,scatter,[{column:"x",value:"2"}])),rows(
    "SELECT zone, cost FROM gold.daily WHERE zone IS NOT NULL AND x=2 ORDER BY zone, cost"));
  for (const invalid of [{...plot,secondMeasure:"cost"},{...plot,secondMeasure:"missing"},
    {...plot,op:"count"},{...pivot,split:"zone"},{...scatter,measure:"zone"},{...scatter,kind:"text"}])
    assert.throws(()=>dashboardSQL(daily,invalid));
});

test("tables preserve Gold data types, project up to 150 fields, and sort on a later column", () => {
  const fields = Array.from({length:150}, (_, i) => "i + " + i + " AS c" + i);
  const wide = view("wide", "SELECT " + fields.join(", ") + ", i AS ordering FROM range(3) t(i)");
  const sorted = sort => dashboardSQL(wide, {...table, group:"ordering", sort});
  assert.deepEqual(columns(sorted("value")), wide.columns.slice(0,150));
  assert.deepEqual(rows(sorted("value")).map(row => row[0]), ["2","1","0"]);
  assert.deepEqual(rows(sorted("recent")).map(row => row[0]), ["2","1","0"]);
  assert.deepEqual(rows(sorted("label")).map(row => row[0]), ["0","1","2"]);
  assert.doesNotMatch(dashboardSQL(sales, table), /ORDER BY/i);
  assert.deepEqual(columns(dashboardSQL(sales, table)), sales.columns);
});

test("the same queries see new Gold records beyond preview and widget limits", () => {
  connection.query("CREATE TABLE readings AS SELECT i, 1 AS n FROM range(250) t(i)");
  const history = view("history", "SELECT * FROM readings");
  const sql = dashboardSQL(history, {...chart, measure:"n", group:"i"});
  const choices = optionsSQL(history, "i");
  const details = dashboardSQL(history, table);
  for (const query of [sql, choices, details]) {
    assert.doesNotMatch(query, /\bLIMIT\b/i);
    assert.equal(rows(query).length, 250);
  }
  connection.query("INSERT INTO readings VALUES (249, 2), (250, 2)");
  assert.deepEqual(rows(sql).slice(0,2), [["249","3"],["250","2"]]);
  assert.equal(rows(choices).length, 251);
  assert.equal(rows(details).length, 252);
  assert.deepEqual(rows(dashboardSQL(history, counter, [{column:"i", value:"249"}])), [["2"]]);
});

test("reject invalid sources, fields, filters, operations, sorts, and display limits", () => {
  for (const source of [{...sales, layer:"session",kind:"view"}, {...sales,layer:"python",kind:"table"},
    {...sales,layer:"dataset"}, {...sales,layer:"sales",kind:"temporary"}, {...sales, name:"not a table"}, {...sales, columns:[]}]) {
    assert.throws(() => dashboardSQL(source, chart));
    assert.throws(() => optionsSQL(source, "label"));
  }
  assert.throws(() => optionsSQL(sales, "unknown"));
  for (const overrides of [{kind:"pie"}, {op:"median"}, {group:"unknown"}, {group:null}, {measure:null},
    {measure:"unknown"}, {op:"distinct", measure:null}, {sort:"custom"}, {limit:0}, {limit:101}, {limit:1.5}])
    assert.throws(() => dashboardSQL(sales, {...chart, ...overrides}));
  for (const op of ["sum", "avg", "min", "max"])
    assert.throws(() => dashboardSQL(sales, {...chart, op, measure:'item "name"'}), /numeric/);
  for (const filters of [null, [null], [{column:"unknown", value:null}], [{column:"value", value:123}],
    [{column:"label", value:"bad\0text"}], [{column:"label", value:"x".repeat(16000)}]])
    assert.throws(() => dashboardSQL(sales, chart, filters));
});

test("a second native group outside the display limit cannot widen a saved export",async()=>{
  const {buildSnapshot}=require("../src/export-queries.js");
  const data=view("mixed_keys",
    "SELECT CAST(42 AS UNION(num INTEGER, str VARCHAR)) AS label, 10 AS value "+
    "UNION ALL SELECT CAST('42' AS UNION(num INTEGER, str VARCHAR)), 7");
  const source="gold.mixed_keys";
  const layout={source,width:"half",color:"blue",title:"Summary"};
  const board={widgets:[{...chart,...layout,limit:1},{...counter,...layout}]};
  const context={board,table:()=>data};
  const execute=sql=>({sql,rows:rows(sql),more:false});
  const run=async queries=>new Map(queries.map(sql=>[sql,execute(sql)]));
  const compute=settings=>{
    const answers=board.widgets.map(w=>execute(dashboardSQL(data,w,settings.filters)));
    return buildSnapshot(context,settings,answers,run);
  };
  const settings={title:"Totals",widgets:[{index:0,title:"Groups"},{index:1,title:"Count"}],
    driver:0,groups:["42"],filters:[]};
  assert.deepEqual(rows(dashboardSQL(data,board.widgets[0])),[["42","10"],["42","7"]]);
  await assert.rejects(compute(settings),/exact match/);
  await assert.rejects(compute({...settings,driver:null,groups:[],
    filters:[{source,column:"label",value:"42"}]}),/exact match/);
});
