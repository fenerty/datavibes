const test=require("node:test");
const assert=require("node:assert/strict");
const {keyOf,parseRecipe,projectDocument}=require("../src/project.js");
const {readWorkspace,snapshotPipeline}=require("../src/workspace.js");
const {schemaNames,addSchema}=require("../src/schemas.js");

const read=spec=>parseRecipe(JSON.stringify(spec));
const table={layer:"default",kind:"table",name:"orders",format:"csv",columns:[["id","VARCHAR"]]};
const project={name:"Orders",schemas:["default"],sources:[table],views:[]};
const workspace={panel:"pipeline",selected:keyOf(table),active:0,drafts:[{title:"SQL",sql:"",original:""}],
  others:[],pipeline:null,chart:null,status:null};
const source={first:table,others:new Set(),mode:"single",leftKey:"",rightKey:"",custom:false};
const path=(...steps)=>snapshotPipeline({steps,index:steps.length-1,expanded:true});

test("an independent project preserves one schema without adding compatibility names or inventing an input",()=>{
  const pipeline=path(source);
  const medallion={...workspace,pipeline};
  for(const w of [null,medallion]){
    const {spec}=projectDocument(project,[table],w);
    assert.equal(spec.version,27);
    assert.deepEqual(spec.schemas,["default"]);
    assert.deepEqual(read(spec),spec);
    assert.equal(spec.inputs[0].layer,"default");
    assert.equal(spec.workspace?.pipeline.steps[0].layer,undefined);
    for(const version of [23,24,25,26]) assert.throws(()=>read({...spec,version}));
    for(const layer of [undefined,"bronze","sales"]) assert.throws(()=>read({...spec,inputs:[{...spec.inputs[0],layer}]}));
    for(const schemas of [[],["default","default"],["session"],["default","python"]]) assert.throws(()=>read({...spec,schemas}));
  }
  const empty={...project,sources:[]};
  assert.deepEqual(projectDocument(empty,[]).spec,{version:27,schemas:["default"],sample:false,inputs:[],views:[]});
  assert.deepEqual(schemaNames(addSchema(empty,"sales")),["default","sales"]);
  assert.throws(()=>projectDocument({...project,sources:[{name:"orders",format:"csv"}]},[{...table,layer:"bronze"}]));
  const legacy={...empty,schemas:[...schemaNames({}),"default"]};
  const {spec}=projectDocument(legacy,[]);
  assert.equal(spec.version,23);
  assert.throws(()=>read({...spec,version:27}),/Version 27/);
});

test("active or parked flexible paths upgrade full saves only, keeping demo, dashboard and query bindings",()=>{
  const file={...table,name:"rides_a",layer:"bronze"};
  const demo={demo:true,sources:[{name:file.name,format:"csv"}],views:[]};
  const selected=keyOf(file), legacy=path({...source,first:file});
  const flexible=path({...source,first:file,name:"",layer:"silver",custom:true,sql:""});
  const boards={active:0,items:[{name:"Rides",source:selected,filters:[],widgets:[]}]};
  const drafts=[{...workspace.drafts[0],querySchema:"silver",originalQuerySchema:"bronze"}];
  for(const [pipeline,other] of [[legacy,flexible],[flexible,legacy]]){
    const w={...workspace,pipeline,others:[other],selected,drafts,boards};
    const {spec}=projectDocument(demo,[file],w);
    assert.equal(spec.version,27);
    assert.deepEqual(read(spec).workspace,w);
    assert.equal(spec.inputs[0].layer,"bronze");
    assert.throws(()=>read({...spec,version:26}),/version 27/);
    assert.throws(()=>read({...spec,workspace:undefined}),/Version 27/);
    assert.equal(projectDocument(demo,[file],{...w,pipeline:legacy,others:[]}).spec.version,26);
    assert.equal(projectDocument(demo,[file]).spec.version,1);
  }
});

