const assert = require("node:assert/strict");
const {test} = require("node:test");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const {measureJoin} = require("../src/join-grain.js");
const {sourceSQL} = require("../src/pipeline-sql.js");

test("join counts use catalog keys only, quote headers and reject inexact counts", async () => {
  const key = 'a"b';
  const first = {layer:"bronze", name:"sales", columns:[[key,"VARCHAR"]]};
  const right = {layer:"bronze", name:"refunds", columns:[["sale_id","INTEGER"]]};
  const source = {first, right, mode:"left", leftKey:key, rightKey:"sale_id"};
  for (const edit of [{mode:"append"}, {custom:true}, {rightKey:"missing"},
    {leftKey:"1=1"}, {first:{...first,name:"sales; SELECT 1"}}]) {
    await assert.rejects(measureJoin({...source,...edit}, () => assert.fail("Unexpected request")), /Choose/);
  }
  await assert.rejects(measureJoin(source, sql => {
    assert.match(sql, /l\."a""b"::VARCHAR/);
    assert.match(sql, /r\."sale_id"::VARCHAR/);
    return {rows:[[1,0,1,"9007199254740993"]]};
  }), /count exactly/);
});

test("offline worker reports full left and inner join impact without counting unique keys as rows",
  {timeout:60000}, async t => {
  const browser = await chromium.launch({
    chromiumSandbox:true, headless:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true,serviceWorkers:"block"});
  const url = pathToFileURL(path.resolve(__dirname,"../dist/runner.html")).href;
  const unexpected = [];
  page.on("request", r => {
    if (r.url() !== url && !r.url().startsWith("blob:")) unexpected.push(r.url());
  });
  page.on("pageerror", e => unexpected.push(e.message));
  await page.goto(url);
  const session = await page.evaluateHandle(() => new datavibes.Session());
  try {
    const {catalog} = await session.evaluate(worker => {
      const csv = (name,text) => ({name,format:"csv",file:new File([text],name+".csv")});
      return worker.start({sources:[
        csv("sales","id,amount\n1,10\n2,12\n001,30\n,40\n"),
        csv("refunds","sale,amount\n1,4\n1,4\n,2\n"),
        csv("bad","sale,amount\n1,4\n1,1.0000001\n2,8.33\n")
      ],views:[
        {layer:"silver",name:"numeric_refunds",sql:"SELECT sale::INTEGER AS sale FROM bronze.refunds"},
        {layer:"silver",name:"many",sql:"SELECT 1 AS id FROM range(250)"},
        {layer:"silver",name:"lines",sql:`SELECT '1' AS id, 'E' AS store FROM range(250)
          UNION ALL SELECT '1','W' UNION ALL SELECT '001','E' UNION ALL SELECT '1',NULL`},
        {layer:"silver",name:"returns",sql:`SELECT sale::INTEGER AS sale, 'E' AS site FROM bronze.refunds
          UNION ALL SELECT 1,'W' UNION ALL SELECT 1,NULL`},
        {layer:"silver",name:"empty",sql:"SELECT id FROM bronze.sales WHERE false"}
      ]});
    });
    const table = name => catalog.find(t => t.name === name);
    const run = sql => session.evaluate((worker,sql) => worker.request({op:"run",sql}),sql);
    async function check(first,right,expected) {
      for (const mode of ["left","inner"]) {
        const source = {first,right,mode,leftKey:"id",rightKey:"sale"};
        const result = await measureJoin(source,run);
        assert.deepEqual(result,expected);
        const sql = sourceSQL([first,right],source);
        const joined = await run("SELECT count(*) FROM ("+sql+") AS joined");
        assert.equal(joined.rows[0][0],result.left+result.extra-(mode==="inner"?result.unmatched:0));
      }
    }
    // Exactly one sale has two refunds. A missing ID doesn't match a
    // missing ID, and the text code 001 doesn't match the integer 1.
    for (const right of [table("refunds"),table("numeric_refunds")])
      await check(table("sales"),right,{left:4,unmatched:3,multiple:1,extra:1});
    await check(table("many"),table("refunds"),{left:250,unmatched:0,multiple:250,extra:250});
    await check(table("empty"),table("refunds"),{left:0,unmatched:0,multiple:0,extra:0});
    for (const mode of ["left","inner"]) {
      const source={first:table("lines"),right:table("returns"),mode,
        leftKey:"id",rightKey:"sale",leftKey2:"store",rightKey2:"site"};
      const stats=await measureJoin(source,run);
      assert.deepEqual(stats,{left:253,unmatched:2,multiple:250,extra:250,repeated:1,many:1});
      const sql=sourceSQL([source.first,source.right],source);
      assert.deepEqual((await run("SELECT count(*) FROM ("+sql+")")).rows,[[mode==="left"?503:501]]);
    }
    const keys={mode:"left",leftKey:"id",rightKey:"sale",rightSum:"amount"};
    const grouped=sourceSQL([table("sales"),table("bad")],keys);
    const rows=await run("SELECT id, amount_total, right_matches, invalid_amounts FROM ("+grouped+") WHERE id IN ('1','2') ORDER BY id");
    assert.deepEqual(rows.rows,[["1",null,2,1],["2","8.330000",1,0]]);
    const inner=sourceSQL([table("sales"),table("refunds")],{...keys,mode:"inner"});
    assert.deepEqual((await run(inner)).rows,[["1","10","8.000000",2,0]]);
    assert.deepEqual(unexpected,[]);
  } finally {
    await session.evaluate(worker => worker.close());
  }
});
