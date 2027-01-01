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
      const result = await session.evaluate((engine,spec)=>{
        const sources = spec.sources.map(({parts,text="id,price\n001,25\n002,40\n",...source})=>{
          const file = (data,i=0)=>new File([data],"orders"+i+"."+source.format);
          return {...source,...(parts?{files:parts.map(file)}:{file:file(text)})};
        });
        return engine.start({...spec,sources},spec.expected,true,!!spec.reviewHeaders,!!spec.reviewAdditions)
          .catch(error=>({error:error.message,mismatch:error.mismatch}));
      },{sources:[input],views:[],...project});
      if (result.error) throw Object.assign(Error(result.error),{mismatch:result.mismatch});
      return {...result,request:msg=>session.evaluate((engine,m)=>engine.request(m),msg)};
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

const registry=[...schemas,"returns"];
const sales={...input,layer:"sales",csv:{types:[["price","integer"]]}};
const returns={...input,layer:"returns",text:"reason,id\nlate,002\n"};
const contracts=[
  {...input,layer:"returns",columns:[["id","VARCHAR"],["reason","VARCHAR"]]},
  {...input,layer:"sales",columns:[["id","VARCHAR"],["price","BIGINT"]]}
];

test("a standalone default schema supports an empty workspace, its first file and a saved view",async t=>{
  const start=await runner(t);
  const schemas=["default"];
  const blank=await start({schemas,sources:[]});
  assert.deepEqual(blank.catalog,[]);
  assert.deepEqual((await blank.request({op:"run",sql:"SELECT 42"})).rows,[[42]]);
  const sources=[{...sales,layer:"default"}];
  const expected=[{...contracts[1],layer:"default"}];
  const views=[{layer:"default",name:"total",sql:'SELECT sum(price) AS amount FROM "default".orders'}];
  const {catalog,request}=await start({schemas,sources,expected,views});
  assert.deepEqual(catalog.map(t=>[t.layer,t.name,t.kind,t.depends]),[
    ["default","orders","table",[]],["default","total","view",["default.orders"]]
  ]);
  assert.deepEqual((await request({op:"run",sql:"SELECT amount FROM total",querySchema:"default"})).rows,[[65]]);
  for (const layer of ["bronze","silver","gold"])
    await assert.rejects(request({op:"run",sql:"SELECT * FROM "+layer+".orders"}),/catalog/);
  // An omitted layer still means bronze, never the project's first schema.
  await assert.rejects(start({schemas,sources:[input]}),/existing project schema/);
  await assert.rejects(start({schemas,sources,expected:[{...expected[0],layer:undefined}]}),/existing project schema/);
  await assert.rejects(start({schemas,sources,views:[{...views[0],layer:"silver"}]}),/existing project schema/);
  await assert.rejects(start({schemas:[],sources:[]}),/schemas/);
});

test("single-column TSV headers can include other separator characters in files and folders",async t=>{
  const start=await runner(t);
  const text="item, label;code|id\nTea\n";
  const {catalog,request}=await start({sources:[
    {name:"items",format:"tsv",text},
    {name:"monthly",format:"tsv",parts:[text],recordKey:null},
    {name:"changed",format:"tsv",csv:{delimiter:";"},text:"code, label|id\n001\n"}
  ]});
  assert.deepEqual(catalog.map(t=>t.columns.map(([name])=>name)),[
    ["item, label;code|id"],["item, label;code|id"],["code, label|id"]
  ]);
  const sql="SELECT * FROM bronze.items CROSS JOIN bronze.monthly CROSS JOIN bronze.changed";
  assert.deepEqual((await request({op:"run",sql})).rows,[["Tea","Tea","001"]]);
});

