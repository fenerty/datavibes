const test=require("node:test");
const assert=require("node:assert/strict");
const {parseRecipe,projectDocument}=require("../src/project.js");
const {readWorkspace,readSnippets,objectName,equalName}=require("../src/workspace.js");
const {versionItems}=require("../src/version-source.js");
const {objectIdentity}=require("../src/identity.js");

const empty={sources:[],views:[]};
const draft={title:"New query",sql:"",original:""};
const root={folders:[],current:0,notebooks:[]};
const blank={panel:"workspace",selected:"",organizer:root,chart:null,pipeline:null,others:[],
  drafts:[draft],active:0};
const query={folder:0,title:"Mileage",original:"SELECT 91",sql:"SELECT 91 +"};
const notebook={name:"Mileage",active:0,cells:[{type:"text",source:"Check ride IDs"}]};
const board={name:"Mileage",source:"gold.totals",widgets:[],filters:[]};

test("parameter types for working SQL, saved SQL and inactive notebooks require version 11 or later",()=>{
  const def={name:"price",type:"number",value:"PRIVATE_VALUE"};
  const w={...blank,drafts:[{...query,sql:"SELECT :price",parameters:[def],
    original:"SELECT :price",originalParameters:[{...def,type:"text"}]}],
    notebook:{...notebook,parameters:[def]},
    organizer:{...root,notebooks:[{...notebook,name:"Inactive",parameters:[def]}]}};
  const {json}=projectDocument(empty,[],w);
  const saved=JSON.parse(json);
  assert.equal(saved.version,11);
  assert.doesNotMatch(json,/PRIVATE_VALUE/);
  const spec=parseRecipe(json);
  assert.equal(spec.workspace.drafts[0].originalParameters[0].type,"text");
  for (const item of [spec.workspace.drafts[0],spec.workspace.notebook,spec.workspace.organizer.notebooks[0]])
    assert.deepEqual(item.parameters,[{name:"price",type:"number"}]);
  assert.throws(()=>parseRecipe(JSON.stringify({...saved,version:10})),/version 11/);
  for (const parameters of [[def,def],[{...def,name:"not valid"}],[{...def,type:"sql"}],null,[]]) {
    saved.workspace.drafts[0].parameters=parameters;
    assert.throws(()=>parseRecipe(JSON.stringify(saved)),/Invalid workspace/);
  }
  assert.equal(projectDocument(empty,[],blank).spec.version,10);
});

test("date ranges require version 30 in each definition, without either bound",()=>{
  const definition={name:"period",type:"dateRange"};
  const parameters=[{...definition,value:{min:"2026-04-01",max:"2026-04-30"}}];
  const book={...notebook,cells:[{type:"sql",source:"SELECT :period.max"}],parameters};
  for(const changes of [
    {drafts:[{...draft,sql:"SELECT :period.min",parameters}]},
    {drafts:[{...query,original:"SELECT :period.max",originalParameters:parameters}]},
    {notebook:book},
    {notebook,organizer:{...root,notebooks:[{...book,name:"Other"}]}}
  ]){
    const {json,spec}=projectDocument(empty,[],{...blank,...changes});
    assert.equal(spec.version,30);
    assert.deepEqual(parseRecipe(json),spec);
    assert.doesNotMatch(json,/2026-04|\bvalue\b/);
    const {drafts:[d],notebook:b,organizer}=spec.workspace;
    assert.deepEqual(d.parameters??d.originalParameters??b?.parameters??organizer.notebooks[0].parameters,[definition]);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:27})),/version 30/);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,workspace:blank})),/version 30/);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,workspace:undefined})),/Version 30/);
  }
  const snippets=[{name:"bounds",description:"",source:":period.min AND :period.max"}];
  const mixed=projectDocument(empty,[],{...blank,notebook:book,snippets});
  assert.equal(mixed.spec.version,30);
  assert.deepEqual(parseRecipe(mixed.json).workspace.snippets,snippets);
  assert.throws(()=>parseRecipe(JSON.stringify({...mixed.spec,version:29})),/version 30/);
});

const project={...empty,views:[{layer:"gold",name:"totals",sql:"SELECT 91 AS miles"}]};
const layout={...blank,selected:board.source,
  drafts:[query,{...query,folder:42}],notebook,
  boards:{active:0,items:[{...board,folder:42}]},
  organizer:{current:42,folders:[{id:42,parent:5,name:"Mileage"},{id:5,parent:0,name:"Mileage"}],
    notebooks:[{...notebook,folder:42}]}};

