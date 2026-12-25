const test=require("node:test");
const assert=require("node:assert/strict");
const {examples,parseRecipe,projectDocument}=require("../src/project.js");
const {readWorkspace}=require("../src/workspace.js");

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

test("reject invalid notebooks, selections and oversized sources before replacing a workspace",()=>{
  const {spec}=projectDocument(empty,[],workspace);
  assert.throws(()=>readWorkspace({...workspace,notebook:undefined}));
  for (const change of [
    {name:" "},{name:"line\nbreak"},{name:"a".repeat(81)},{active:-1},{active:0.5},{active:3},
    {cells:[]},{cells:Array(101).fill(notebook.cells[0])},
    ...[null,{type:"python",source:"pass"},{type:"text",source:0},{type:"text",source:"a\0b"},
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
