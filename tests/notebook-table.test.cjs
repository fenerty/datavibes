const test=require("node:test");
const assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url");
const path=require("node:path");
const {launch}=require("../cli/runner.cjs");
const {validateTable}=require("../src/notebook-table.js");

test("notebook tables accept only bounded columns, scalar values and explicit SQL types",()=>{
  const good={fields:["amount"],types:["DECIMAL(10,2)"],rows:[["231.04"],[null]]};
  assert.deepEqual(validateTable({...good,output:"unrelated"}),good);
  for(const change of [
    {fields:[""]},{fields:["\0"]},{fields:["long".repeat(70)]},
    {fields:["a","A"],types:["INTEGER","INTEGER"],rows:[]},
    {fields:[]},{types:[]},{types:["TEXT); DELETE"]},{types:["DECIMAL(1,4)"]},
    {rows:[[1.2]]},{rows:[["1.234"]]},{rows:[{}]},{rows:[[]]},{rows:[["1","2"]]},
    {rows:Array(10001).fill([null])},{types:["DOUBLE"],rows:[["1e999"]]},
    {types:["VARCHAR"],rows:[["🚲".repeat(1024*1024)]]}
  ]) assert.throws(()=>validateTable({...good,...change}));
});

test("typed SQL snapshots beyond the preview and python.result are scoped to one request",
  {timeout:60000},async t=>{
  const browser=await launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push(r.url());});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/runner.html")).href);
  const session=await page.evaluateHandle(async()=>{
    const s=new datavibes.Session();
    await s.start({sources:[],views:[]});
    return s;
  });
  const send=msg=>session.evaluate((s,msg)=>s.request(msg),msg);
  const capture=(sql,table)=>send({op:"notebook",sql,table,capture:true});
  const validate=table=>send({op:"validateNotebookTable",table});
  const parquet=table=>send({op:"notebookParquet",table});
  const read="SELECT * FROM python.result";
  assert.deepEqual((await capture("SELECT 1",null)).snapshot.rows,[["1"]]);
  await assert.rejects(validate(null),/Python/);
  await assert.rejects(parquet(null),/Python/);
  const sql=`SELECT i, '003' AS code, 9007199254740993::BIGINT AS precise,
    200.10::DECIMAL(12,2) AS amount, DATE '2025-01-01' AS day_key,
    TIMESTAMP '2025-01-01 13:10:02.123456' AS time_key, true AS passed,
    NULL::VARCHAR AS missing, :markup AS comment_text
    FROM range(3772) AS t(i) ORDER BY i`;
  const markup="<img src=x onerror=alert(1)> \"\\\n🚲";
  const parameters=[{name:"markup",type:"text",value:markup}];
  const first=await send({op:"notebook",sql,parameters,capture:true});
  assert.equal(first.rows.length,200);
  assert.equal(first.more,true);
  assert.equal(first.snapshot.rows.length,3772);
  const row=["3771","003","9007199254740993","200.10","2025-01-01","2025-01-01 13:10:02.123456","true",null,markup];
  assert.deepEqual(first.snapshot.rows.at(-1),row);
  assert.deepEqual(first.rows[0],[0,...row.slice(1,6),true,null,markup]);
  assert.deepEqual(await validate(first.snapshot),{valid:true});
  const returned=await capture(read+" ORDER BY i",first.snapshot);
  assert.deepEqual(returned.snapshot,first.snapshot);
  assert.deepEqual(returned.depends,["python.result"]);
  const count=await send({op:"notebook",sql:"SELECT count(*) FROM python.result",table:first.snapshot});
  assert.deepEqual(count.rows,[[3772]]);
  assert.equal(count.snapshot,undefined);
  for (const extra of [{sql:"SELECT 1"},{path:"other.parquet"}])
    await assert.rejects(send({op:"notebookParquet",table:first.snapshot,...extra}),/Python/);
  // Read the downloaded bytes as fresh Bronze files. A second, empty export
  // must retain the schema without carrying any rows over from the first.
  const exported=await session.evaluate(async(s,table)=>{
    const result=await s.request({op:"notebookParquet",table});
    const empty=await s.request({op:"notebookParquet",table:{...table,rows:[]}});
    const source=(name,data)=>({name,format:"parquet",file:new File([data.bytes],name+".parquet")});
    const copy=new datavibes.Session();
    try {
      await copy.start({sources:[source("published",result),source("no_rows",empty)],views:[]});
      const read=async name=>(await copy.request({op:"notebook",capture:true,
        sql:"SELECT * FROM bronze."+name+" ORDER BY i"})).snapshot;
      return {keys:Object.keys(result),table:await read("published"),empty:await read("no_rows")};
    } finally { copy.close(); }
  },first.snapshot);
  assert.deepEqual(exported.keys,["bytes"]);
  assert.deepEqual(exported.table,first.snapshot);
  assert.deepEqual(exported.empty,{...first.snapshot,rows:[]});
  await assert.rejects(capture(read),/python.result/);
  const empty=await capture(read,{...first.snapshot,rows:[]});
  assert.deepEqual(empty.snapshot,{...first.snapshot,rows:[]});
  const odd={fields:['slot" FROM gold.x --'],types:["VARCHAR"],rows:[["null"],[null],["0"],[""]]};
  assert.deepEqual((await capture(read,odd)).snapshot,odd);
  const limits={fields:["signed_big","unsigned_big","money","ratio","small","flag"],
    types:["HUGEINT","UHUGEINT","DECIMAL(38,2)","DOUBLE","FLOAT","BOOLEAN"],
    rows:[["-170141183460469231731687303715884105728","340282366920938463463374607431768211455",
      "999999999999999999999999999999999999.99","1.25","-0.5","false"]]};
  assert.deepEqual((await capture(read,limits)).snapshot,limits);
  await assert.rejects(parquet(limits),/128-bit/);
  for(const [type,value] of [["DATE","2025-02-29"],["INTEGER","123456789012345"],["UTINYINT","-1"],
    ["DECIMAL(4,2)","100.00"],["DOUBLE","NaN"]]){
    const table={fields:["val"],types:[type],rows:[...Array(201).fill([null]),[value]]};
    await assert.rejects(validate(table),/Python/);
    await assert.rejects(capture(read,table),/Python/);
    await assert.rejects(parquet(table),/Python/);
  }
  await assert.rejects(capture("SELECT missing FROM python.result",odd),/missing/);
  await assert.rejects(capture(read),/python.result/);
  for(const op of ["run","profile","export","describe","dependencies","sessionView","dashboard"]){
    await assert.rejects(send({op,sql:read,name:"test",table:odd,interactive:true}),/python.result/);
  }
  await assert.rejects(capture("SELECT * FROM range(10001)"),/10,000/);
  await assert.rejects(capture("SELECT "+Array(33).fill("1").join(",")),/32 columns/);
  await assert.rejects(capture("SELECT repeat('X', 5000) FROM range(1000)"),/4 MiB/);
  await assert.rejects(capture("SELECT [1,2] AS nested"),/Python/);
  for(const invalid of ["DROP TABLE python.result","SELECT 1; SELECT 2","SELECT * FROM read_csv('file')"])
    await assert.rejects(capture(invalid,odd));
  assert.deepEqual((await capture(read,odd)).snapshot,odd);
  await session.evaluate(s=>s.close());
  assert.deepEqual(errors,[]);
});