test("JSON Lines preserves lexical values and sparse rows under the worker lock, including folder overlap",async t=>{
  const start=await runner(t);
  const text='\ufeff{"id":"001","10":92233720368547758081,"2":1.20e+7,"a\\"b":false,"__proto__":""}\r\n'+
    '{"id":"002","a\\"b":"\\u0000A\\t🚲","later":[1, {"key":true}]}\n{}\n{"id":"003","later":null}';
  const orders={...input,format:"jsonl",text};
  const parts=['{"id":"001","payload":{"x":1}}\n{"id":"002","payload":null}\n',
    '{"payload":{"x":1},"id":"001"}\n{"id":"002","payload":null}'];
  const folder={name:"events",format:"jsonl",parts,recordKey:"id"};
  const {catalog,request,folderStats}=await start({sources:[orders,folder]});
  const columns=["id","10","2",'a"b',"__proto__","later"].map(name=>[name,"VARCHAR"]);
  assert.deepEqual(catalog[0].columns,columns);
  assert.deepEqual((await request({op:"run",sql:"SELECT * FROM bronze.orders ORDER BY id NULLS LAST"})).rows,[
    ["001","92233720368547758081","1.20e+7","false","",null],
    ["002",null,null,"\0A\t🚲",null,'[1, {"key":true}]'],
    ["003",null,null,null,null,null],[null,null,null,null,null,null]
  ]);
  assert.deepEqual(folderStats,[{name:"events",raw:4,kept:2}]);
  assert.deepEqual((await request({op:"run",sql:"SELECT * FROM bronze.events ORDER BY id"})).rows,
    [["001",'{"x":1}'],["002",null]]);
  await assert.rejects(request({op:"run",sql:"SELECT * FROM read_json('input_0.jsonl')"}),/disabled|catalog/i);
  await assert.rejects(start({sources:[{...folder,parts:[parts[0],parts[1].replace('"x":1','"x": 1')]}]}),
    /Conflicting records/);
  await assert.rejects(start({sources:[{...orders,text:'{"id":1}\n'.repeat(201)+'{"id":"PRIVATE",}'}]}),
    error=>/orders0\.jsonl at line 202\b/.test(error.message) && !error.message.includes("PRIVATE"));
});

test("an independent registry binds folder snapshots and views without a default or compatibility schema",async t=>{
  const start=await runner(t);
  const schemas=["sales","select"];
  const source={...sales,parts:["id,price\n001,25\n002,40\n","id,price\n002,40\n"],recordKey:"id"};
  const views=[{layer:"select",name:"orders",sql:"SELECT id FROM sales.orders WHERE price>30"}];
  const {request,folderStats}=await start({schemas,sources:[source],expected:[contracts[1]],views});
  assert.deepEqual(folderStats,[{name:"orders",layer:"sales",raw:3,kept:2}]);
  assert.deepEqual((await request({op:"run",sql:'SELECT * FROM "select".orders'})).rows,[["002"]]);
  await assert.rejects(request({op:"run",sql:"SELECT * FROM orders",querySchema:"default"}),/default\.orders/);
});

