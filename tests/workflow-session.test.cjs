const test=require("node:test");
const assert=require("node:assert/strict");
const {workflowSession}=require("../src/workflow-session.js");
const {readJobs}=require("../src/job-model.js");
const {notStartedDetail,notSelectedDetail,canceledDetail,canceledRunDetail}=require("../src/workflow-outcome.js");
const {protectInputs}=require("../src/refresh-snapshot.js");

test("a saved workflow cannot repair changed file bytes or a different connection, even with the same schema",async()=>{
  let bytes="1",calls=0;
  const file={name:"rides.csv",size:1,slice:()=>new Blob([bytes]),arrayBuffer:()=>file.slice().arrayBuffer()};
  const source={name:"rides",format:"csv",file};
  const state={catalog:[{layer:"bronze",name:"rides",columns:[["id","VARCHAR"]]}],
    project:{sources:[source],views:[],jobs:{checks:[],runs:[],workflows:[]}}};
  const engine={async request({op}){
    assert.equal(op,"scan");
    if(++calls===2) throw Error("First run fails on the second task.");
  }};
  const flow=workflowSession(state,{
    snapshot:()=>({drafts:[]}),changed(){},
    runBatch:fn=>fn(null,()=>false,engine)
  });
  const [{target,kind,revision}]=await flow.sources();
  const tasks=["Scan","Confirm"].map(name=>({id:crypto.randomUUID(),name,target,kind,revision}));
  const job={id:crypto.randomUUID(),name:"Two scans",tasks};
  state.project.jobs.workflows.push(job);
  const execute=record=>flow.run(job,[],record,()=>{});
  const original=await execute();
  assert.equal(original.status,"failed");
  assert.deepEqual(flow.repair(job,original).reuse,[tasks[0].id]);
  assert.equal(flow.repair(job,structuredClone(original)).eligible,false);
  bytes="2";
  await assert.rejects(execute(original),/Inputs changed/);
  bytes="1";
  source.file={...file};
  await assert.rejects(execute(original),/verified files/);
  assert.equal(calls,2);
  assert.deepEqual(state.project.jobs.runs,[original]);
  source.file=file;
  source.csv={delimiter:";"};
  await assert.rejects(execute(original),/Inputs, parameters or views changed/);
  delete source.csv;
  assert.equal(calls,2);
  const gated={...state.project,annotations:[
    {table:"bronze.rides",expectations:[{type:"nonempty",blockRefresh:true}]}
  ]};
  bytes="2";
  state.project=await protectInputs(gated);
  await assert.rejects(execute(original),/Inputs changed/);
  bytes="1";
  state.project=await protectInputs(gated);
  const repaired=await execute(original);
  assert.equal(repaired.repairOf,original.id);
  assert.equal(repaired.status,"succeeded");
  assert.equal(calls,3);
  await assert.rejects(flow.run(job,[],original,()=>{},[tasks[1].id]),/Repair uses the full job/);
  assert.equal(flow.repair(job,original).eligible,true);
  flow.reset();
  assert.equal(flow.repair(job,original).eligible,false);
});

test("stopping a scoped run retains task names without inventing attempts or leaving repair evidence",async()=>{
  const file=new File(["id\n001\n"],"orders.csv");
  const state={catalog:[{layer:"bronze",name:"orders",columns:[["id","VARCHAR"]]}],
    project:{sources:[{name:"orders",format:"csv",file}],views:[],jobs:{checks:[],runs:[],workflows:[]}}};
  let stage="full",closed=false,calls=0;
  const flow=workflowSession(state,{
    snapshot:()=>({drafts:[]}),changed(){},
    runBatch(fn){
      if(stage==="startup") throw Error("Stopped.");
      return fn(null,()=>closed,{async request(){
        if(stage==="full") throw Error("Scan failed.");
        calls++;
        closed=true;
      }});
    }
  });
  const [{target,kind,revision}]=await flow.sources();
  const tasks=["Omitted","Handler","Cleanup"].map(name=>({id:crypto.randomUUID(),name,target,kind,revision}));
  Object.assign(tasks[1],{after:[tasks[0].id],condition:"failed"});
  const job={id:crypto.randomUUID(),name:"Handle orders",tasks};
  state.project.jobs.workflows.push(job);
  const full=await flow.run(job,[],null,()=>{});
  assert.equal(flow.repair(job,full).eligible,true);
  const selected=tasks.slice(1).map(t=>t.id);
  stage="startup";
  const early=await flow.run(job,[],null,()=>{},selected);
  assert.deepEqual(early.tasks.map(t=>t.detail),[notSelectedDetail,notStartedDetail,notStartedDetail,canceledRunDetail]);
  assert.equal(flow.repair(job,full).eligible,false);
  stage="during";
  const choice=[...selected];
  const pending=flow.run(job,[],null,()=>{},choice);
  choice.push(tasks[0].id);
  const stopped=await pending;
  assert.equal(calls,1);
  assert.deepEqual(stopped.tasks.map(t=>t.detail),[notSelectedDetail,canceledDetail,notStartedDetail]);
  assert.deepEqual(stopped.tasks.map(t=>t.attempts),[0,1,0]);
  tasks[2].name="Renamed";
  for(const row of [early,stopped]){
    assert.deepEqual(row.selected,selected);
    assert.equal(row.tasks[2].name,"Cleanup");
    assert.equal(row.status,"failed");
    assert.equal(flow.repair(job,row).eligible,false);
    assert.deepEqual(readJobs({runs:[row],checks:[]}).runs,[row]);
  }
});
