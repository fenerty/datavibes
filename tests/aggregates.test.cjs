const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const duckdb=require("@duckdb/duckdb-wasm/blocking");
const {prepareSQL,summarySQL}=require("../src/pipeline-sql.js");
const {snapshotPipeline}=require("../src/workspace.js");
const {recipe,parseRecipe}=require("../src/project.js");

let db,connection;
before(async()=>{
  const mainModule=require.resolve("@duckdb/duckdb-wasm/dist/duckdb-base.wasm");
  db=await duckdb.createDuckDB({base:{mainModule,mainWorker:""}},new duckdb.VoidLogger(),duckdb.NODE_RUNTIME);
  await db.instantiate(()=>{});
  db.open({maximumThreads:1,spill:false});
  connection=db.connect();
  connection.query(["SET autoinstall_known_extensions=false","SET autoload_known_extensions=false",
    "SET enable_external_access=false","SET lock_configuration=true","CREATE SCHEMA silver"].join("; "));
});
after(()=>connection?.close());

function view(name,sql) {
  connection.query("CREATE VIEW silver."+name+" AS "+sql);
  const columns=connection.query("DESCRIBE silver."+name).toArray().map(row=>[row.column_name,row.column_type]);
  return {layer:"silver",name,columns};
}
const records=sql=>connection.query("SELECT COLUMNS(*)::VARCHAR FROM (\n"+sql+"\n)").toArray().map(r=>r.toJSON());
const calc=(operation,measure,as)=>({operation,measure,as});
const count=calc("count","","rows");
const sum=calc("sum","amount","net");

