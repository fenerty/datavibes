const test=require("node:test");
const assert=require("node:assert/strict");
const {examples,parseRecipe,projectDocument}=require("../src/project.js");
const {readWorkspace}=require("../src/workspace.js");
const {writeNotebookSource}=require("../src/notebook-source.js");

const empty={sources:[],views:[]};
const notebook={name:"Mileage",active:1,cells:[
  {type:"text",source:"Two routes\n<em>What counts?</em>"},
  {type:"sql",source:"SELECT sum("},
  {type:"sql",source:""}
]};
const workspace={panel:"notebook",selected:"",notebook,chart:null,pipeline:null,others:[],
  active:0,drafts:[{title:"Editor",sql:"SELECT 1",original:""}]};

test("the notebook keeps only ordered sources and selection, even with no tables",()=>{
  const input=structuredClone(workspace);
  input.notebook.name="  Mileage  ";
  input.notebook.runOnOpen=true;
  Object.assign(input.notebook.cells[1],{rows:[["PRIVATE_ROW"]],error:"PRIVATE_FAILURE",status:"failed"});
  const {spec,json}=projectDocument(empty,[],input);
  assert.equal(spec.version,9);
  assert.equal(spec.workspace.panel,"notebook");
  assert.deepEqual(spec.workspace.notebook,notebook);
  assert.doesNotMatch(json,/PRIVATE_|runOnOpen/);
  assert.deepEqual(parseRecipe(json),spec);
  // Imported state also has to pass through the allowlist.
  const restored=parseRecipe(JSON.stringify({...spec,workspace:input}));
  assert.deepEqual(restored,spec);
});

test("a notebook survives a panel switch in the demo and stays out of definitions-only saves",()=>{
  const project=examples();
  const catalog=project.sources.map(({name})=>({layer:"bronze",name,
    columns:["ride_id","weekday","miles"].map(c=>[c,"VARCHAR"])}));
  const w={...workspace,selected:"gold.weekly_miles",panel:"editor"};
  const {json}=projectDocument(project,catalog,w);
  const restored=parseRecipe(json);
  assert.equal(restored.sample,true);
  assert.equal(restored.workspace.panel,"editor");
  assert.deepEqual(restored.workspace.notebook,notebook);
  assert.deepEqual(restored.views,project.views);
  const definitions=projectDocument(project,catalog,null);
  assert.equal(definitions.spec.version,1);
  assert.doesNotMatch(definitions.json,/notebook|Mileage|What counts/);
  const previous=projectDocument(project,catalog,{...w,notebook:undefined});
  assert.equal(previous.spec.version,2);
  assert.equal(parseRecipe(previous.json).workspace.notebook,undefined);
});

test("version 9 keeps explicit jobs and checks without upgrading older workspaces unnecessarily",()=>{
  const jobs={runs:[],checks:[{name:"Test",sql:"SELECT true"}]};
  const project={...empty,jobs};
  const w={...workspace,panel:"jobs"};
  const previous=projectDocument(project,[],{...w,notebook:undefined});
  assert.equal(previous.spec.version,8);
  const {spec,json}=projectDocument(project,[],w);
  assert.deepEqual(parseRecipe(json).jobs,jobs);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:8})),/notebook/);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,workspace:previous.spec.workspace})),/notebook/);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,jobs:undefined})),/job history/);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,jobs:{...jobs,script:"ignored"}})),/job history/);
});

