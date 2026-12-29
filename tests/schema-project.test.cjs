const test=require("node:test");
const assert=require("node:assert/strict");
const {addSchema,schemaNames,relationKind,isRelationName,sourceKey,sourceLayer}=require("../src/schemas.js");
const {parseRecipe,projectDocument,recipe,queryOf}=require("../src/project.js");
const {planTasks,failedBaseline,planRepair}=require("../src/job-repair.js");

const empty={sources:[],views:[]};
const read=spec=>parseRecipe(JSON.stringify(spec));
const workspace={drafts:[{title:"New query",sql:"",original:""}],panel:"editor",
  selected:"",active:0,pipeline:null,others:[],chart:null,status:null};

test("empty schemas and custom targets round-trip in both formats without upgrading old projects",()=>{
  for(const w of [null,workspace]){
    const legacy=recipe(empty,[],w);
    assert.equal(legacy.version,w?2:1);
    assert.equal("schemas" in legacy,false);
    assert.deepEqual(read(legacy),legacy);
    const p=addSchema(empty,"sales");
    assert.equal(empty.schemas,undefined);
    const {spec,json}=projectDocument(p,[],w);
    assert.equal(spec.version,23);
    assert.deepEqual(parseRecipe(json),spec);
    assert.deepEqual(spec.schemas,["bronze","silver","gold","sales"]);
    assert.throws(()=>read({...legacy,schemas:spec.schemas}),/version 23/);
    assert.throws(()=>read({...spec,schemas:undefined}),/version 23/);
  }
});

test("schema membership and object identity remain strict across format boundaries",()=>{
  const columns=[["id","INTEGER"]];
  const layer="s".repeat(63),name="t".repeat(63);
  const project=addSchema(empty,layer);
  const v={layer,name,sql:"SELECT 1 AS id"},target=layer+"."+name;
  const w={...workspace,selected:target,drafts:[{...workspace.drafts[0],target,layer,name}]};
  const {spec}=projectDocument({...project,views:[v]},[{...v,columns}],w);
  assert.deepEqual(read(spec),spec);
  assert.equal(isRelationName(target),true);
  assert.equal(queryOf({...v,columns}),'SELECT *\nFROM "'+layer+'"."'+name+'";');
  assert.throws(()=>read({...spec,views:[v,v]}),/Duplicate table/);
  assert.throws(()=>read({...spec,views:[{...v,layer:"missing"}]}),/Invalid view/);
  assert.throws(()=>read({...spec,views:[{...v,kind:"table"}]}),/Invalid view/);
  assert.throws(()=>read({...spec,version:2,schemas:undefined}),/Invalid view/);
  assert.throws(()=>read({...spec,inputs:[{name:"a",format:"csv",columns,layer:"sales"}]}),/Invalid input/);
  const original=read({...spec,workspace:undefined,views:[{...v,layer:"bronze"}]});
  assert.throws(()=>read({...original,inputs:[{name,columns,format:"csv"}]}),/Duplicate table/);
  assert.equal(relationKind({...v,layer:"bronze",kind:"view"}),"view");
  assert.equal(relationKind({layer:"bronze",name}),"table");
});

test("catalog names are bounded and reserved schemas cannot shadow local-only objects",()=>{
  for(const name of ["main","temp","system","memory","pg_catalog","information_schema",
      "session","python","bronze","Gold","a.b","a\"","1a","",false,null,"x".repeat(64)])
    assert.throws(()=>addSchema(empty,name));
  const schemas=[...schemaNames(empty),...Array.from({length:61},(_,i)=>"s"+i)];
  assert.equal(schemaNames({schemas}).length,64);
  assert.throws(()=>addSchema({schemas},"overflow"),/64/);
  assert.throws(()=>schemaNames({schemas:[]}),/64/);
  assert.deepEqual(schemaNames({schemas:["sales"]}),["sales"]);
  for (const version of [1,23,24,25,26])
    assert.throws(()=>schemaNames({version,schemas:["sales"]}),/required/);
});