test("query schemas apply only to this request and resolve known file and view names",async t=>{
  const start=await runner(t);
  const {request}=await start({schemas:registry,sources:[sales,returns],
    views:[{layer:"select",name:"order",sql:"SELECT id FROM sales.orders WHERE price=25"}]});
  const sql="SELECT id FROM orders ORDER BY id";
  const ask=(op,querySchema,extra)=>request({op,querySchema,sql,...extra});
  assert.deepEqual((await ask("run","sales")).rows,[["001"],["002"]]);
  assert.deepEqual((await ask("run","returns")).rows,[["002"]]);
  assert.deepEqual((await ask("run","select",{sql:'SELECT id FROM "Order"'})).rows,[["001"]]);
  assert.deepEqual(await ask("dependencies","sales"),{depends:["sales.orders"]});
  assert.deepEqual(await ask("run","returns",{workflow:true}),{depends:["returns.orders"]});
  assert.ok((await ask("profile","sales")).plan);
  assert.ok((await ask("export","returns")).bytes.length>0);
  await assert.rejects(ask("run",undefined),/schema\.table from the catalog.*choose a schema/);
  await assert.rejects(ask("run","gold"),/gold\.orders/);
  await assert.rejects(ask("run","new_schema"),/new_schema\.orders/);
  const explicit='SELECT id FROM "returns".orders';
  assert.deepEqual((await ask("run","new_schema",{sql:explicit})).rows,[["002"]]);
  assert.deepEqual(await ask("qualify","sales",{sql:explicit}),{sql:explicit});
  const {sources}=await request({op:"impact",items:[{sql,querySchema:"sales"},explicit,{sql,querySchema:"gold"}]});
  assert.deepEqual(sources[0].matches[0].depends,["sales.orders"]);
  assert.deepEqual(sources[0].matches[0].fields[0].table,"sales.orders");
  assert.deepEqual(sources[1].matches[0].depends,["returns.orders"]);
  assert.equal(sources[2].incomplete,true);
  const {view}=await ask("sessionView","sales",{name:"local_orders"});
  assert.deepEqual(view.depends,["sales.orders"]);
  const local="SELECT * FROM session.local_orders";
  assert.deepEqual((await ask("run","returns",{sql:local,interactive:true})).rows,[["001"],["002"]]);
  for (const op of ["qualify","dependencies","run","statements"])
    await assert.rejects(ask(op,"sales",{sql:local,workflow:true}),/Session/);
  await assert.rejects(ask("statements","sales",{sql:local,interactive:false}),/Session/);
  for (const name of ["python","session","main","temp","memory","information_schema","A","sales.orders","s\"","",null])
    await assert.rejects(ask("run",name,{sql:explicit}),/schema/);
  for (const ref of ["memory.sales.orders","main.orders","information_schema.tables","python.result",
      "read_csv('private.csv')","'private.csv'",'"orders.csv"',"'orders'"])
    await assert.rejects(ask("qualify","sales",{sql:"SELECT * FROM "+ref}),/catalog|schema|python|disabled/i);
});

test("qualification respects CTE shadowing, scoped aliases, literals and explicit references",async t=>{
  const start=await runner(t);
  const {request}=await start({schemas:registry,sources:[sales,returns]});
  const ask=(op,sql)=>request({op,sql,querySchema:"sales"});
  const nested=`SELECT id FROM (
    WITH "Orders" AS (SELECT '003' AS id) SELECT id FROM ORDERS
  ) a UNION ALL SELECT id FROM "ORDERS" ORDER BY id`;
  assert.deepEqual((await ask("run",nested)).rows,[["001"],["002"],["003"]]);
  assert.equal((await ask("qualify",nested)).sql,nested.replace('FROM "ORDERS"','FROM "sales"."ORDERS"'));
  const shadow=`WITH orders AS (SELECT id FROM "returns".orders),
    output AS (SELECT * FROM orders) SELECT * FROM output`;
  assert.deepEqual(await ask("qualify",shadow),{sql:shadow});
  assert.deepEqual((await ask("run",shadow)).depends,["returns.orders"]);
  const same="WITH orders AS (SELECT id FROM orders WHERE id='001') SELECT * FROM orders";
  assert.deepEqual(await ask("qualify",same),{sql:same.replace("FROM orders WHERE",'FROM "sales".orders WHERE')});
  assert.deepEqual((await ask("run",same)).rows,[["001"]]);
  const recursive="WITH RECURSIVE orders(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM orders WHERE n<3) SELECT sum(n) FROM orders";
  assert.deepEqual((await ask("run",recursive)).rows,[[6]]);
  const seeded="WITH RECURSIVE orders(n) AS (SELECT price FROM orders WHERE id='001' UNION ALL SELECT n+1 FROM orders WHERE n<27) SELECT sum(n) FROM orders";
  assert.equal((await ask("qualify",seeded)).sql,seeded.replace("FROM orders WHERE",'FROM "sales".orders WHERE'));
  assert.deepEqual((await ask("run",seeded)).rows,[[78]]);
  const query=`-- 🚲 FROM orders
    SELECT o.id, 'FROM orders', $$FROM orders$$, :amount AS amount
    FROM /* FROM orders */ orders o JOIN "returns".orders r USING(id)
    WHERE :amount > 0 AND EXISTS (SELECT 1 FROM OrDeRs); -- FROM orders`;
  const qualified=query.replace("orders o JOIN",'"sales".orders o JOIN').replace("FROM OrDeRs", 'FROM "sales".OrDeRs');
  assert.equal((await ask("qualify",query)).sql,qualified);
  assert.equal((await ask("qualify",qualified)).sql,qualified);
  const parameters=[{name:"amount",value:"2",type:"number"}];
  const result=await request({op:"run",sql:query,parameters,querySchema:"sales",interactive:true});
  assert.deepEqual(result.rows,[["002","FROM orders","FROM orders",2]]);
  assert.deepEqual(result.depends.sort(),["returns.orders","sales.orders"]);
});

