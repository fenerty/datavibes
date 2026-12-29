const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {launch} = require("../cli/runner.cjs");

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
