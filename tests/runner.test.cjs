const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {withSession} = require("../cli/runner.cjs");

test("the CLI shares the exact workspace worker and modules under a restricted CSP", () => {
  const read = name => fs.readFileSync(path.resolve(__dirname, "../dist", name), "utf8");
  const app = read("datavibes.html"), cli = read("runner.html");
  assert.match(cli, /default-src 'none'; script-src 'sha256-[^']+' 'wasm-unsafe-eval'; worker-src blob:; connect-src blob:;/);
  for (const id of ["worker","core","parquet","json"]) {
    const tag = new RegExp('<script [^>]*id="' + id + '"[^>]*>([^<]+)</script>');
    assert.ok(cli.match(tag)[1] === app.match(tag)[1], "CLI differs from browser for " + id);
  }
});

test("only an explicit dashboard copy checks every result column beyond the preview", {timeout:90000}, async () => {
  const views = [
    {layer:"silver", name:"source", sql:"SELECT i AS id, CASE WHEN i=9999 THEN 'PRIVATE_CAST' ELSE '1' END AS raw FROM range(10000) AS t(i)"},
    {layer:"gold", name:"rides", sql:"SELECT * FROM silver.source"}
  ];
  await withSession({sources:[],views}, async ({request}) => {
    const op="dashboardDataset";
    const sql="SELECT id, id % 10 AS miles, raw::INTEGER AS detail FROM gold.rides";
    const columns=[["id","BIGINT"],["miles","BIGINT"],["detail","INTEGER"]];
    const depends=["gold.rides"];
    assert.equal((await request({op:"run",sql})).more,true);
    assert.deepEqual(await request({op,sql}),{sql,columns,depends});
    await assert.rejects(request({op,sql,checkRows:true}),error=>{
      assert.match(error.message,/validate all dataset rows/);
      assert.doesNotMatch(error.message,/PRIVATE_CAST/);
      return true;
    });
    const limited=sql+" LIMIT 300";
    assert.deepEqual(await request({op,sql:limited+"; -- end",checkRows:true}),{sql:limited,columns,depends});
    const source=sql.replace("gold.rides","silver.source");
    assert.deepEqual(await request({op,sql:source}),{sql:source,columns,depends:["silver.source"]});
    await assert.rejects(request({op,sql:source,checkRows:true}),/validate all dataset rows/);
    for (const invalid of ["SELECT 1","SELECT * FROM range(10)","WITH t AS (SELECT 1) SELECT * FROM t"])
      await assert.rejects(request({op,sql:invalid,checkRows:true}),/catalog table or saved view/);
  });
});

test("headless CLI preserves input order, SQL policy, and complete typed Parquet results", {timeout:90000}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"datavibes-runner-"));
  const file = name => path.join(dir,name);
  t.after(() => {
    for (const name of fs.readdirSync(dir)) fs.unlinkSync(file(name));
    fs.rmdirSync(dir);
  });
  const sources = [
    {name:"items", format:"csv", path:file("z items.csv")},
    {name:"costs", format:"csv", path:file("a costs.csv")}
  ];
  fs.writeFileSync(sources[0].path,"id,item\n001,Pears\n002,Bananas\n");
  fs.writeFileSync(sources[1].path,"id,cost\n002,1.55\n001,1.45\n");
  const views = [
    {layer:"silver", name:"orders", sql:"SELECT id, item, cost::DECIMAL(12,2) AS cost FROM bronze.items JOIN bronze.costs USING (id)"},
    {layer:"gold", name:"basket", sql:"SELECT sum(cost) AS total FROM silver.orders"}
  ];
  const parquet = await withSession({sources,views}, async ({catalog, request}) => {
    assert.deepEqual(catalog.at(-1).depends, ["silver.orders"]);
    const sql = "SELECT * FROM gold.basket";
    assert.deepEqual((await request({op:"describe",sql})).allColumns, [["total","DECIMAL(38,2)"]]);
    assert.deepEqual((await request({op:"run",sql})).rows, [["3.00"]]);
    await assert.rejects(request({op:"run",sql:"SELECT * FROM read_csv('unapproved.csv')"}), /File readers/);
    const many = "SELECT * FROM silver.orders CROSS JOIN range(125)";
    assert.equal((await request({op:"run",sql:many})).more, true);
    return (await request({op:"export",sql:many})).bytes;
  });
  assert.ok(Buffer.isBuffer(parquet));
  const saved = {name:"saved", format:"parquet", path:file("result.parquet")};
  fs.writeFileSync(saved.path,parquet);
  await withSession({sources:[saved],views:[]}, async ({request}) => {
    const sql = "SELECT count(*), min(id), sum(cost) FROM bronze.saved";
    assert.deepEqual((await request({op:"run",sql})).rows, [[250,"001","375.00"]]);
  });
  fs.writeFileSync(sources[1].path,"id,cost\n002,1.55\n001,1.45\n003,1.00\r\n");
  await assert.rejects(withSession({sources,views:[]}, () => {}), /bronze\.costs.*line endings/);
});
