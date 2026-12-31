const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {maxProjectBytes,parseRecipe,projectDocument,recipe}=require("../src/project.js");

const catalog=[{layer:"bronze",name:"trips",columns:[["id","VARCHAR"]]}];
const base={sources:[{name:"trips",format:"csv"}],views:[]};
const check={name:"Has trips",sql:"SELECT count(*) > 0 FROM bronze.trips"};
function run(i) {
  return {id:randomUUID(),name:"Trajet "+i,kind:"sql",trigger:"Workspace",startedAt:123-i,
    durationMs:1,status:"succeeded",tasks:[{name:"Vérifier",kind:"query",durationMs:1,status:"succeeded",
      reads:["bronze.trips"],revision:"c".repeat(64)}]};
}

test("only full workspaces with custom task bindings require version 40",()=>{
  const query={id:randomUUID(),name:"March",kind:"query",target:randomUUID(),revision:"a".repeat(64),
    bindings:[{name:"month",input:"march"}]};
  const tasks=[query];
  const jobs={checks:[],runs:[],workflows:[{id:randomUUID(),name:"Monthly",tasks}]};
  const project={...base,jobs};
  const workspace={panel:"jobs",selected:"bronze.trips",drafts:[{title:"Query",sql:"",original:""}],
    active:0,chart:null,pipeline:null,others:[]};
  const save=()=>projectDocument(project,catalog,workspace);
  const {json,spec}=save();
  assert.equal(spec.version,40);
  assert.deepEqual(parseRecipe(json).jobs.workflows[0].tasks[0].bindings,query.bindings);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:39})),/version 40/);
  assert.deepEqual(recipe(project,catalog),recipe(base,catalog));

  query.disabled=true;
  tasks.push({id:randomUUID(),name:"Has trips",kind:"condition",target:query.id,after:[query.id],operator:">",value:0});
  assert.equal(save().spec.version,40);
  delete query.bindings;
  const previous=save().spec;
  assert.equal(previous.version,39);
  assert.throws(()=>parseRecipe(JSON.stringify({...previous,version:40})),/version 40/);
});

// Reach an exact UTF-8 size without exceeding any individual editor limit.
function workspaceFor(project) {
  const drafts=Array.from({length:64},(_,i)=>({title:"Query "+i,sql:"SELECT 1 --",original:"SELECT 2 --"}));
  const workspace={panel:"jobs",selected:"bronze.trips",drafts,active:0,chart:null,pipeline:null,others:[]};
  let remaining=maxProjectBytes-Buffer.byteLength(JSON.stringify(recipe(project,catalog,workspace),null,2));
  for(const draft of drafts) for(const key of ["sql","original"]){
    const n=Math.min(remaining,16000-draft[key].length);
    draft[key]+="é".repeat(Math.floor(n/2))+"x".repeat(n%2);
    remaining-=n;
  }
  assert.equal(remaining,0);
  return workspace;
}

test("saving a large project keeps all editable work and the newest whole runs that fit",()=>{
  const task={id:randomUUID(),name:"Check",kind:"check",target:check.name,revision:"a".repeat(64)};
  const workflows=[{id:randomUUID(),name:"Trips",tasks:[task]}];
  const jobs={checks:[check],workflows,runs:[run(1),run(2)]};
  const project={...base,jobs};
  const workspace=workspaceFor(project);
  const exact=projectDocument(project,catalog,workspace);
  assert.equal(Buffer.byteLength(exact.json),maxProjectBytes);
  assert.equal(exact.omittedRuns,0);
  const newest=run(0);
  jobs.runs.unshift(newest);
  const {spec,json,omittedRuns}=projectDocument(project,catalog,workspace);
  assert.equal(omittedRuns,1);
  assert.equal(Buffer.byteLength(json),maxProjectBytes);
  assert.equal(spec.version,17);
  assert.deepEqual(spec.jobs.runs,jobs.runs.slice(0,2));
  assert.deepEqual(spec.jobs.workflows,exact.spec.jobs.workflows);
  assert.deepEqual(spec.jobs.checks,[check]);
  assert.deepEqual(spec.workspace.drafts,workspace.drafts);
  assert.equal(jobs.runs.length,3);
  assert.equal(jobs.runs[0],newest);
  assert.deepEqual(parseRecipe(json),spec);
});

test("dropping the last extended run restores the correct project version and never hides oversized edits",()=>{
  const project={...base,jobs:{checks:[check],runs:[]}};
  const workspace=workspaceFor(project);
  const before=projectDocument(project,catalog,workspace);
  const logged=run(1);
  logged.workflowId=randomUUID();
  Object.assign(logged.tasks[0],{taskId:randomUUID(),attempts:1,
    attemptLog:[{startedAt:logged.startedAt,durationMs:1,status:"succeeded"}]});
  project.jobs.runs.push(logged);
  const result=projectDocument(project,catalog,workspace);
  assert.equal(result.omittedRuns,1);
  assert.equal(result.spec.version,8);
  assert.equal(result.json,before.json);
  assert.equal(logged.tasks[0].attemptLog.length,1);
  // A retained first failure may outlive its gate and its saved definition.
  const taskId=randomUUID();
  logged.status="failed";
  logged.omitted=2;
  logged.tasks=[{...logged.tasks[0],status:"failed",after:[taskId],branch:{taskId,outcome:false}}];
  delete logged.tasks[0].attemptLog;
  assert.equal(recipe(project,catalog,workspace).version,39);
  assert.equal(projectDocument(project,catalog,workspace).json,before.json);
  workspace.drafts.at(-1).sql+="x";
  assert.throws(()=>projectDocument(project,catalog,workspace),/exceeds 2 MB/);
  project.jobs.runs[0].tasks[0].status="invalid";
  assert.throws(()=>projectDocument(project,catalog,workspace),/Invalid local job history/);
});