test("version 16 preserves Python source in active or filed notebooks without runtime privileges",()=>{
  const mixed={name:"Distance analysis",active:2,cells:[
    {type:"text",source:"# Count rides"},
    {type:"sql",source:"SELECT :minimum AS miles",viz:{kind:"Bar",field:"miles"}},
    {type:"python",source:"publish(sql_rows)"}
  ],parameters:[{name:"minimum",type:"number"}]};
  for(const active of [true,false]){
    const w=structuredClone(workspace);
    const untrusted=structuredClone(mixed);
    Object.assign(untrusted,{trusted:true,interpreter:"PRIVATE_PATH",publish:["PRIVATE_ROWS"]});
    untrusted.parameters[0].value="PRIVATE_VALUE";
    Object.assign(untrusted.cells[2],{runOnOpen:true,session:"PRIVATE_TICKET",sql_rows:["PRIVATE_ROWS"],
      text:"PRIVATE_STDOUT",viz:{kind:"Line",field:"PRIVATE_FIELD"}});
    if(active) w.notebook=untrusted;
    else w.organizer={folders:[],current:0,notebooks:[untrusted]};
    const {spec,json}=projectDocument(empty,[],w);
    assert.equal(spec.version,16);
    assert.doesNotMatch(json,/PRIVATE_|trusted|runOnOpen/);
    assert.deepEqual(parseRecipe(json),spec);
    assert.deepEqual(active?spec.workspace.notebook:spec.workspace.organizer.notebooks[0],mixed);
    assert.deepEqual(parseRecipe(JSON.stringify({...spec,workspace:w})),spec);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:15})),/Python/);
    untrusted.cells[2].source="x".repeat(16001);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,workspace:w})),/workspace/);
  }
  const previous=projectDocument(empty,[],workspace);
  assert.equal(previous.spec.version,9);
  assert.throws(()=>parseRecipe(JSON.stringify({...previous.spec,version:16})),/Python/);
});

test("version 48 keeps only cell titles and drops back to the previous format on removal",()=>{
  const w=structuredClone(workspace),cell=w.notebook.cells[0];
  Object.assign(cell,{title:"  <b>Read first</b>  ",collapsed:true});
  const active=projectDocument(empty,[],w).spec;
  assert.equal(active.version,48);
  assert.deepEqual(active.workspace.notebook.cells[0],{...notebook.cells[0],title:"<b>Read first</b>"});
  assert.throws(()=>parseRecipe(JSON.stringify({...active,version:27})),/version 48/);
  assert.throws(()=>parseRecipe(JSON.stringify({...active,workspace:undefined})),/Version 48/);
  for(const title of [null,{},42,"  ","a\nb","a\rb","a\u2028b","a\0b","x".repeat(129)]){
    cell.title=title;
    assert.throws(()=>readWorkspace(w),/cell title/);
  }
  delete cell.title;
  assert.equal(projectDocument(empty,[],w).spec.version,9);

  // A title in an inactive notebook can be the sole reason to upgrade
  // an existing project with combined file inputs.
  const project={sources:[{name:"orders",format:"csv",fileCount:2}],views:[]};
  const catalog=[{name:"orders",layer:"bronze",columns:[["id","VARCHAR"]]}];
  const filed={type:"sql",source:"SELECT 1",title:"x".repeat(128)};
  w.organizer={current:0,folders:[],notebooks:[{name:"Orders",active:0,cells:[filed]}]};
  w.selected="bronze.orders";
  const {spec,json}=projectDocument(project,catalog,w);
  assert.equal(spec.version,48);
  assert.deepEqual(parseRecipe(json).workspace.organizer.notebooks[0].cells,[filed]);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:47})),/version 48/);
  delete filed.title;
  const previous=projectDocument(project,catalog,w).spec;
  assert.equal(previous.version,47);
  assert.throws(()=>parseRecipe(JSON.stringify({...previous,version:48})),/version 48/);
});

const chart={name:"By day",kind:"Bar",dimension:"Ride day",field:"Miles"};