test("qualified reconnect follows the schema and name across CSV, Parquet, and reordered inputs",async t=>{
  const start=await runner(t);
  const views=[
    {layer:"sales",name:"refunded",sql:'SELECT s.id, s.price FROM sales.orders s JOIN "returns".orders r USING (id)'},
    {layer:"select",name:"orders",sql:"SELECT id, price FROM sales.refunded"}
  ];
  const project={schemas:registry,sources:[sales,returns],expected:contracts,views};
  const {catalog,request}=await start(project);
  assert.deepEqual(catalog.slice(0,2).map(t=>t.columns),[contracts[1].columns,contracts[0].columns]);
  assert.deepEqual(catalog[2].depends.sort(),["returns.orders","sales.orders"]);
  assert.deepEqual(catalog[3].lineage[1].inputs,[{table:"sales.refunded",column:"price"}]);
  const sql='SELECT * FROM "select".orders';
  assert.deepEqual((await request({op:"run",sql})).rows,[["002",40]]);
  const {bytes}=await request({op:"export",sql});
  const parquet={...contracts[1],format:"parquet"};
  const again=await start({...project,sources:[{...parquet,text:bytes},returns],expected:[contracts[0],parquet]});
  assert.deepEqual((await again.request({op:"run",sql})).rows,[["002",40]]);
  const corrected={...sales,text:"price,receipt\n70,002\n",renames:[["id","receipt"]]};
  const refresh=await start({...project,sources:[returns,corrected]});
  assert.deepEqual((await refresh.request({op:"run",sql})).rows,[["002",70]]);
  assert.deepEqual((await request({op:"run",sql})).rows,[["002",40]]);
});

test("collisions and header diagnostics never resolve a different table by short name",async t=>{
  const start=await runner(t);
  const project={schemas:registry,sources:[sales,returns],expected:contracts};
  for (const layer of ["missing","python","session","main","null.layer",null])
    await assert.rejects(start({schemas:registry,sources:[{...input,layer}]}),/schema/);
  await assert.rejects(start({...project,sources:[sales,sales]}),/sales\.orders already exists/);
  await assert.rejects(start({...project,views:[orders]}),/sales\.orders already exists/);
  await assert.rejects(start({...project,expected:[contracts[0],contracts[0]]}),/returns\.orders.*duplicate/);
  await assert.rejects(start({...project,sources:[sales]}),/returns\.orders.*missing input/);
  await assert.rejects(start({...project,expected:[contracts[0],{...contracts[1],layer:undefined}]}),/sales\.orders.*extra input/);
  const mismatch={...project,sources:[sales,{...returns,text:"id,memo\n002,PRIVATE_ROW\n"}]};
  for (const reviewHeaders of [true,false]) await assert.rejects(start({...mismatch,reviewHeaders}),error=>{
    assert.match(error.message,/returns\.orders.*missing reason/);
    assert.doesNotMatch(error.message,/PRIVATE_ROW/);
    assert.deepEqual(error.mismatch,reviewHeaders
      ? {name:"orders",layer:"returns",columns:[["id","VARCHAR"],["memo","VARCHAR"]]} : undefined);
    return true;
  });
});