test("qualified files keep separate contracts, including implicit Bronze and folder inputs",()=>{
  const schemas=[...schemaNames(empty),"sales","returns"];
  const sources=[
    {name:"orders",format:"csv",file:"PRIVATE_FILE"},
    {layer:"sales",name:"orders",format:"csv",csv:{types:[["price","integer"]]},renames:[["id","code"]]},
    {layer:"returns",name:"orders",format:"parquet",pattern:"returns-*.parquet",recordKey:"id",files:["PRIVATE_ROWS"]}
  ];
  const catalog=[
    {layer:"returns",name:"orders",kind:"table",columns:[["id","INTEGER"]]},
    {layer:"bronze",name:"orders",kind:"table",columns:[["id","VARCHAR"]]},
    {layer:"sales",name:"orders",kind:"table",columns:[["id","VARCHAR"],["price","BIGINT"]]}
  ];
  const project={schemas,sources,views:[{layer:"sales",name:"total",sql:"SELECT sum(price) FROM sales.orders"}]};
  assert.equal(sourceLayer(sources[0]),"bronze");
  assert.deepEqual(sources.map(sourceKey),["bronze.orders","sales.orders","returns.orders"]);
  for (const w of [null,{...workspace,selected:"returns.orders"}]) {
    const {spec,json}=projectDocument(project,catalog,w);
    assert.equal(spec.version,24);
    assert.deepEqual(parseRecipe(json),spec);
    assert.deepEqual(spec.schemas,schemas);
    assert.deepEqual(spec.inputs.map(s=>s.layer),["bronze","sales","returns"]);
    assert.deepEqual(spec.inputs.map(s=>s.columns),[catalog[1].columns,catalog[2].columns,catalog[0].columns]);
    assert.equal(spec.inputs[2].recordKey,"id");
    assert.deepEqual(spec.inputs[1].renames,sources[1].renames);
    assert.doesNotMatch(json,/PRIVATE/);
  }
  const bronze={sources:[{...sources[0],layer:"bronze"}],views:[]};
  const {spec:old}=projectDocument(bronze,catalog);
  assert.equal(old.version,1);
  assert.equal("layer" in old.inputs[0],false);
  assert.equal(projectDocument({...bronze,schemas},catalog).spec.version,23);
  assert.throws(()=>recipe(project,catalog.slice(1)),/returns\.orders/);
});

test("version 24 requires an explicit registry and at least one non-Bronze local input",()=>{
  const input={layer:"gold",name:"orders",format:"csv",columns:[["id","VARCHAR"]]};
  const {spec}=projectDocument({sources:[input],views:[]},[input]);
  assert.equal(spec.version,24);
  assert.deepEqual(spec.schemas,schemaNames(empty));
  assert.deepEqual(read(spec),spec);
  const bronze={...input,layer:"bronze"};
  for (const changes of [
    {schemas:undefined},{sample:true},{version:23},{inputs:[]},{inputs:[bronze]},
    {sample:true,inputs:[{...input,name:"rides_a"}]},
    {inputs:[input,input]},{views:[{layer:"gold",name:"orders",sql:"SELECT 1"}]},
    ...[undefined,null,"","sales","system","Gold","bronze.other"].map(layer=>({inputs:[input,{...bronze,layer}]})),
    {inputs:[{...input,schema:"gold"}]},{inputs:[{...input,kind:"table"}]}
  ]) assert.throws(()=>read({...spec,...changes}));
  const source="gold.orders";
  const board={name:"Report",source,filters:[],widgets:[]};
  const w={...workspace,selected:source,panel:"dashboard",boards:{active:0,items:[board]}};
  assert.throws(()=>read({...spec,name:"Test",workspace:w}),/needs the saved view gold\.orders/);
});

test("query schemas survive empty, example, legacy and custom inputs without changing older contracts",()=>{
  const table={layer:"bronze",name:"rides_a",format:"csv",kind:"table",columns:[["id","VARCHAR"]]};
  const sales={...table,layer:"sales"};
  const scoped={...workspace.drafts[0],querySchema:"bronze",originalQuerySchema:"silver"};
  for(const [project,catalog] of [
    [empty,[]],
    [{...empty,demo:true,sources:[table]},[table]],
    [{...empty,sources:[{name:"rides_a",format:"csv"}]},[table]],
    [{...addSchema(empty,"sales"),sources:[table,sales]},[table,sales]]
  ]) {
    const selected=catalog.length?"bronze.rides_a":"";
    const w={...workspace,selected,drafts:[scoped,{...workspace.drafts[0],originalQuerySchema:"gold"}]};
    const {spec}=projectDocument(project,catalog,w);
    assert.equal(spec.version,25);
    assert.deepEqual(spec.schemas,schemaNames(project));
    assert.deepEqual(spec.inputs.map(i=>i.layer),catalog.map(t=>t.layer));
    assert.deepEqual(read(spec).workspace.drafts,w.drafts);
    assert.ok(projectDocument(project,catalog).spec.version<25);
    assert.throws(()=>read({...spec,workspace:undefined}));
    assert.throws(()=>read({...spec,workspace:{...workspace,selected}}),/Query schemas/);
    if(project.demo) assert.throws(()=>read({...spec,inputs:[{...spec.inputs[0],layer:"gold"}]}),/cycling/);
    if(spec.inputs.length>1) assert.throws(()=>read({...spec,version:24}),/Query schemas/);
    for(const key of ["querySchema","originalQuerySchema"]) for(const name of ["unknown","python","",false,null]){
      const drafts=[{...scoped,[key]:name}];
      assert.throws(()=>read({...spec,workspace:{...w,drafts}}));
    }
  }
  for(const key of ["querySchema","originalQuerySchema"]){
    const w={...workspace,drafts:[{...workspace.drafts[0],[key]:"bronze"}]};
    const {spec}=projectDocument(empty,[],w);
    assert.equal(spec.version,25);
    assert.throws(()=>read({...spec,version:23}),/Query schemas/);
    assert.throws(()=>read({...spec,version:2,schemas:undefined}),/Query schemas/);
  }
});

