const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {withSession} = require("../cli/runner.cjs");
const {sourceSQL, prepareSQL, summarySQL} = require("../src/pipeline-sql.js");
const {createColumnTracer} = require("../src/column-lineage.js");

function origins(...names) {
  const inputs = names.map(name => {
    const [layer, table, ...column] = name.split(".");
    return {table:layer + "." + table, column:column.join(".")};
  });
  return {inputs, complete:true};
}

test("saved SQL traces projected values across aliases, joins, CTEs and grouped measures", {timeout:90000}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dv-lineage-"));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const sources = ["sales","refunds"].map(name => ({name, format:"csv", path:path.join(dir, name + ".csv")}));
  fs.writeFileSync(sources[0].path, "id,Amount,store.name\n001,15,a\n002,12,a\n");
  fs.writeFileSync(sources[1].path, "store.name,id,Amount\na,002,2\n");
  const columns = ["id","Amount","store.name"].map(name => [name, "VARCHAR"]);
  const tables = sources.map(({name},i) => ({
    layer:"bronze", name, columns:i ? [columns[2], columns[0], columns[1]] : columns
  }));
  const appended = sourceSQL(tables, {mode:"append"});
  const joined = sourceSQL(tables, {mode:"left", leftKey:"id", rightKey:"id"});
  const views = [
    {layer:"silver", name:"net", sql:`
      WITH credits(receipt, usd) AS (
        SELECT id, sum(Amount::DECIMAL(12,2)) FROM bronze.refunds GROUP BY id
      )
      SELECT s."store.name" AS store, s.amount::DECIMAL(12,2) - coalesce(c.usd, 0) AS net,
             's.id' AS label, row_number() OVER (ORDER BY s.id) AS position
      FROM bronze.sales s LEFT JOIN credits c ON s.id = c.receipt
      WHERE s.id IS NOT NULL`},
    {layer:"silver", name:"joined", sql:joined},
    {layer:"silver", name:"checked", sql:prepareSQL(appended,[...columns,["dv_input","VARCHAR"]],
      {dedup:{key:"id", measure:"Amount"}, provenance:true,
        formulas:[{as:"net",left:"Amount",op:"multiply",right:{number:"0.9"}}]})},
    {layer:"gold", name:"weekly", sql:summarySQL({layer:"silver",name:"checked",
      columns:[["dv_value","DECIMAL(24,6)"],["store.name","VARCHAR"]]},
      {operation:"sum",measure:"dv_value",group:"store.name"})},
    {layer:"gold", name:"total", sql:`SELECT count(*) AS rows_seen,
      sum(net) FILTER (WHERE store IS NOT NULL) AS total
      FROM silver.net WHERE position > 0`},
    {layer:"gold", name:"mixed", sql:`SELECT id, (SELECT max(id) FROM bronze.refunds) AS other
      FROM bronze.sales`},
    {layer:"gold", name:"collision", sql:`SELECT id_1 FROM (
      SELECT id, Amount AS id, "store.name" AS id_1 FROM bronze.sales) t`},
    {layer:"gold", name:"renamed", sql:`SELECT * REPLACE (coalesce(id, amount) AS id)
      FROM bronze.sales`},
    {layer:"gold", name:"unified", sql:`SELECT id, amount FROM bronze.sales
      UNION ALL SELECT Amount, id FROM bronze.refunds`},
    {layer:"gold", name:"using_key", sql:`SELECT id, a.id AS s_id, b.id AS r_id
      FROM bronze.sales a FULL JOIN bronze.refunds b USING(id)`}
  ];
  await withSession({sources, views}, async ({catalog,request}) => {
    const trace = name => catalog.find(t => t.name === name).lineage;
    assert.equal(trace("sales"), undefined);
    for (const t of catalog.slice(2)) assert.equal(t.columns.length, t.lineage.length);
    assert.deepEqual(trace("net"), [
      origins("bronze.sales.store.name"), origins("bronze.sales.Amount","bronze.refunds.Amount"),
      origins(), origins("bronze.sales.id")
    ]);
    assert.deepEqual(trace("joined"), [
      origins("bronze.sales.id"), origins("bronze.sales.Amount"), origins("bronze.sales.store.name"),
      origins("bronze.refunds.store.name"), origins("bronze.refunds.id"), origins("bronze.refunds.Amount")
    ]);
    const checked = trace("checked");
    assert.deepEqual(checked[1], origins("bronze.sales.Amount","bronze.refunds.Amount"));
    assert.deepEqual(checked[4], checked[1]);
    assert.deepEqual(checked.at(-2), checked[1]);
    assert.deepEqual(checked.at(-1), origins("bronze.sales.id","bronze.refunds.id","bronze.sales.Amount",
      "bronze.refunds.Amount","bronze.sales.store.name","bronze.refunds.store.name"));
    assert.deepEqual(trace("weekly"), [origins("silver.checked.store.name"), ...Array(3).fill(origins("silver.checked.dv_value"))]);
    assert.deepEqual(trace("total"), [origins(), origins("silver.net.store","silver.net.net")]);
    assert.deepEqual(trace("mixed"), [origins("bronze.sales.id"), {inputs:[],complete:false}]);
    assert.deepEqual(trace("collision"), [{inputs:[],complete:false}]);
    assert.deepEqual(trace("renamed")[0], origins("bronze.sales.id","bronze.sales.Amount"));
    assert.deepEqual(trace("unified"), [
      origins("bronze.sales.id","bronze.refunds.Amount"), origins("bronze.sales.Amount","bronze.refunds.id")
    ]);
    assert.deepEqual(trace("using_key"), [
      origins("bronze.sales.id","bronze.refunds.id"), origins("bronze.sales.id"), origins("bronze.refunds.id")
    ]);
    const result = await request({op:"run",sql:"SELECT * FROM gold.total"});
    assert.deepEqual(result.rows, [[2,"25.00"]]);
  });
});

test("unsupported syntax, mismatched projections and excess edges fail closed for lineage only", () => {
  const columns = Array.from({length:129}, (_,i) => ["c"+i,"VARCHAR"]);
  const trace = createColumnTracer(new Map([["bronze.test",{columns}]]));
  const expected = [{inputs:[],complete:false}];
  const result = [["summary","VARCHAR"]];
  const node = {type:"SELECT_NODE",from_table:{type:"BASE_TABLE",schema_name:"bronze",table_name:"test"}};
  assert.deepEqual(trace({...node,select_list:[{class:"STAR"}]},result),expected);
  assert.deepEqual(trace({...node,select_list:[{class:"FUNCTION",arguments:columns.map(([name]) =>
    ({expression:{class:"COLUMN_REF",column_names:[name]}}))}]},result),expected);
  assert.deepEqual(trace({type:"UNRECOGNIZED_NODE"},result),expected);
});
