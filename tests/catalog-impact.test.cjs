const test = require("node:test");
const assert = require("node:assert/strict");
const {catalogImpact,qualityScope} = require("../src/catalog-impact.js");
const {inputsOf}=require("../src/dashboard-data.js");

const input = "bronze.receipts", detail = "silver.lines", rollup = "gold.sales";
const from = (table,column) => ({complete:true,inputs:[{table,column}]});
const columns = (...names) => names.map(name => [name,"INTEGER"]);
const catalog = [
  {layer:"bronze",name:"receipts",columns:columns("id","price.usd","flag"),depends:[]},
  {layer:"silver",name:"lines",columns:columns("key","amount"),depends:[input],
    lineage:[from(input,"id"),from(input,"price.usd")]},
  {layer:"gold",name:"sales",columns:columns("sale","gross","tax","net"),depends:[detail],
    lineage:[from(detail,"key"),from(detail,"amount"),{complete:true,inputs:[]},from(detail,"amount")]}
];
const annotations = [
  {table:rollup,column:"sale",expectations:[{type:"relationship",source:input,sourceColumn:"id"}]},
  {table:rollup,column:"net",expectations:[{type:"balance",totalColumn:"gross",subtract:"tax"}]},
  {table:rollup,column:"gross",expectations:[{type:"reconcile",key:"sale",source:detail,sourceKey:"key",measure:"amount"}]},
  {table:input,column:"flag",expectations:[{type:"accepted_values",values:["PRIVATE_RULE_VALUE"]}]}
];
const boards = {items:[{
  name:"Sales",source:rollup,filters:[{source:rollup,column:"sale"}],
  widgets:[
    {source:rollup,title:"Total",kind:"counter",op:"sum",measure:"gross",group:null},
    {source:rollup,title:"Rows",kind:"counter",op:"count",measure:null,group:null},
    {source:rollup,title:"By sale",kind:"bar",op:"count",measure:null,group:"sale"},
    {source:rollup,title:"Receipts",kind:"table",op:"count",measure:null,group:null}
  ],
  exportSettings:{title:"PRIVATE_REPORT",widgets:[{index:0,title:"PRIVATE_TITLE"}],
    filters:[{source:rollup,column:"sale",value:"PRIVATE_CHOICE"}]}
}]};
const impact = (table,column) => catalogImpact({catalog,annotations,boards},table,column);

test("impact expands measures, threshold dimensions and filter scope without exposing formulas or values",()=>{
  const source=rollup;
  const dimension={source,name:"band",kind:"dimension",column:"sale",threshold:"100",
    below:"PRIVATE_LOW",otherwise:"PRIVATE_HIGH"};
  const calculations=[dimension,
    {source,kind:"measure",name:"difference",op:"difference",left:{column:"gross"},right:{column:"tax"}},
    {source,kind:"measure",name:"margin",op:"ratio",left:{measure:"difference"},right:{column:"net"}}];
  const layout={name:"Calculated",source,calculations,
    widgets:[
      {source,title:"Ratio",kind:"counter",op:"calculated",measure:"margin",group:null},
      {source,title:"Breakdown",kind:"pivot",op:"count",group:"gross",split:"band"},
      {source,title:"Grouped",kind:"bar",op:"count",group:"band"},
      {source,title:"Restricted",kind:"counter",op:"count",fixedFilter:{column:"band",value:"PRIVATE_LOW"}}
    ],
    filters:[{source,column:"band"}],
    exportSettings:{widgets:[{index:2,title:"Public"}],filters:[{source,column:"band",value:"PRIVATE_LOW"}]}};
  const uses=column=>catalogImpact({catalog,boards:{items:[layout]}},rollup,column).charts;
  assert.deepEqual(uses("sale").map(c=>c.kind),["pivot","bar","counter","filter","exportFilter"]);
  assert.deepEqual(uses("gross").map(c=>c.title),["Ratio","Breakdown"]);
  for(const name of ["tax","net"]) assert.deepEqual(uses(name).map(c=>c.title),["Ratio"]);
  assert.doesNotMatch(JSON.stringify([...uses("sale"),...uses("tax")]),/PRIVATE|difference|threshold/);
});

test("column impact and required export checks keep matching private and catalog dataset names distinct",()=>{
  const key="dataset.sales",direct="catalog:dataset.sales";
  const file={layer:"dataset",kind:"table",name:"sales",columns:columns("quantity"),depends:[]};
  const layout={name:"Reports",source:direct,datasets:[{name:"sales",columns:columns("gross"),depends:[rollup]}],
    widgets:[{kind:"table",source:direct,title:"Records"},{kind:"table",source:key,title:"Summary"}],
    filters:[{source:key,column:"gross",mappings:[{source:direct,column:"quantity"}]}]};
  const model={catalog:[...catalog,file],boards:{items:[layout]}};
  const uses=(table,column)=>catalogImpact(model,table,column).charts.map(c=>[c.title,c.via,c.scope]);
  assert.deepEqual(uses(key,"quantity"),[["Records",key,"column"],["gross",key,"column"]]);
  assert.deepEqual(uses(rollup,"gross"),[["Summary",rollup,"possible"],["gross",rollup,"possible"]]);
  const guard={table:key,expectations:[{type:"nonempty",blockExport:true}]};
  const state={...model,project:{annotations:[guard]},quality:[]};
  const issues=source=>qualityScope(state,inputsOf(layout,source).map(source=>({source}))).issues;
  assert.deepEqual(issues(key),[]);
  assert.equal(issues(direct)[0].blocked,true);
  assert.equal(issues(direct)[0].table,key);
});