test("a view in bronze remains a view for job repair and volatile reads cannot be reused",async()=>{
  const t={layer:"bronze",kind:"view",name:"stamp",depends:[],columns:[["x","INTEGER"]]};
  const second={...t,layer:"sales"};
  const views=[{layer:t.layer,name:t.name,sql:"SELECT random() AS x"},
    {layer:second.layer,name:second.name,sql:"SELECT 1 AS x"}];
  const opts={project:{...addSchema(empty,"sales"),views},catalog:[t,second]};
  const prior=failedBaseline(await planTasks(opts),["succeeded","failed"]);
  const repair=planRepair(prior,await planTasks(opts));
  assert.ok(repair.eligible);
  assert.deepEqual(repair.rerun,["sql:bronze.stamp","sql:sales.stamp"]);
});

test("version 26 supports file and view dashboards alongside legacy, demo and scoped queries",()=>{
  const table={layer:"bronze",name:"rides_a",format:"csv",kind:"table",columns:[["id","VARCHAR"]]};
  const report={layer:"gold",name:"rides",sql:"SELECT 1 AS id"};
  const summary={...report,layer:"silver"};
  const dataset={...table,layer:"dataset"};
  const scoped={...workspace.drafts[0],querySchema:"silver",originalQuerySchema:"bronze"};
  for(const [project,catalog,selected,source] of [
    [{sources:[],views:[summary,report]},[],"silver.rides","silver.rides"],
    [{demo:true,sources:[table],views:[report]},[table],"bronze.rides_a","bronze.rides_a"],
    [{sources:[{name:table.name,format:"csv"}],views:[report]},[table],"bronze.rides_a","bronze.rides_a"],
    [{sources:[{...table,layer:"gold"}],views:[report]},[{...table,layer:"gold"}],"gold.rides_a","gold.rides_a"],
    [{...addSchema(empty,"dataset"),sources:[table,dataset],views:[report]},[table,dataset],
      "dataset.rides_a","catalog:dataset.rides_a"]
  ]) for (const drafts of [[scoped],workspace.drafts]) {
    const board={name:"Overview",source,filters:[],widgets:[]};
    const w={...workspace,selected,panel:"dashboard",drafts,boards:{active:0,items:[board]}};
    const {spec}=projectDocument(project,catalog,w);
    assert.equal(spec.version,26);
    assert.deepEqual(read(spec),spec);
    assert.deepEqual(spec.schemas,schemaNames(project));
    assert.deepEqual(spec.inputs.map(i=>i.layer),catalog.map(t=>t.layer));
    assert.ok(projectDocument(project,catalog).spec.version<26);
    const legacy={...w,boards:{active:0,items:[{...board,source:"gold.rides"}]}};
    assert.ok(projectDocument(project,catalog,legacy).spec.version<26);
    assert.throws(()=>read({...spec,workspace:legacy}),/Version 26/);
    assert.throws(()=>read({...spec,version:25,workspace:{...w,drafts:[scoped]}}),/needs the saved view/);
    assert.throws(()=>read({...spec,workspace:undefined}),/Version 26/);
    assert.throws(()=>read({...spec,workspace:{...w,drafts:[{...scoped,querySchema:"missing"}]}}),/schema/);
    assert.throws(()=>read({...spec,workspace:{...w,boards:undefined}}),/Version 26/);
  }
});