test("version 28 keeps named charts in active and filed notebooks, including unfinished SQL",()=>{
  const demo=examples(),catalog=demo.sources.map(({name})=>({name,layer:"bronze",columns:[["miles","VARCHAR"]]}));
  for (const project of [empty,{...empty,schemas:["default"]},demo]) {
    const w=structuredClone(workspace);
    const tables=project.demo?catalog:[];
    if (project.demo) w.selected="gold.weekly_miles";
    const viz={active:project.demo?null:1,items:[chart,{...chart,name:"Trend",kind:"Line"}]};
    const book=structuredClone({...notebook,name:"Charts"});
    const cell=book.cells[1];
    Object.assign(cell,{viz,rows:["PRIVATE"],status:"done"});
    if (project.demo) w.organizer={current:0,folders:[],notebooks:[book]};
    else w.notebook=book;
    const {spec,json}=projectDocument(project,tables,w);
    assert.equal(spec.version,28);
    assert.deepEqual(spec.schemas,project.schemas??["bronze","silver","gold"]);
    assert.ok(spec.inputs.every(t=>t.layer==="bronze"));
    assert.deepEqual(parseRecipe(json),spec);
    const saved=project.demo?spec.workspace.organizer.notebooks[0]:spec.workspace.notebook;
    assert.deepEqual(saved.cells[1].viz,viz);
    assert.doesNotMatch(json,/PRIVATE/);
    assert.doesNotMatch(writeNotebookSource(saved),/By day|Trend|viz/);
    assert.doesNotMatch(projectDocument(project,tables).json,/notebook|viz/);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:27})),/version 28/);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,workspace:undefined})),/Version 28/);
    cell.viz={kind:"Bar",field:"Miles",table:true};
    const previous=projectDocument(project,tables,w);
    assert.equal(previous.spec.version,project.schemas?27:15);
    assert.deepEqual(parseRecipe(previous.json),previous.spec);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,workspace:previous.spec.workspace})),/version 28/);
  }
});

test("only SQL cells accept one to six named charts with unambiguous names and a valid active tab",()=>{
  const w=structuredClone(workspace),cell=w.notebook.cells[1];
  const items=Array.from({length:6},(_,i)=>({...chart,name:"  Trip "+i+"  "}));
  cell.viz={items,active:5};
  const {spec}=projectDocument(empty,[],w);
  assert.equal(spec.workspace.notebook.cells[1].viz.items[5].name,"Trip 5");
  const check=()=>parseRecipe(JSON.stringify({...spec,workspace:w}));
  const valid={items:[chart],active:0};
  cell.viz=valid;
  assert.deepEqual(check().workspace.notebook.cells[1].viz,valid);
  for(const viz of [
    {items:[]},{items:[],active:null},{items},{items:null,active:0},{items:[...items,chart],active:null},
    {...valid,table:true},{...valid,kind:"Bar",field:"x"},{...valid,rows:[]},
    ...[1,-1,0.5,"0",false].map(active=>({...valid,active})),
    {items:[chart,{...chart,name:"  BY DAY "}],active:1},
    ...[{name:"Table "},{name:" "},{name:"a\nb"},{name:"a".repeat(65)},{kind:"Pie"},{field:"Ride day"},
      {dimension:null},{dimension:" "},{field:""},{field:"x\0y"},{field:"x".repeat(16001)},{sql:"SELECT 1"}]
      .map(change=>({items:[{...chart,...change}],active:null}))
  ]){
    cell.viz=viz;
    assert.throws(check,/workspace/);
  }
  cell.viz=valid;
  for (const type of ["text","python"]) {
    cell.type=type;
    assert.throws(check,/workspace/);
  }
  cell.type="sql";
  w.drafts[0].viz=valid;
  assert.throws(check,/workspace/);
});

test("reject invalid notebooks, selections and oversized sources before replacing a workspace",()=>{
  const {spec}=projectDocument(empty,[],workspace);
  assert.throws(()=>readWorkspace({...workspace,notebook:undefined}));
  for (const change of [
    {name:" "},{name:"line\nbreak"},{name:"a".repeat(81)},{active:-1},{active:0.5},{active:3},
    {cells:[]},{cells:Array(101).fill(notebook.cells[0])},
    ...[null,{type:"scala",source:"pass"},{type:"text",source:0},{type:"text",source:"a\0b"},
      {type:"sql",source:"a".repeat(16001)}].map(cell=>({cells:[cell],active:0}))
  ]) {
    const w={...workspace,notebook:{...notebook,...change}};
    assert.throws(()=>readWorkspace(w));
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,workspace:w})));
  }
  const large=source=>({...workspace,notebook:{...notebook,cells:Array(100).fill({type:"text",source})}});
  const {json}=projectDocument(empty,[],large("a".repeat(16000)));
  assert.equal(parseRecipe(json).workspace.notebook.cells.length,100);
  assert.throws(()=>projectDocument(empty,[],large("é".repeat(16000))),/exceeds 2 MB/);
});
