const test=require("node:test");
const assert=require("node:assert/strict");
const duckdb=require("@duckdb/duckdb-wasm/blocking");
const {readDatasets,dashboardInputs,bindDatasets,datasetTables,dashboardTables,inputsOf,
  datasetBindings,dashboardRead}=require("../src/dashboard-data.js");
const {dashboardKey,dashboardLabel,catalogKey}=require("../src/dashboard-source.js");
const {activeFilters,remapControls,clonePage}=require("../src/dashboard-layout.js");
const {readBoards,validateBoards}=require("../src/dashboard-model.js");
const {readChoice,contains}=require("../src/dashboard-choices.js");
const {dashboardSQL,optionsSQL}=require("../src/dashboard-sql.js");
const {recipe,parseRecipe}=require("../src/project.js");
const {widget}=require("../src/dashboard-presets.js");

const source="gold.trips",alias="dataset.rides";
const field={source,column:"borough"},mapped={source:alias,column:"district"};
const days={from:"2024-02-28",to:"2024-02-29"};
const locations=["O'Brien; East",null];
const data={name:"rides",sql:"SELECT borough AS district, pickup, trips FROM gold.trips",
  columns:[["district","VARCHAR"],["pickup","TIMESTAMP"],["trips","INTEGER"]],depends:[source]};
const [rides]=datasetTables({datasets:[data]});
const gold={layer:"gold",name:"trips",columns:[["borough","VARCHAR"],["pickup","TIMESTAMP"],["trips","INTEGER"]]};
const sql=`SELECT * FROM (VALUES
  ('O''Brien; East',TIMESTAMP '2024-02-27 23:59:59',1),
  ('O''Brien; East',TIMESTAMP '2024-02-28 00:00:00',2),
  (NULL,TIMESTAMP '2024-02-29 23:59:59.999999',4),
  (NULL,TIMESTAMP '2024-03-01 00:00:00',8),
  ('NULL',TIMESTAMP '2024-02-29 12:00:00',16),
  ('',TIMESTAMP '2024-02-29 12:00:00',32)
) AS t(borough,pickup,trips)`;
const total=table=>widget(table,"counter",{op:"sum",measure:"trips"});
const plain={source,name:"Trips",widgets:[total(gold)],filters:[]};
const report={...plain,name:"Week",datasets:[data],widgets:[total(gold),total(rides),total(gold),widget(gold,"text")],
  filters:[
    {...field,mode:"multi",initial:locations,mappings:[mapped],targets:[0,1]},
    {source,column:"pickup",mode:"range",initial:days,mappings:[{source:alias,column:"pickup"}]}
  ]};
const boards=board=>({active:0,items:[plain,board]});
const validate=board=>validateBoards(boards(board),[gold]);
const choices=board=>board.filters.map(({source,column,initial})=>({source,column,value:initial}));

test("dataset definitions are bounded and rechecked against worker metadata on inactive dashboards",async()=>{
  validate(report);
  const candidate=structuredClone(report);
  candidate.datasets[0].preview=[["EXCLUDED"]];
  candidate.filters[0].options=["EXCLUDED"];
  candidate.filters[0].value=["EXCLUDED"];
  const saved=readBoards(boards(candidate));
  candidate.datasets[0].columns[0][1]="EXCLUDED";
  candidate.filters[0].initial[0]="EXCLUDED";
  assert.deepEqual(saved,boards(report));
  assert.deepEqual(dashboardInputs(report),[source]);
  const extra={...data,name:"extra",depends:["gold.other"]};
  const unused={...report,datasets:[data,extra]};
  assert.deepEqual(dashboardInputs(unused),[source,"gold.other"]);
  assert.throws(()=>validate(unused),/gold.other/);
  for(const list of [
    [data,data],Array.from({length:9},(_,i)=>({...data,name:"x"+i})),
    ...[{name:"Trips"},{name:"a".repeat(64)},{sql:" "},{sql:"x".repeat(12001)},{sql:"a\0b"},
      {depends:[]},{depends:["catalog:dataset.rides"]},{depends:["session.x"]},{depends:["python.x"]},{depends:[source,source]},
      {columns:[]},{columns:[["x","DATE"],["X","INTEGER"]]},
      {columns:Array.from({length:151},(_,i)=>["x"+i,"DATE"])}].map(change=>[{...data,...change}])
  ]) assert.throws(()=>readDatasets(list));
  const requests=[];
  await bindDatasets(saved,async message=>{requests.push(message);return data;});
  assert.deepEqual(requests,[{op:"dashboardDataset",sql:data.sql}]);
  for(const changed of [{sql:data.sql+" LIMIT 1"},{columns:gold.columns},{depends:["gold.other"]}])
    await assert.rejects(bindDatasets(saved,async()=>({...data,...changed})),/rides.*Week/);
});

