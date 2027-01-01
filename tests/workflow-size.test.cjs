const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {maxProjectBytes,parseRecipe,projectDocument,recipe}=require("../src/project.js");
const {readHistory,startRun}=require("../src/job-model.js");
const {canceledRunDetail,notSelectedDetail,notStartedDetail,workflowOutcome}=require("../src/workflow-outcome.js");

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

test("version 43 retains the exact selection in wide and interrupted runs without a saved job",()=>{
  const workflowId=randomUUID();
  const ids=Array.from({length:32},()=>randomUUID());
  const selected=ids.slice(1).reverse();
  const reads=ids.map((_,i)=>"a".repeat(63)+"."+"b".repeat(60)+i);
  const runScope=stopped=>{
    const recorder=startRun("sql","Selected trips","Workspace",selected);
    ids.forEach((taskId,i)=>recorder.report({taskId,name:"Read "+i,kind:"query",
      ...(!i || stopped?{status:"skipped",attempts:0,durationMs:0,detail:i?notStartedDetail:notSelectedDetail}:
        {status:"succeeded",attempts:1,durationMs:1,reads,dependsOn:reads})}));
    return {...recorder.finish(stopped?canceledRunDetail:undefined),workflowId,selected};
  };
  const wide=runScope(false),stopped=runScope(true);
  assert.equal(wide.tasks.length,32);
  assert.equal(stopped.tasks.length,33);
  const project={...base,jobs:{checks:[],runs:[wide,stopped]}};
  const workspace={panel:"jobs",selected:"bronze.trips",drafts:[{title:"Query",sql:"",original:""}],
    active:0,chart:null,pipeline:null,others:[]};
  const {json,spec}=projectDocument(project,catalog,workspace);
  assert.equal(spec.version,43);
  assert.notEqual(spec.jobs.runs[0].selected,selected);
  const saved=parseRecipe(json);
  assert.deepEqual(saved.jobs,project.jobs);
  assert.equal(workflowOutcome(saved.jobs.runs[1].tasks[0]),"notSelected");
  assert.equal(workflowOutcome(saved.jobs.runs[1].tasks.at(-1)),"canceled");
  assert.deepEqual(recipe(project,catalog),recipe(base,catalog));
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,jobs:{checks:[],runs:[]}})),/version 43/);
  project.sources=[{...base.sources[0],pattern:"trips-*.csv",recordKey:null,rowMode:"append"}];
  const combined=projectDocument(project,catalog,workspace);
  assert.equal(parseRecipe(combined.json).inputs[0].rowMode,"append");
  assert.throws(()=>parseRecipe(JSON.stringify({...combined.spec,version:42})),/version 43/);

  const read=changes=>readHistory({version:1,runs:[{...stopped,...changes}]});
  for(const value of [undefined,null,[],ids[1],ids,[ids[1],...selected],[randomUUID(),...selected],selected.slice(1)])
    assert.throws(()=>read({selected:value}),/Invalid local job history/);
  for(const changes of [{workflowId:undefined},{repairOf:randomUUID()},{omitted:1},{trigger:"CLI"},
    {status:"succeeded",tasks:stopped.tasks.slice(0,-1)}])
    assert.throws(()=>read(changes),/Invalid local job history/);
  for(const changes of [{status:"succeeded"},{attempts:1},{reads:["bronze.trips"]},{kind:"python"}])
    assert.throws(()=>read({tasks:[{...stopped.tasks[0],...changes},...stopped.tasks.slice(1)]}),/Invalid local job history/);
});

test("version 45 stores observed starts separately from run time and keeps only supported browser executions",()=>{
  const validation={...run(0),durationMs:8,tasks:["sql","quality","check","dashboard"].map((kind,i)=>
    ({name:kind,kind,status:"succeeded",durationMs:i%2,startedAt:124+i}))};
  const job={...run(1),workflowId:randomUUID()};
  const task=job.tasks[0];
  Object.assign(task,{taskId:randomUUID(),attempts:1,startedAt:job.startedAt});
  const project={...base,jobs:{checks:[],runs:[validation,job]}};
  const workspace={panel:"jobs",selected:"bronze.trips",drafts:[{title:"Query",sql:"",original:""}],
    active:0,chart:null,pipeline:null,others:[]};
  const save=()=>projectDocument(project,catalog,workspace);
  const {spec,json}=save();
  assert.equal(spec.version,45);
  assert.equal(spec.inputs[0].layer,"bronze");
  assert.deepEqual(parseRecipe(json).jobs,project.jobs);
  assert.deepEqual(recipe(project,catalog),recipe(base,catalog));
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:44})),/version 45/);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,jobs:{checks:[],runs:[]}})),/version 45/);

  const read=(changes={},row={})=>readHistory({version:1,runs:[{...validation,...row,tasks:[{...validation.tasks[1],...changes}]}]});
  for(const changes of [{status:"skipped"},{attempts:0},{kind:"python"},{kind:"query"},
    ...[0,-1,1.5,"123",null,8640000000000000,8640000000000001].map(startedAt=>({startedAt}))])
    assert.throws(()=>read(changes),/Invalid local job history/);
  for(const row of [{trigger:"CLI"},{kind:"dbt"},{workflowId:randomUUID()}])
    assert.throws(()=>read({},row),/Invalid local job history/);

  // A single record can coexist with dynamic page filters, a partial run
  // and event folders. Keep the oldest applicable version as history ages.
  project.sources=[{...base.sources[0],pattern:"trips-*.csv",recordKey:null,rowMode:"append"}];
  job.selected=[task.taskId];
  const source="bronze.trips";
  workspace.boards={active:0,items:[{name:"Trips",source,pages:["First"],widgets:[],filters:[{source,column:"id",page:0}]}]};
  project.jobs.runs.shift();
  assert.equal(parseRecipe(save().json).version,45);
  delete task.startedAt;
  assert.equal(parseRecipe(save().json).version,44);
  delete workspace.boards;
  assert.equal(parseRecipe(save().json).version,43);
  project.jobs.runs.pop();
  assert.equal(parseRecipe(save().json).version,42);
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
  delete logged.tasks[0].attemptLog;
  logged.selected=[logged.tasks[0].taskId];
  assert.equal(recipe(project,catalog,workspace).version,43);
  assert.equal(projectDocument(project,catalog,workspace).json,before.json);
  delete logged.selected;
  logged.tasks[0].startedAt=logged.startedAt;
  assert.equal(recipe(project,catalog,workspace).version,45);
  assert.equal(projectDocument(project,catalog,workspace).json,before.json);
  delete logged.tasks[0].startedAt;
  // A retained first failure may outlive its gate and its saved definition.
  const taskId=randomUUID();
  logged.status="failed";
  logged.omitted=2;
  logged.tasks=[{...logged.tasks[0],status:"failed",after:[taskId],branch:{taskId,outcome:false}}];
  assert.equal(recipe(project,catalog,workspace).version,39);
  assert.equal(projectDocument(project,catalog,workspace).json,before.json);
  workspace.drafts.at(-1).sql+="x";
  assert.throws(()=>projectDocument(project,catalog,workspace),/exceeds 2 MB/);
  project.jobs.runs[0].tasks[0].status="invalid";
  assert.throws(()=>projectDocument(project,catalog,workspace),/Invalid local job history/);
});