test("folder row reconciliation, additions and conflicts stay scoped to the qualified input",async t=>{
  const start=await runner(t);
  const left={...sales,recordKey:"id",parts:["id,price\n001,25\n002,40\n","id,price\n002,40\n"]};
  const right={...returns,recordKey:null,parts:["reason,id,note\nlate,002,PRIVATE_ROW\n"]};
  const project={schemas:registry,sources:[left,right],expected:contracts,reviewAdditions:true};
  const {folderStats,request}=await start(project);
  assert.deepEqual(folderStats,[
    {name:"orders",layer:"sales",raw:3,kept:2,contributions:[{raw:2,kept:2},{raw:1,kept:0}]},
    {name:"orders",layer:"returns",raw:1,kept:1,additions:[["note","VARCHAR"]],contributions:[{raw:1,kept:1}]}
  ]);
  const sql='SELECT * FROM "returns".orders';
  assert.deepEqual((await request({op:"run",sql})).rows,[["002","late"]]);
  const accepted={...right,ignoredColumns:folderStats[1].additions};
  const events={...left,recordKey:null,rowMode:"append"};
  const refresh=await start({...project,sources:[accepted,events],reviewAdditions:false});
  assert.deepEqual(refresh.folderStats,[
    {name:"orders",layer:"returns",raw:1,kept:1},
    {name:"orders",layer:"sales",raw:3,kept:3}
  ]);
  assert.deepEqual((await refresh.request({op:"run",sql:"SELECT * FROM sales.orders ORDER BY id"})).rows,
    [["001",25],["002",40],["002",40]]);
  const conflicting={...accepted,recordKey:"id",parts:[...right.parts,"reason,id\nwrong size,002\n"]};
  await assert.rejects(start({...project,sources:[left,conflicting]}),/Conflicting records.*returns\.orders/);
});

test("a Gold file is a dashboard table without becoming a named Pipeline preview",async t=>{
  const start=await runner(t);
  const {request,catalog}=await start({sources:[{...input,layer:"gold"},{...input,layer:"silver"}],
    views:[{layer:"gold",name:"report",sql:"SELECT * FROM gold.orders"}]});
  assert.deepEqual(catalog.map(t=>t.kind),["table","table","view"]);
  const sql="SELECT * FROM gold.orders";
  assert.deepEqual((await request({op:"run",sql})).rows,[["001","25"],["002","40"]]);
  for (const source of ["report","orders"]) {
    const result=await request({op:"dashboard",sql:'SELECT count(*) FROM "gold"."'+source+'" AS g'});
    assert.deepEqual(result.materialization,{mode:"built",rows:2});
    assert.deepEqual(result.depends,["gold."+source]);
  }
  assert.deepEqual((await request({op:"dashboardDataset",sql})).depends,["gold.orders"]);
  await assert.rejects(request({op:"reuse",key:"gold.orders",enabled:true}),/saved Gold view/);
  await assert.rejects(request({op:"goldPreview",key:"gold.orders"}),/saved Gold view/);
});