test("private dataset bindings follow SQL order and keep reviewed defaults separate from live values",async()=>{
  const period={name:"period",type:"dateRange",initial:{min:days.from,max:days.to}};
  const price={name:"minimum",type:"number",initial:"9007199254740993"};
  const sql=data.sql+" WHERE trips >= :minimum AND pickup::DATE BETWEEN :period.min AND :period.max -- :ignored";
  const input={...data,sql,parameters:[period,{...price,value:"EXCLUDED"}]};
  const [saved]=readDatasets([input]);
  assert.deepEqual(saved.parameters,[price,period]);
  const expected=[{name:price.name,type:price.type,value:price.initial},
    {name:period.name,type:period.type,value:{...period.initial}}];
  const [table]=datasetTables({datasets:[saved]});
  const request=dashboardRead(table,optionsSQL(table,"district"));
  assert.deepEqual(request,{sql:optionsSQL(table,"district"),parameters:expected});
  assert.doesNotMatch(request.sql,/9007199254740993|2024-02/);
  assert.equal(dashboardRead({...table,kind:"table"},"SELECT 1"),"SELECT 1");
  assert.equal(dashboardRead(rides,"SELECT 1"),"SELECT 1");
  assert.equal(datasetBindings(gold),undefined);
  assert.equal(datasetBindings({sql:"SELECT {'key' :borough} FROM gold.trips"}),undefined);
  period.initial.max="2024-03-01";
  assert.deepEqual(datasetBindings(saved),expected);
  const design=boards({...report,datasets:[saved]});
  await bindDatasets(design,async message=>{
    assert.deepEqual(message,{op:"dashboardDataset",sql,parameters:expected});
    return saved;
  });
  await assert.rejects(bindDatasets(design,async()=>{throw Error("Changed field");}),/rides.*Week.*Changed field/);
  saved.parameters[1].initial.min="2024-02-29";
  assert.deepEqual(request.parameters,expected);
  assert.notDeepEqual(dashboardRead(table,request.sql),request);
  for(const parameters of [null,[],[period],[period,period],[period,price,price],
    [period,{...price,type:"text",initial:"A\r\nB"}],[period,{...price,initial:""}],[period,{...price,type:"sql"}],[period,{...price,name:"other"}],
    [price,{...period,type:"date",initial:days.to}],[price,{...period,initial:{min:days.to,max:days.from}}]])
    assert.throws(()=>readDatasets([{...input,parameters}]));
  assert.throws(()=>readDatasets([{...data,parameters:[price]}]));
});

test("a real dataset schema and private SQL with identical names keep separate fields and dependencies",async()=>{
  const t={layer:"dataset",kind:"table",name:"rides",columns:[["id","INTEGER"]]};
  const catalog=[gold,t,{...t,layer:"session"},{...t,layer:"python"},{...t,kind:"temporary"},rides];
  const key=dashboardKey(t);
  assert.equal(key,"catalog:dataset.rides");
  assert.equal(catalogKey(key),"dataset.rides");
  assert.equal(dashboardLabel(key),"dataset.rides");
  assert.equal(dashboardLabel(alias),"rides (dashboard)");
  assert.equal(dashboardKey(gold),source);
  const wrapped={...t,layer:"catalog:dataset"};
  assert.deepEqual(dashboardTables(catalog),[gold,wrapped]);
  const board={...plain,source:key,datasets:[data],widgets:[widget(wrapped,"counter"),total(rides)],
    filters:[{source:key,column:"id",mappings:[mapped],targets:[0,1]}],
    exportSettings:{title:"Summary",widgets:[{index:0,title:"First"},{index:1,title:"Second"}],
      driver:null,groups:[],filters:[{source:key,column:"id",value:"1"},{...mapped,value:"West"}]}};
  assert.deepEqual(dashboardTables(catalog,board),[gold,wrapped,rides]);
  assert.deepEqual(inputsOf(board,key),["dataset.rides"]);
  assert.deepEqual(inputsOf(board,alias),[source]);
  assert.deepEqual(dashboardInputs(board),["dataset.rides",source]);
  validateBoards(boards(board),catalog);
  assert.throws(()=>validateBoards(boards(board),[gold]),/dataset\.rides/);
  assert.throws(()=>validateBoards(boards({...board,datasets:[]}),catalog));
  const sameName={...data,sql:"SELECT id AS district FROM dataset.rides",columns:[["district","INTEGER"]],depends:[alias]};
  const changed={...plain,datasets:[sameName]};
  validateBoards(boards(changed),catalog);
  assert.throws(()=>validateBoards(boards(changed),[gold]),/dataset\.rides/);
  await assert.rejects(bindDatasets(boards(changed),async()=>({...sameName,depends:[source]})),/sources changed/);
});

