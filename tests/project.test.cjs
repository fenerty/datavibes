const test=require("node:test");
const assert=require("node:assert/strict");
const {recipe,parseRecipe}=require("../src/project.js");
const {snapshotPipeline}=require("../src/workspace.js");

const a={layer:"bronze",name:"orders",columns:[["id","VARCHAR"],["total","VARCHAR"]]};
const b={...a,name:"lookup"};
const project={name:"Monthly",sources:[a,b].map(t=>({name:t.name,format:"csv",file:"EXCLUDED_FILE"})),views:[]};
const source={first:a,right:b,others:new Set([b]),mode:"left",leftKey:"id",rightKey:"id",
  tables:[a,b],sql:"EXCLUDED_GENERATED_TEXT",stats:"EXCLUDED_COUNTS"};
const pipeline=snapshotPipeline({steps:[source],index:0,expanded:true});
const workspace={drafts:[{title:"Incomplete",sql:"SELECT ",original:"SELECT 2",file:"EXCLUDED_FILE"}],
  panel:"pipeline",active:0,selected:"bronze.orders",chart:null,pipeline,others:[],results:["EXCLUDED_ROWS"]};

test("a workspace stores an allowlist of project fields and preserves incomplete edits",()=>{
  const data=recipe(project,[a,b],workspace);
  const json=JSON.stringify(data);
  assert.doesNotMatch(json,/EXCLUDED/);
  assert.deepEqual(parseRecipe(json),data);
  const input=data.workspace.pipeline.steps[0];
  assert.deepEqual(input,{first:"bronze.orders",right:"bronze.lookup",others:["bronze.lookup"],
    mode:"left",leftKey:"id",rightKey:"id",customSql:null});
  input.customSql="";
  input.sql="EXCLUDED";
  input.preview={total:300};
  const restored=parseRecipe(JSON.stringify(data));
  assert.equal(restored.workspace.pipeline.steps[0].customSql,"");
  assert.equal(restored.workspace.drafts[0].sql,"SELECT ");
  assert.equal(restored.workspace.drafts[0].original,"SELECT 2");
  assert.doesNotMatch(JSON.stringify(restored),/EXCLUDED|preview/);
});

test("version 1 stays readable and excludes all workspace edits",()=>{
  const old=recipe(project,[a,b]);
  assert.equal(old.version,1);
  assert.deepEqual(parseRecipe(JSON.stringify(old)),old);
  assert.equal(old.workspace,undefined);
  assert.doesNotMatch(JSON.stringify(old),/EXCLUDED|SELECT/);
});

test("reject malformed selections, oversized SQL, and invalid pipeline settings",()=>{
  for (const change of [
    d=>d.version=3,
    d=>d.workspace.panel="unknown",
    d=>d.workspace.active=1,
    d=>d.workspace.selected="bronze.missing",
    d=>d.workspace.drafts[0].original="x".repeat(16001),
    d=>d.workspace.pipeline.steps[0].customSql=5,
    d=>d.workspace.pipeline.steps[0].others.push("bronze.lookup"),
    d=>d.workspace.pipeline.steps[0].mode="unsafe",
    d=>d.workspace.pipeline.index=-1,
    d=>d.workspace.pipeline=null,
    d=>d.inputs.push(d.inputs[0]),
    d=>d.sample=true
  ]) {
    const doc=recipe(project,[a,b],workspace);
    change(doc);
    assert.throws(()=>parseRecipe(JSON.stringify(doc)));
  }
  assert.throws(()=>parseRecipe(" ".repeat(2_000_001)),/2 MB/);
});