test("workspace folders, independent saved and edited SQL and all notebook sources round-trip",()=>{
  const w=structuredClone(layout);
  w.organizer.tabs=["PRIVATE_TAB"];
  w.organizer.folders[0].path="PRIVATE_PATH";
  w.organizer.notebooks[0].cells[0].rows=["PRIVATE_ROW"];
  w.boards.items[0].results=["PRIVATE_CHART"];
  Object.assign(w.drafts[0],{previous:"PRIVATE_HISTORY",cursor:"PRIVATE_CURSOR"});
  const {json,spec}=projectDocument(project,[],w);
  assert.equal(spec.version,10);
  assert.doesNotMatch(json,/PRIVATE/);
  assert.deepEqual(spec.workspace,{...layout,status:null});
  assert.deepEqual(parseRecipe(json),spec);
  assert.deepEqual(parseRecipe(JSON.stringify({...spec,workspace:w})),spec);
  const definitions=projectDocument(project,[],null);
  assert.equal(definitions.spec.version,1);
  assert.deepEqual(definitions.spec.views,project.views);
  assert.doesNotMatch(definitions.json,/Mileage|workspace|folder/);
});

const snippet={name:"Daily",description:"PRIVATE_TEMPLATE",source:"  SELECT ${1:column}, $1 FROM ${0:table}\n"};

test("version 29 stores snippets only in the full project and keeps template text out of saved queries",()=>{
  const source={name:"rides_a",format:"csv"};
  const catalog=[{name:source.name,layer:"bronze",columns:[["ride","VARCHAR"]]}];
  const demo={...empty,sources:[source],demo:true};
  const viz={items:[{name:"Totals",kind:"Bar",dimension:"day",field:"miles"}],active:null};
  const charts={...notebook,cells:[{type:"sql",source:"SELECT day, miles",viz}]};
  const snippets=[snippet,{name:"_note",description:"",source:"-- <img> ${notCode()}\nWITH"}];
  for (const project of [empty,{...empty,schemas:["default"]},demo]) {
    const tables=project.demo?catalog:[];
    const w={...blank,drafts:[query],selected:project.demo?"bronze.rides_a":"",
      notebook:project.demo?charts:undefined,snippets};
    const {json,spec}=projectDocument(project,tables,w);
    assert.equal(spec.version,29);
    assert.deepEqual(spec.schemas,project.schemas??["bronze","silver","gold"]);
    if (project.demo) assert.equal(spec.inputs[0].layer,"bronze");
    const saved=parseRecipe(json);
    assert.deepEqual(saved,spec);
    assert.deepEqual(saved.workspace.snippets,snippets);
    assert.deepEqual(saved.workspace.drafts,[query]);
    assert.doesNotMatch(JSON.stringify(versionItems(saved.workspace,objectIdentity())),/PRIVATE_TEMPLATE/);
    assert.doesNotMatch(projectDocument(project,tables).json,/snippets|PRIVATE_TEMPLATE/);
    const earlier=projectDocument(project,tables,{...w,snippets:undefined}).spec;
    assert.equal(earlier.version,project.demo?28:project.schemas?27:10);
    assert.throws(()=>parseRecipe(JSON.stringify({...earlier,workspace:spec.workspace})),/version 29/);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,workspace:earlier.workspace})),/version 29/);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,workspace:undefined})),/version 29/);
  }
});

test("snippet triggers, body, description and item count are checked on import and before saving",()=>{
  const limit={name:"s".repeat(63),source:"x".repeat(16000),description:"d".repeat(200)};
  const full=Array.from({length:50},(_,i)=>i?{...snippet,name:"s"+i}:limit);
  assert.deepEqual(readSnippets(full),full);
  const {spec}=projectDocument(empty,[],{...blank,snippets:[snippet]});
  const invalid=[null,{},[],[null],[...full,snippet],[snippet,{...snippet,name:"daily"}],
    ...[{name:"bad trigger"},{name:"2"},{name:"x".repeat(64)},{name:null},{source:1},{source:"  \n"},
      {source:"x".repeat(16001)},{source:"a\0b"},{description:"a".repeat(201)},{description:undefined},
      {description:"\0"},{runOnOpen:true}].map(change=>[{...snippet,...change}])];
  for (const snippets of invalid) {
    assert.throws(()=>readSnippets(snippets));
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,workspace:{...blank,snippets}})));
  }
  const old={version:1,sample:false,inputs:[],views:[],workspace:{snippets:[snippet]}};
  assert.throws(()=>parseRecipe(JSON.stringify(old)),/version 29/);
});

test("a workspace can be empty, and root saved queries are distinct from scratch drafts",()=>{
  const save=w=>projectDocument(empty,[],w).spec;
  assert.equal(save(blank).version,10);
  const editor={...blank,panel:"editor"};
  assert.equal(save(editor).version,2);
  const saved=save({...editor,drafts:[query,draft]});
  assert.equal(saved.version,10);
  assert.equal(saved.workspace.drafts[0].folder,0);
  assert.equal(saved.workspace.drafts[1].folder,undefined);
  assert.throws(()=>save({...editor,organizer:undefined,drafts:[query]}));
  assert.throws(()=>save({...blank,organizer:undefined}));
  const legacy=save({...editor,notebook:{...notebook,folder:0}});
  assert.equal(legacy.version,9);
  assert.deepEqual(legacy.workspace.notebook,notebook);
  const dashboard=projectDocument(project,[],{...editor,selected:board.source,
    boards:{active:0,items:[{...board,folder:0}]}}).spec;
  assert.equal(dashboard.version,4);
  assert.deepEqual(dashboard.workspace.boards.items,[board]);
});