test("mapped controls reject duplicate fields, incompatible targets and non-date ranges",()=>{
  const [filter,range]=report.filters;
  const using=(...filters)=>validate({...report,filters});
  for(const targets of [[],[0],[1],[0,0,1],[1,3],[0,1,4]]) assert.throws(()=>using({...filter,targets}));
  for(const mappings of [[],[field],[mapped,mapped],[{...mapped,column:"missing"}]])
    assert.throws(()=>using({...filter,mappings}));
  assert.throws(()=>using(filter,mapped));
  assert.throws(()=>using({...range,mappings:[mapped]}),/date or timestamp/);
  assert.throws(()=>using({...range,column:"borough"}),/date or timestamp/);
  assert.throws(()=>using({...filter,initial:"single"}));
  assert.throws(()=>validate({...report,datasets:[]}));
  assert.throws(()=>validate({...report,source:alias}));
});

test("scoped controls track widget identity across page clones, reordering and removal",()=>{
  const b=structuredClone(report);
  let values=choices(b);
  const scoped=()=>activeFilters(b,values).filter(f=>f.targets);
  const replace=next=>{
    values=remapControls(b,next,values);
    b.widgets=next;
    validate(b);
  };
  assert.deepEqual(scoped(),[{...field,value:locations,targets:[0]},{...mapped,value:locations,targets:[1]}]);
  clonePage(b);
  validate(b);
  assert.deepEqual(scoped().map(f=>f.targets),[[0,4],[1,5]]);
  const [primary,secondary,unlinked,note]=b.widgets;
  replace([secondary,unlinked,note,primary]);
  assert.deepEqual(scoped().map(f=>f.targets),[[3],[0]]);
  replace([secondary,unlinked,note]);
  assert.deepEqual(scoped(),[{...mapped,value:locations,targets:[0]}]);
  assert.deepEqual(b.filters[0],{...mapped,mode:"multi",initial:locations,targets:[0]});
  Object.assign(secondary,widget(rides,"text"));
  replace([...b.widgets]);
  assert.deepEqual(scoped(),[]);
  assert.deepEqual(b.filters,[report.filters[1]]);
  assert.deepEqual(values,[{source,column:"pickup",value:days}]);
});

test("filter choices preserve SQL null, empty labels and valid calendar days exactly",()=>{
  const items=[null,"NULL",""," "," 01","1","(Missing)"];
  assert.deepEqual(readChoice(items),items);
  for(const item of items) assert(contains(items,item));
  assert(!contains(items,"01"));
  assert(contains(days,"2024-02-29 23:59:59"));
  assert(!contains(days,"2024-03-01"));
  assert(!contains(days,null));
  assert.deepEqual(readChoice({...days,rows:["EXCLUDED"]}),days);
  for(const value of [[],[null,null],["x","x"],[1],["\0"],["a".repeat(4097)],
    Array.from({length:33},(_,i)=>String(i)),{from:days.to,to:days.from},{to:days.to},
    {...days,from:"2023-02-29"},{...days,to:"2024-02-30"},{...days,to:"2024-03-01T00:00:00Z"}])
    assert.throws(()=>readChoice(value));
});