test("v34 keeps Prepare formulas on active and parked paths, even with custom SQL and dashboard settings",()=>{
  const file={...table,layer:"bronze",columns:[["qty","INTEGER"],["price","VARCHAR"]]};
  const selected=keyOf(file);
  const sales={sources:[{name:file.name,format:"csv"}],views:[]};
  const first={...source,first:file};
  const prepare={name:"lines",selected:0,columns:[
    {name:"qty",as:"units",type:"keep",keep:true},{name:"price",as:"cost",type:"number",keep:false}],
    filter:{name:"qty",op:"eq",value:""},filtering:false,checking:false,dedup:{},
    formulas:[{as:"gross",left:"qty",op:"multiply",right:{column:"price"}},
      {as:"",left:"qty",op:"divide",right:{number:"-"}}]};
  const pipeline=path(first,prepare);
  prepare.formulas[0].right.column="changed";
  assert.equal(pipeline.steps[1].formulas[0].right.column,"price");
  const active={...workspace,selected,pipeline};
  const {spec}=projectDocument(sales,[file],active);
  assert.equal(spec.version,34);
  assert.equal(spec.inputs[0].layer,"bronze");
  assert.equal(projectDocument(sales,[file]).spec.version,1);
  assert.deepEqual(read(spec).workspace,active);
  const sourceOnly=path(first);
  assert.throws(()=>read({...spec,workspace:{...active,pipeline:sourceOnly}}),/formulas.*34/);
  for(const change of [
    steps=>{steps[0].formulas=steps[1].formulas;},
    steps=>{steps[1].formulas[0].left="units";},
    steps=>{steps[1].formulas[0].right.column="cost";}
  ]){
    const copy=structuredClone(spec);
    change(copy.workspace.pipeline.steps);
    assert.throws(()=>read(copy),/Invalid workspace/);
  }
  const draft=structuredClone(pipeline);
  draft.steps[1].customSql="SELECT ";
  draft.steps[1].formulas.push({as:"next",left:"",op:"multiply",right:{column:""}});
  const board={name:"Sales",source:selected,filters:[],widgets:[]};
  for(const [version,settings] of [
    [31,{widgets:[{source:selected,title:"Lines",kind:"counter",measure:null,group:null,op:"count",sort:"value",
      limit:10,width:"half",color:"blue",fixedFilter:{column:"qty",value:"1"}}]}],
    [32,{datasets:[{name:"busy",sql:"SELECT qty FROM bronze.orders WHERE qty >= :min_qty",
      columns:[file.columns[0]],depends:[selected],parameters:[{name:"min_qty",type:"number",initial:"1"}]}]}],
    [33,{calculations:[{source:selected,name:"size",kind:"dimension",column:"qty",threshold:"2",below:"One",otherwise:"Many"}]}]
  ]){
    const w={...active,pipeline:sourceOnly,others:[draft],boards:{active:0,items:[{...board,...settings}]}};
    const doc=projectDocument(sales,[file],w).spec;
    assert.equal(doc.version,34);
    assert.deepEqual(read(doc).workspace,w);
    assert.throws(()=>read({...doc,version}),/formulas.*34/);
    assert.equal(projectDocument(sales,[file],{...w,others:[]}).spec.version,version);
  }
});

test("all three steps preserve qualified view links, unfinished edits and only authored SQL",()=>{
  const layer="s".repeat(63),name="t".repeat(63);
  const view={layer,name,sql:'SELECT * FROM "default".orders'};
  const clean={...view,layer:"default"};
  const summary={layer,name:"summary",sql:"SELECT count(*) FROM "+keyOf(clean)};
  const full={...project,schemas:["default",layer],views:[view,clean,summary]};
  const first={...view,kind:"view",columns:table.columns};
  const pipeline=path(
    {...source,layer,name,first:table,right:first,others:new Set([first]),saved:view,sql:"EXCLUDED_GENERATED"},
    {layer:clean.layer,name,saved:clean,selected:0,columns:[{name:"id",as:"id",type:"keep",keep:true}],
      filter:{name:"id",op:"eq",value:""},filtering:false,checking:false,dedup:{key:"id"},custom:true,sql:clean.sql},
    {layer,name:"new draft",saved:summary,group:"",period:"none",checked:false,measure:"",operation:"count",
      custom:true,sql:"SELECT ",stats:{rows:["EXCLUDED_ROWS"]}}
  );
  const {spec,json}=projectDocument(full,[table,first],{...workspace,pipeline});
  assert.equal(spec.version,27);
  assert.doesNotMatch(json,/EXCLUDED/);
  assert.equal(keyOf(first).length,127);
  const restored=read(spec).workspace.pipeline;
  assert.deepEqual(restored,pipeline);
  assert.deepEqual(restored.steps.map(s=>s.saved),full.views.map(keyOf));
  assert.deepEqual(restored.steps.map(s=>s.customSql),[null,clean.sql,"SELECT "]);
  for (const i of [0,1,2]) {
    const draft=structuredClone(pipeline);
    draft.index=i;
    draft.steps.splice(i+1);
    draft.steps[i].layer=i===1?layer:"default";
    const {spec:changed}=projectDocument(full,[table,first],{...workspace,pipeline:draft});
    assert.deepEqual(read(changed).workspace.pipeline,draft);
    assert.equal(draft.steps[i].saved,keyOf(full.views[i]));
    assert.notEqual(draft.steps[i].layer,full.views[i].layer);
  }
  const mismatch=structuredClone(spec);
  mismatch.workspace.pipeline.steps[1].layer=layer;
  assert.throws(()=>read(mismatch),/saved prepared view/);
  const steps=spec.workspace.pipeline.steps;
  steps[0].mode="inner";
  steps[0].first=keyOf(view);
  steps[0].right=keyOf(clean);
  steps[0].others=[];
  steps[0].saved=null;
  steps.splice(1);
  spec.workspace.pipeline.index=0;
  assert.deepEqual(read(spec),spec); // Join keys are still blank.
  for(const change of [
    {layer:"missing"},{first:"missing.orders"},{first:"session.orders"},{right:null},
    {right:keyOf(view)},{others:["default.missing"]},{layer:"default",saved:keyOf(table)},{saved:"default"},
    {saved:layer+".missing"},{name:"x".repeat(64)},{mode:"union"},{layer:undefined}
  ]) {
    const invalid=structuredClone(spec);
    Object.assign(invalid.workspace.pipeline.steps[0],change);
    assert.throws(()=>read(invalid));
  }
  for(const i of [0,1,2]){
    const mixed=structuredClone(pipeline);
    delete mixed.steps[i].layer;
    assert.throws(()=>readWorkspace({...workspace,pipeline:mixed}),/Invalid workspace/);
  }
});
