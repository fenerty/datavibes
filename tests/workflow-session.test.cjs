const test=require("node:test");
const assert=require("node:assert/strict");
const {workflowSession}=require("../src/workflow-session.js");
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
  flow.reset();
  assert.equal(flow.repair(job,original).eligible,false);
});