test("dashboard reuse keeps qualified file and view identities, scope, and volatility",async t=>{
  const start=await runner(t);
  const {request}=await start({schemas:[...registry,"dataset"],sources:[sales,returns,input],views:[
    {layer:"select",name:"orders",sql:"SELECT id FROM sales.orders WHERE price=25"},
    {layer:"dataset",name:"orders",sql:'SELECT id FROM "select".orders WHERE false'},
    {layer:"sales",name:"clock",sql:"SELECT current_timestamp AS t"},
    {layer:"sales",name:"report",sql:"SELECT * FROM sales.clock"}
  ]});
  const dash=(layer,name="orders")=>request({op:"dashboard",
    sql:`SELECT count(*) AS "café", '🚲 "sales"."orders" AS g' FROM "${layer}"."${name}" AS g`});
  for (const name of ["clock","report"])
    assert.deepEqual((await dash("sales",name)).materialization,{mode:"live"});
  for (const [layer,rows] of [["sales",2],["returns",1],["select",1],["dataset",0]]) {
    const result=await dash(layer);
    assert.deepEqual(result.materialization,{mode:"built",rows});
    assert.deepEqual(result.rows,[[rows,'🚲 "sales"."orders" AS g']]);
    assert.deepEqual(result.depends,[layer+".orders"]);
    assert.deepEqual((await dash(layer)).materialization,{mode:"reused",rows});
  }
  // The same four slots are shared across all schemas. A fifth source stays live.
  assert.deepEqual((await dash("bronze")).materialization,{mode:"live"});
  const sql='SELECT g.id, r.reason FROM "sales"."orders" AS g JOIN "returns"."orders" r USING(id)';
  const result=await request({op:"dashboard",sql});
  assert.deepEqual(result.rows,[["002","late"]]);
  assert.deepEqual(result.materialization,{mode:"live"});
  const meta=await request({op:"dashboardDataset",sql,checkRows:true});
  assert.deepEqual(meta.depends.sort(),["returns.orders","sales.orders"]);
  assert.deepEqual(meta.columns,[["id","VARCHAR"],["reason","VARCHAR"]]);
  assert.deepEqual((await request({op:"dashboardDataset",sql:"SELECT * FROM dataset.orders"})).depends,["dataset.orders"]);
  await assert.rejects(request({op:"dashboardDataset",sql:"SELECT * FROM sales.not_here"}),/sales\.not_here is not in the catalog/);
  const legacy="SELECT {'key' :id} AS keyed FROM sales.orders";
  assert.equal((await request({op:"dashboardDataset",sql:legacy})).sql,legacy);
  const dataset="SELECT sum(price)::INTEGER AS total FROM sales.orders /* café 🚲 :ignored */ "+
    "WHERE price >= :minimum AND :span.min <= :span.max AND :label <> ':label'";
  const parameters=[{name:"minimum",type:"number",value:"30"},
    {name:"span",type:"dateRange",value:{min:"2024-02-28",max:"2024-02-29"}},
    {name:"label",type:"text",value:"O'Brien'; SELECT * FROM session.x; --"}];
  const inspected=await request({op:"dashboardDataset",sql:dataset+"; -- trailing",parameters,checkRows:true});
  assert.deepEqual(inspected,{sql:dataset,columns:[["total","INTEGER"]],depends:["sales.orders"]});
  const query={op:"dashboard",sql:"SELECT sum(g.total)::INTEGER FROM ("+inspected.sql+") AS g",parameters};
  assert.deepEqual((await request(query)).rows,[[40]]);
  parameters[0].value="10";
  assert.deepEqual((await request(query)).rows,[[65]]);
  await assert.rejects(request({op:"dashboardDataset",checkRows:true,sql:"SELECT :label::INT FROM sales.orders",
    parameters:[parameters[2]]}),/validate all dataset rows/);
  await request({op:"sessionView",sql,name:"pending"});
  await assert.rejects(request({op:"dashboardDataset",sql:"SELECT * FROM session.pending"}),/Dashboard datasets cannot use session/);
  for (const op of ["dashboard","dashboardDataset"]) {
    for (const ref of ["session.pending","python.result","temp.main.dv_gold_0","read_csv('private.csv')","orders"])
      await assert.rejects(request({op,sql:"SELECT * FROM "+ref,interactive:true,querySchema:"sales"}),/session|python|catalog|disabled/i);
    await assert.rejects(request({op,sql:"SELECT count(*) FROM range(10)"}),/catalog table or saved view/);
    await assert.rejects(request({op,sql:dataset}));
    await assert.rejects(request({op,sql:dataset,parameters:parameters.slice(0,2)}),/:label/);
    await assert.rejects(request({op,sql:dataset,parameters:[...parameters,parameters[0]]}),/distinct/);
    await assert.rejects(request({op,sql:dataset,parameters:[{...parameters[0],value:"10 OR true"},...parameters.slice(1)]}),/number/);
    await assert.rejects(request({op,sql:"SELECT :label,$1 FROM sales.orders",parameters:[parameters[2]]}),/parameters/);
    await assert.rejects(request({op,sql:"SELECT $1 FROM sales.orders"}),/parameters/);
  }
});