test("the full set shares Silver checks and grouping, keeping counts distinct from numeric conversions",()=>{
  const sales=view("sales","SELECT * FROM (VALUES "+
    "('a','001','20'),('a','001','20'),('b','001','10'),('c','1','-4'),"+
    "('d',NULL,'6'),('e','2',NULL),('f','3','bad')) t(line_id,receipt_id,amount)");
  const source="SELECT *, '2025-01-21' AS sold, 'shop' AS channel FROM silver.sales "+
    "UNION ALL SELECT 'g','004','5','2025-02-01','shop'";
  const clean=view("clean",prepareSQL(source,[...sales.columns,["sold","VARCHAR"],["channel","VARCHAR"]],
    {dedup:{key:"line_id",measure:"amount"}}));
  const aggregates=[count,sum,calc("distinct","receipt_id","receipts"),calc("avg","amount","mean"),
    calc("min","amount","low"),calc("max","amount","high"),calc("values","amount","supplied"),
    calc("values","receipt_id","identified")];
  const settings={group:"sold",period:"month",group2:"channel",aggregates};
  const sql=summarySQL(clean,{...settings,checked:true});
  assert.equal(sql.match(/TRY_CAST\("amount"/g).length,1);
  const [jan,feb]=records(sql);
  assert.deepEqual(Object.keys(jan).slice(0,10),["sold","channel",...aggregates.map(a=>a.as)]);
  assert.deepEqual(jan,{sold:"2025-01-01",channel:"shop",rows:"4",net:"32.000000",receipts:"2",mean:"8.0",
    low:"-4.000000",high:"20.000000",supplied:"4",identified:"3",net_invalid_count:"0",
    mean_invalid_count:"0",low_invalid_count:"0",high_invalid_count:"0"});
  assert.deepEqual([feb.sold,feb.rows,feb.net],["2025-02-01","1","5.000000"]);
  const [all]=records(summarySQL(clean,settings));
  assert.deepEqual([all.rows,all.supplied,all.net,all.net_invalid_count,all.receipts],["7","6","52.000000","2","4"]);
  assert.deepEqual(records(summarySQL(sales,{aggregates:[count]})),[{rows:"7"}]);
  connection.query('CREATE SCHEMA "default"; CREATE VIEW "default".clean AS SELECT * FROM silver.clean');
  const custom={...clean,layer:"default",kind:"view"};
  const across=summarySQL(custom,{...settings,checked:true});
  assert.match(across,/FROM "default"\."clean"/);
  assert.deepEqual(records(across),[jan,feb]);
  for(const t of [sales,{...sales,layer:"default",kind:"view"}])
    assert.throws(()=>summarySQL(t,{checked:true,aggregates}),/prepared view/);
});

test("quoted identifiers, internal names and separate invalid counts never leak or misbind",()=>{
  const table=view("unusual",'SELECT 2 AS total, NULL::VARCHAR AS "a""b", 4 AS dv_group, 3 AS dv_measure_1');
  const aggregates=[calc("sum",'a"b','bad"; --'),calc("sum","dv_group","dv_measure_1"),
    calc("sum","dv_measure_1","dv_group")];
  assert.deepEqual(records(summarySQL(table,{group:"total",aggregates})),[
    {total:"2",'bad"; --':null,dv_measure_1:"4.000000",dv_group:"3.000000",
      'bad"; --_invalid_count':"1",dv_measure_1_invalid_count:"0",dv_group_invalid_count:"0"}]);
});

const orders={layer:"bronze",name:"orders",columns:[["id","VARCHAR"],["amount","VARCHAR"]]};
test("generation rejects ambiguous outputs, missing fields and oversized queries",()=>{
  for (const [aggregates,aggregateIndex] of [
    [[{...sum,as:"  "}],0],[[sum,{...count,as:"a\tb"}],1],[[sum,{...count,as:" Net "}],1],[[sum,{...count,as:"ID"}],1],
    [[sum,{...count,as:"net_invalid_count"}],1],[[{...count,as:"NET_INVALID_COUNT"},sum],1]
  ]) assert.throws(()=>summarySQL(orders,{group:"id",aggregates}),{aggregateIndex});
  assert.throws(()=>summarySQL(orders,{aggregates:[count,calc("values","changed","filled")]}),/measure/);
  assert.throws(()=>summarySQL(orders,{aggregates:[count],operation:"sum"}),/only the list/);
  const measure="x".repeat(8000);
  assert.throws(()=>summarySQL({...orders,columns:[[measure,"VARCHAR"]]},
    {aggregates:[{...sum,measure}]}),/16,000/);
});

const project={name:"Sales",sources:[{name:"orders",format:"csv"}],views:[
  {layer:"silver",name:"clean",sql:"SELECT * FROM bronze.orders"},
  {layer:"gold",name:"summary",sql:"SELECT COUNT(*) AS rows FROM silver.clean"}
]};
function workspace(summary,parked=false) {
  const pipeline=snapshotPipeline({expanded:true,index:2,steps:[
    {first:orders,others:new Set(),mode:"single",leftKey:"",rightKey:""},
    {name:"clean",saved:project.views[0],columns:orders.columns.map(([name])=>({name,as:name,type:"keep",keep:true})),
      selected:0,filtering:false,filter:{name:"id",op:"eq",value:""},checking:false,dedup:{}},
    {name:"summary",saved:project.views[1],group:"",period:"none",checked:false,...summary}
  ]});
  return {drafts:[{title:"Draft",sql:"",original:""}],panel:parked?"editor":"pipeline",active:0,
    selected:"bronze.orders",chart:null,pipeline:parked?null:pipeline,others:parked?[pipeline]:[]};
}
const parse=spec=>parseRecipe(JSON.stringify(spec));

test("v21 preserves active and parked draft aliases and custom SQL alongside v19 and v20 dashboards",()=>{
  for (const parked of [true,false]) for (const manual of [true,false]) {
    const sql="SELECT count(*) FROM silver.clean -- an unfinished edit";
    const w=workspace({aggregates:[{...sum,as:"",preview:"EXCLUDED"},count,count],custom:true,sql},parked);
    const source="gold.summary";
    w.boards={active:0,items:[{name:"Sales",source,filters:[{source,column:"rows",initial:null}],
      widgets:[],...(manual?{applyMode:"manual"}:{})}]};
    const spec=recipe(project,[orders],w);
    assert.equal(spec.version,21);
    assert.doesNotMatch(JSON.stringify(spec),/EXCLUDED/);
    const {workspace:restored}=parse(spec);
    const saved=(restored.pipeline??restored.others[0]).steps[2];
    assert.deepEqual(saved.aggregates,[{...sum,as:""},count,count]);
    assert.equal(saved.customSql,sql);
    assert.equal(restored.boards.items[0].applyMode,manual?"manual":undefined);
    for (const version of [1,18,19,20]) assert.throws(()=>parse({...spec,version}),/version 21/);
  }
});

test("version 22 jobs can coexist with parked summary lists without weakening version 21",()=>{
  const first={id:crypto.randomUUID(),name:"Source",kind:"sql",target:"bronze.orders",revision:"a".repeat(64)};
  const next={...first,id:crypto.randomUUID(),name:"Review",after:[first.id],condition:"anySuccess"};
  const jobs={checks:[],runs:[],workflows:[{id:crypto.randomUUID(),name:"Review",tasks:[first,next]}]};
  const w=workspace({aggregates:[sum,count]},true);
  const spec=recipe({...project,jobs},[orders],w);
  assert.equal(spec.version,22);
  assert.deepEqual(parse(spec),spec);
  assert.throws(()=>parse({...spec,version:21}),/version 22/);
  next.condition="done";
  const old=recipe({...project,jobs},[orders],w);
  assert.equal(old.version,21);
  assert.deepEqual(parse(old),old);
});

test("strict list bounds and mutual exclusion preserve older single-operation projects",()=>{
  const legacy={operation:"count",measure:""};
  const old=recipe(project,[orders],workspace(legacy));
  assert.equal(old.version,2);
  assert.deepEqual(parse(old),old);
  assert.equal(summarySQL(orders,legacy),'SELECT count(*) AS row_count\nFROM "bronze"."orders"');
  assert.throws(()=>parse({...old,version:21}),/version 21/);
  const spec=recipe(project,[orders],workspace({aggregates:[{...sum,as:"a".repeat(64)}]}));
  assert.deepEqual(parse(spec),spec);
  const step=spec.workspace.pipeline.steps[2];
  for (const aggregates of [null,{},[],Array(9).fill(count),[null],[{...count,operation:"unsafe"}],
    [{...count,measure:"id"}],[{...sum,measure:""}],[{...sum,as:"x".repeat(65)}],[{...sum,as:"a\0b"}],[{...sum,as:null}]]) {
    step.aggregates=aggregates;
    assert.throws(()=>parse(spec));
  }
  Object.assign(step,legacy,{aggregates:[count]});
  assert.throws(()=>parse(spec));
});
