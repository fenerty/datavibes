const test=require("node:test");
const assert=require("node:assert/strict");
const {parseRecipe,projectDocument}=require("../src/project.js");
const {readWorkspace,objectName,equalName}=require("../src/workspace.js");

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
