const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {launch} = require("../cli/runner.cjs");
const {viewOrder} = require("../src/view-order.js");

const schemas = ["bronze","silver","gold","sales","select"];
const input = {name:"orders",format:"csv"};
const orders = {layer:"sales",name:"orders",sql:"SELECT id, price::INT AS price FROM bronze.orders"};

async function runner(t) {
  const browser = await launch();
  t.after(()=>browser.close());
  const page = await browser.newPage({offline:true,serviceWorkers:"block"});
  const errors = [];
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push(r.url());});
  page.on("pageerror",e=>errors.push(e.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/runner.html")).href);
  return async project=>{
    const session = await page.evaluateHandle(()=>new datavibes.Session());
    try {
      const {catalog} = await session.evaluate((engine,spec)=>{
        const file = new File(["id,price\n001,25\n002,40\n"],"orders.csv");
        const sources = spec.sources.map(source=>({...source,file}));
        return engine.start({...spec,sources},undefined,true);
      },{sources:[input],views:[],...project});
      return {catalog,request:msg=>session.evaluate((engine,m)=>engine.request(m),msg)};
    } catch (error) {
      await session.evaluate(engine=>engine.close());
      throw error;
    }
  };
}

test("schema names and logical kinds survive worker binding, lineage, profiles and scans",async t=>{
  const start = await runner(t);
  const {catalog,request} = await start({schemas,views:[
    orders,
    {layer:"select",name:"orders",sql:"SELECT id, price FROM sales.orders"},
    {layer:"bronze",name:"totals",sql:'SELECT sum(price) AS total FROM "select".orders'}
  ]});
  assert.deepEqual(catalog.map(o=>[o.kind,o.layer,o.name,o.depends]),[
    ["table","bronze","orders",[]],
    ["view","sales","orders",["bronze.orders"]],
    ["view","select","orders",["sales.orders"]],
    ["view","bronze","totals",["select.orders"]]
  ]);
  assert.deepEqual(catalog[2].lineage[0].inputs,[{table:"sales.orders",column:"id"}]);
  const sql='SELECT id, price FROM "select".orders ORDER BY id';
  assert.deepEqual((await request({op:"run",sql})).rows,[["001",25],["002",40]]);
  assert.ok((await request({op:"profile",sql})).plan.name);
  assert.deepEqual(await request({op:"scan",key:"select.orders"}),{scanned:true});
  await assert.rejects(request({op:"trial",quality:[],assertions:[],trial:{
    name:"Only inputs can change",input:"bronze.totals",change:"duplicate",row:1,
    expect:[{table:"bronze.totals",rowsDelta:1}]
  }}),/input table/i);
  for (const source of ["session.orders","python.result","memory.sales.orders","information_schema.tables",
    "sales.missing","read_csv('orders.csv')"])
    await assert.rejects(request({op:"run",sql:"SELECT * FROM "+source}),/session|python|catalog|disabled/i);
  assert.deepEqual((await request({op:"run",sql:"SELECT * FROM bronze.totals"})).rows,[[65]]);
});

test("worker rejects invalid registries, name collisions and invalid saved values beyond the preview",async t=>{
  const start = await runner(t);
  for (const name of ["sales","session","python","memory","information_schema","a.b",'bad"name'])
    await assert.rejects(start({schemas:[...schemas,name]}),/schema/i);
  await assert.rejects(start({views:[orders]}),/Silver or Gold/);
  await assert.rejects(start({schemas,views:[{...orders,layer:"other"}]}),/schema/i);
  await assert.rejects(start({schemas,views:[{...orders,layer:"bronze"}]}),/already exists/);
  await assert.rejects(start({schemas,views:[{layer:"bronze",name:"derived",
    sql:"SELECT (CASE WHEN i = 201 THEN 'bad' ELSE '1' END)::INT AS value FROM range(202) t(i)"
  }]}),/Could not refresh bronze\.derived/);
});

test("the dependency walk preserves existing order and reports only the cycle",()=>{
  const ordered = new Map([["sales.a",[]],["sales.b",[]],["sales.c",["sales.b","sales.a"]]]);
  assert.deepEqual(viewOrder(ordered),[...ordered.keys()]);
  const deep = new Map(Array.from({length:2048},(_,i)=>["sales.v"+i, i<2047 ? ["sales.v"+(i+1)] : []]));
  assert.deepEqual(viewOrder(deep),[...deep.keys()].reverse());
  deep.set("sales.v2047",["sales.v2045"]);
  assert.throws(()=>viewOrder(deep),/Dependency cycle\. sales\.v2045 → sales\.v2046 → sales\.v2047 → sales\.v2045\./);
  deep.set("sales.v2047",["sales.v0"]);
  assert.throws(()=>viewOrder(deep),/sales\.v0 → .*….*sales\.v2047 → sales\.v0\./);
  deep.set("sales.v2047",["sales.absent"]);
  assert.throws(()=>viewOrder(deep),/sales\.v2047 refers to sales\.absent/);
});

test("forward references bind by qualified SQL dependencies with lineage and reuse intact",async t=>{
  const start = await runner(t);
  const {catalog,request} = await start({schemas,views:[
    {layer:"gold",name:"total",reuse:true,sql:"SELECT sum(price) AS total FROM silver.orders"},
    {layer:"silver",name:"orders",sql:`WITH orders AS (
      SELECT * FROM "GOLD"."orders"
    ) SELECT id, price, 'FROM gold.total' AS label FROM orders -- FROM gold.total`},
    {layer:"gold",name:"orders",sql:'SELECT id, price FROM "select".orders'},
    {...orders,layer:"select"}
  ]});
  assert.deepEqual(catalog.map(o=>[o.layer+"."+o.name,o.depends]),[
    ["bronze.orders",[]],["select.orders",["bronze.orders"]],["gold.orders",["select.orders"]],
    ["silver.orders",["gold.orders"]],["gold.total",["silver.orders"]]
  ]);
  assert.deepEqual(catalog[2].lineage[1].inputs,[{table:"select.orders",column:"price"}]);
  const preview = {op:"goldPreview",key:"gold.total"};
  const first = await request(preview);
  assert.deepEqual(first.rows,[[65]]);
  assert.equal(first.materialization.mode,"built");
  assert.equal((await request(preview)).materialization.mode,"reused");
});

test("dependency errors identify the failing view and keep unsafe sources private",async t=>{
  const start = await runner(t);
  const a = {layer:"gold",name:"a",sql:"SELECT * FROM silver.b"};
  const b = {layer:"silver",name:"b",sql:"SELECT * FROM gold.a"};
  const {request} = await start({views:[b,{...a,sql:"SELECT * FROM bronze.orders"}]});
  await assert.rejects(start({views:[a,b]}),/Dependency cycle\. gold\.a → silver\.b → gold\.a/);
  await assert.rejects(start({views:[{...a,sql:"SELECT * FROM gold.a"}]}),/gold\.a → gold\.a/);
  await assert.rejects(start({views:[a,a]}),/gold\.a already exists/);
  await assert.rejects(start({views:[a]}),/Could not bind gold\.a\. Missing dependency\. silver\.b/);
  await assert.rejects(start({views:[a,{...b,sql:"SELECT missing FROM bronze.orders"}]}),/Could not bind silver\.b/);
  await assert.rejects(request({op:"dependencies",sql:"SELECT * FROM sales.missing"}),/Missing dependency\. sales\.missing/);
  for (const source of ['sales."private/path"','"private.csv"','private.sales.orders','session.orders','python.result'])
    await assert.rejects(request({op:"dependencies",sql:"SELECT * FROM "+source}),
      error=>/catalog|session|python/i.test(error.message) && !error.message.includes("private"));
  assert.deepEqual((await request({op:"run",sql:"SELECT count(*) FROM silver.b"})).rows,[[2]]);
});