test("earlier versions cannot carry workspace settings or even a root folder marker",()=>{
  const save=w=>projectDocument(empty,[],w).spec;
  const doc=save({...blank,panel:"editor",drafts:[query]});
  const parse=(version,workspace)=>parseRecipe(JSON.stringify({...doc,version,workspace}));
  assert.throws(()=>parse(2,doc.workspace),/version 10/);
  const unmarked={...doc.workspace,organizer:undefined};
  assert.throws(()=>parse(2,unmarked),/version 10/);
  assert.throws(()=>parse(10,unmarked));
  assert.throws(()=>parse(10,{...unmarked,drafts:[draft]}),/Version 10/);
  assert.throws(()=>parse(9,{...unmarked,notebook:{...notebook,folder:0},drafts:[draft]}),/version 10/);
  assert.throws(()=>parse(4,{...unmarked,drafts:[draft],boards:{active:0,items:[{...board,folder:0}]}}),/version 10/);
});

test("folder references must reach the root, including inactive objects",()=>{
  const spec=projectDocument(project,[],layout).spec;
  for (const change of [
    w=>w.organizer.current=7, w=>w.organizer.current="0",
    w=>w.organizer.folders[0].id=0, w=>w.organizer.folders[0].id=5,
    w=>w.organizer.folders[1].parent=5, w=>w.organizer.folders[1].parent=42,
    w=>w.organizer.folders[1].parent=37, w=>w.organizer.folders.push({id:1.1,parent:0,name:"x"}),
    w=>w.organizer.folders.push({id:2**53,parent:0,name:"x"}),
    w=>w.drafts[1].folder=null, w=>w.drafts[1].folder=7,
    w=>delete w.notebook, w=>w.notebook.folder=-1, w=>w.notebook.folder=7,
    w=>w.organizer.notebooks[0].folder=7, w=>w.organizer.notebooks[0].cells=[],
    w=>w.boards.items[0].folder=7, w=>w.boards.items[0].folder=false
  ]) {
    const changed=structuredClone(spec);
    change(changed.workspace);
    assert.throws(()=>parseRecipe(JSON.stringify(changed)),String(change));
  }
});

test("validate names within their type and folder, preserving legacy dashboard and notebook names",()=>{
  assert.equal(objectName("  Rides  "),"Rides");
  assert.ok(equalName("CAFÉ"," cafe\u0301 "));
  for (const name of ["  ","a/b","a\\b","a\nb","x\x7f",42,"a".repeat(81)])
    assert.throws(()=>objectName(name));
  const w=structuredClone(layout);
  w.drafts.push({...draft,title:"Mileage"});
  w.notebook.name="Jan/Feb";
  w.boards.items[0].name="Jan/Feb";
  assert.deepEqual(readWorkspace(w).notebook,w.notebook);
  for (const change of [
    w=>w.organizer.folders.push({id:8,parent:5,name:" MILEAGE "}),
    w=>w.drafts[1].title="long".repeat(21), w=>w.organizer.folders[0].name="bad/name",
    w=>w.drafts.push({...query,title:"mileage"}),
    w=>w.organizer.notebooks.push({...notebook,name:"mileage"}),
    w=>w.boards.items.push({...board,name:"mileage"})
  ]) {
    const copy=structuredClone(layout);
    change(copy);
    assert.throws(()=>readWorkspace(copy),String(change));
  }
  const older={...blank,panel:"dashboard",selected:board.source,organizer:undefined,
    boards:{active:0,items:[board,{...board,name:"mileage"}]}};
  assert.equal(projectDocument(project,[],older).spec.version,4);
});

test("bound folder depth, notebook count, drafts and total project bytes",()=>{
  const folders=Array.from({length:100},(_,i)=>({id:i+1,parent:i,name:"Next"}));
  const notebooks=Array.from({length:11},(_,i)=>({...notebook,name:"Book "+i}));
  const w={...blank,notebook,organizer:{folders,current:100,notebooks},drafts:Array(1024).fill(draft)};
  assert.equal(projectDocument(empty,[],w).spec.version,10);
  assert.throws(()=>readWorkspace({...w,drafts:[draft,...w.drafts]}));
  assert.throws(()=>readWorkspace({...w,organizer:{...w.organizer,folders:[...folders,{id:101,parent:100,name:"Next"}]}}));
  assert.throws(()=>readWorkspace({...w,organizer:{...w.organizer,notebooks:[...notebooks,{...notebook,name:"Too many"}]}}));
  const full={...notebook,cells:Array(100).fill({type:"sql",source:"x".repeat(16000)})};
  assert.throws(()=>projectDocument(empty,[],{...w,notebook:full,organizer:{...root,
    notebooks:[{...full,name:"Other"}]}}),/2 MB/);
});