test("table impact keeps the shortest path and exposes the Bronze boundary once", () => {
  const trace = impact(rollup);
  assert.deepEqual(trace.upstream.map(r=>[r.table,r.depth]),[[detail,1],[input,2]]);
  assert.deepEqual(trace.boundaries,[input]);
  assert.deepEqual(impact(input).boundaries,[input]);
  assert.deepEqual(impact(rollup,"tax").boundaries,[]);
  assert.deepEqual(impact(rollup,"gross").boundaries,[input]);
  const direct = [...catalog.slice(0,2),{...catalog[2],depends:[detail,input]}];
  const downstream = catalogImpact({catalog:direct},input);
  assert.deepEqual(downstream.downstream.map(r=>[r.table,r.depth]),[[detail,1],[rollup,1]]);
  assert.equal(downstream.complete,true);
  assert.throws(()=>impact("bronze.unknown"),/table/);
  assert.throws(()=>impact(input,"price"),/column/);
});

test("checks include both sides of relationships, balances and reconciliations without duplicate targets",()=>{
  const checks = (table,column) => impact(table,column).checks
    .filter(r=>r.scope==="column").map(r=>[r.type,r.table,r.column,r.via,r.depth]);
  assert.deepEqual(checks(input,"id"),[
    ["relationship",rollup,"sale",input,0],
    ["reconcile",rollup,"gross",detail,1]
  ]);
  assert.deepEqual(checks(input,"price.usd"),[
    ["balance",rollup,"net",rollup,2],
    ["reconcile",rollup,"gross",detail,1]
  ]);
  assert.deepEqual(checks(rollup,"tax"),[["balance",rollup,"net",rollup,0]]);
  assert.deepEqual(checks(rollup,"sale").map(([type])=>type),["relationship","reconcile"]);
  assert.ok(impact(input).checks.every(c=>c.scope==="table"));
  assert.doesNotMatch(JSON.stringify(impact(input)),/PRIVATE/);
});

test("downstream charts, detail tables and filter bindings carry no saved choices",()=>{
  const trace = impact(input,"id");
  assert.deepEqual(trace.charts.map(c=>[c.kind,c.title,c.scope,c.depth]),[
    ["counter","Total","possible",2],
    ["counter","Rows","possible",2],
    ["bar","By sale","column",2],
    ["table","Receipts","column",2],
    ["filter","sale","column",2],
    ["exportFilter","sale","column",2]
  ]);
  assert.doesNotMatch(JSON.stringify(trace),/PRIVATE/);
  assert.deepEqual(impact(rollup,"gross").charts.map(c=>[c.index,c.exported]),[[0,true],[3,undefined]]);
  assert.deepEqual(impact(rollup,"sale").charts.map(c=>c.kind),["bar","table","filter","exportFilter"]);
  assert.deepEqual(impact(rollup,"net").charts.map(c=>c.kind),["table"]);
});

test("an unprojected field discloses table-only uses and unresolved expressions without claiming value lineage",()=>{
  const flag = impact(input,"flag");
  assert.deepEqual(flag.downstream,[]);
  assert.ok(flag.related.every(item=>item.complete));
  assert.equal(flag.related.length,2);
  assert.ok(flag.charts.every(item=>item.scope==="possible"));
  const broken = [...catalog.slice(0,2),{...catalog[2],lineage:[{complete:false,inputs:[]}]}];
  const partial = catalogImpact({catalog:broken,boards},input,"id");
  assert.equal(partial.complete,false);
  assert.deepEqual(partial.related,[{table:rollup,depth:2,complete:false}]);
  assert.ok(partial.charts.every(item=>item.scope==="possible"));
  assert.equal(catalogImpact({catalog:broken},rollup,"sale").complete,false);
});

test("detail tables read the first 150 columns and an additional sort field",()=>{
  const wide = [{layer:"gold",name:"sales",columns:columns(...Array.from({length:152},(_,i)=>"c"+i)),depends:[]}];
  const layout = {items:[{name:"Wide",widgets:[{kind:"table",source:rollup,title:"Wide",group:"c151"}]}]};
  const hits = column => catalogImpact({catalog:wide,boards:layout},rollup,column).charts.length;
  assert.equal(hits("c149"),1);
  assert.equal(hits("c150"),0);
  assert.equal(hits("c151"),1);
  const fixedFilter={column:"c150",value:"PRIVATE"};
  layout.items[0].widgets[0].fixedFilter=fixedFilter;
  layout.items[0].widgets.push({kind:"counter",op:"count",title:"Rows",source:rollup,fixedFilter});
  const filtered=catalogImpact({catalog:wide,boards:layout},rollup,"c150");
  assert.deepEqual(filtered.charts.map(c=>c.kind),["table","counter"]);
  assert.doesNotMatch(JSON.stringify(filtered),/PRIVATE/);
});