test("advanced boards and explicit list or date export filters require v19 while scalar exports remain compatible",()=>{
  const save=board=>{
    const workspace={drafts:[{title:"Query",sql:"",original:""}],active:0,panel:"dashboard",selected:source,
      pipeline:null,others:[],chart:null,status:null,boards:boards(board)};
    return recipe({name:"Trips",sources:[],views:[{layer:"gold",name:"trips",sql}]},[gold],workspace);
  };
  const exported=(filter,board=plain,index=0)=>({...board,exportSettings:{
    title:"Totals",widgets:[{index,title:"Trips"}],driver:null,groups:[],filters:[filter]
  }});
  const parse=doc=>parseRecipe(JSON.stringify(doc));
  const scalar={...field,value:null};
  const parameterized={...report,datasets:[{...data,sql:data.sql+" WHERE pickup >= :day",
    parameters:[{name:"day",type:"date",initial:days.from}]}]};
  const current=save(parameterized);
  assert.equal(current.version,32);
  assert.deepEqual(parse(current),current);
  assert.throws(()=>parse({...current,version:31}),/version 32/);
  assert.throws(()=>parse({...current,workspace:save(report).workspace}),/version 32/);
  assert.throws(()=>parse({...current,workspace:undefined}),/Version 32/);
  for(const [version,board] of [[4,plain],[5,exported(scalar)],[13,exported({...scalar,targets:[0]})],
    [19,report],[19,{...plain,datasets:[data]}],[19,{...plain,filters:[{...field,initial:null}]}],
    [19,exported({...field,value:locations})],[19,exported({source,column:"pickup",value:days})],
    [19,exported({...mapped,value:locations,targets:[1]},report,1)]]){
    const doc=save(board);
    assert.equal(doc.version,version);
    assert.deepEqual(parse(doc),doc);
    validate(board);
    assert.throws(()=>parse({...doc,version:version===19?18:19}));
  }
  assert.throws(()=>validate(exported({...field,value:days})),/date or timestamp/);
  assert.throws(()=>validate(exported({...field,value:locations},report,1)));
  assert.throws(()=>validate(exported({...mapped,value:locations,targets:[0]},report,1)));
});

test("mapped SQL applies exact lists and inclusive calendar dates to Gold and dashboard queries",async t=>{
  const mainModule=require.resolve("@duckdb/duckdb-wasm/dist/duckdb-base.wasm");
  const db=await duckdb.createDuckDB({base:{mainModule,mainWorker:""}},new duckdb.VoidLogger(),duckdb.NODE_RUNTIME);
  await db.instantiate(()=>{});
  db.open({maximumThreads:1,spill:false});
  const connection=db.connect();
  t.after(()=>connection.close());
  connection.query(["SET autoinstall_known_extensions=false","SET autoload_known_extensions=false",
    "SET enable_external_access=false","SET lock_configuration=true","CREATE SCHEMA gold",
    "CREATE VIEW gold.trips AS "+sql].join("; "));
  const rows=query=>connection.query("SELECT COLUMNS(*)::VARCHAR FROM (\n"+query+"\n)").toArray().map(r=>Object.values(r.toJSON()));
  const active=activeFilters(report,choices(report));
  for(const [i,table] of [gold,rides,gold].entries()){
    const widget=report.widgets[i];
    const filters=active.filter(f=>f.source===widget.source && (!f.targets || f.targets.includes(i)));
    assert.deepEqual(rows(dashboardSQL(table,widget,filters)),[[i===2?"54":"6"]]);
  }
  assert.deepEqual(rows(optionsSQL(rides,"district")),[[""],["NULL"],["O'Brien; East"],[null]]);
  for(const [value,total] of [[[null],"12"],[["NULL",""],"48"],[["O'Brien; East",""],"35"]])
    assert.deepEqual(rows(dashboardSQL(rides,report.widgets[1],[{...mapped,value}])),[[total]]);
  assert.throws(()=>dashboardSQL(rides,total(rides),[{...mapped,value:days}]),/date/);
  assert.throws(()=>dashboardSQL(rides,total(rides),[{...mapped,value:Array.from({length:8},(_,i)=>"x".repeat(2500)+i)}]),/16,000/);
});
