const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {cloneTask,workflowInputs,workflowSources}=require("../src/workflow-model.js");
const {executeWorkflow,workflowRepair}=require("../src/workflow-runner.js");
const {workflowOutcome,disabledDetail,upstreamDisabledDetail}=require("../src/workflow-outcome.js");
const {startRun,readJobs}=require("../src/job-model.js");
const {reusedDetail}=require("../src/job-repair.js");

async function fixture(){
  const source="gold.daily";
  const widget={kind:"counter",source,title:"Count",op:"count",sort:"value",group:null,
    limit:5,width:"half",color:"blue",measure:null};
  const items=[
    {type:"Query",name:"Month",id:randomUUID(),source:{original:"SELECT :month FROM bronze.rides; SELECT :limit FROM gold.daily",
      sql:"SELECT 'Draft only'",originalParameters:[{name:"month",type:"date"},{name:"limit",type:"number"}]}},
    {type:"Notebook",name:"Diagnostics",id:randomUUID(),source:{
      cells:[{type:"text",source:"Never run this"},{type:"sql",source:"SELECT * FROM bronze.rides"},
        {type:"sql",source:"SELECT :month FROM gold.daily"}],parameters:[{name:"month",type:"date"}]}},
    {type:"Dashboard",name:"Report",id:randomUUID(),source:{name:"Report",source,widgets:[widget],filters:[]}}
  ];
  const check={name:"Gate",sql:"SELECT count(*)>1 FROM gold.daily"};
  const project={sources:[{name:"rides",format:"csv"}],views:[{layer:"gold",name:"daily",sql:"SELECT * FROM bronze.rides"}],
    jobs:{checks:[check]},annotations:[{table:source,expectations:[{type:"nonempty"}]}]};
  const catalog=[{layer:"bronze",name:"rides",columns:[["id","INTEGER"]],depends:[]},
    {layer:"gold",name:"daily",columns:[["id","INTEGER"]],depends:["bronze.rides"]}];
  const parameters=[{name:"month",type:"date",value:"2026-12-01"},{name:"limit",type:"number",value:"9007199254740993"}];
  const sources=await workflowSources({items,project,catalog});
  function task(kind,dependencies=[],extra={}){
    const {target,name,revision}=sources.findLast(s=>s.kind===kind);
    return {kind,id:randomUUID(),target,name:kind+" "+name,revision,after:dependencies.map(t=>t.id),...extra};
  }
  const scan=task("sql");
  const gate=task("quality",[scan]);
  const checkTask=task("check",[gate]);
  const query=task("query");
  const diagnostics=task("notebook",[gate],{condition:"failed"});
  const report=task("dashboard",[gate,checkTask]);
  const audit=task("sql",[report],{condition:"done",name:"Audit"});
  const tasks=[gate,query,report,scan,diagnostics,checkTask,audit];
  const workflow={id:randomUUID(),name:"Monthly review",tasks};
  const data={workflow,catalog,project,parameters,items,calls:[],failed:1,check:true,stopped:()=>false};
  data.request=async message=>{
    data.calls.push(message);
    const {sql,op}=message;
    if(op==="scan") return {scanned:true};
    if(op==="statements") return {statements:[{sql:"SELECT :month FROM bronze.rides;"},{sql:"SELECT :limit FROM gold.daily"}]};
    assert.equal(op,"run");
    if(sql===check.sql) return {fields:["ok"],rows:[[data.check]],types:["BOOLEAN"],depends:[source]};
    if(sql.includes("AS failed")) return {rows:[[1,data.failed]],depends:[source]};
    if(sql===data.bad) throw Error("Private diagnostic");
    return {rows:[["Private row"]],depends:[sql.includes("bronze")?"bronze.rides":source]};
  };
  data.run=async (baseline,selected)=>{
    const attempt=startRun("sql",workflow.name,"Workspace",selected);
    data.calls.length=0;
    const result=await executeWorkflow({...data,baseline,selected,report:attempt.report});
    const row={...attempt.finish(),workflowId:workflow.id,...(selected?{selected}:{})};
    assert.deepEqual(readJobs({checks:[],runs:[row]}).runs,[row]);
    return {...result,row,byKind:kind=>row.tasks.find(t=>t.kind===kind)};
  };
  return {data,gate,query,diagnostics,scan,report,checkTask,audit,task};
}

async function routeFixture(){
  const {data,task,query,scan,gate}=await fixture();
  const source=data.items[0].source;
  source.original="SELECT count(*) FROM daily WHERE id <= :limit";
  source.originalQuerySchema="gold";
  query.revision=(await workflowSources(data)).find(s=>s.kind==="query").revision;
  data.parameters.shift();
  const condition={id:randomUUID(),kind:"condition",name:"Busy",target:query.id,after:[query.id],operator:">",value:25};
  const route=outcome=>task("sql",[condition],{name:String(outcome),branch:{taskId:condition.id,outcome}});
  const yes=route(true),no=route(false);
  data.workflow.tasks=[query,condition,yes,no];
  const request=data.request;
  data.request=async message=>{
    if(message.op==="statements" && message.sql===source.original){
      data.calls.push(message);
      return {statements:[{sql:message.sql}]};
    }
    const reply=await request(message);
    return message.comparisons?{...reply,decisions:data.decisions}:reply;
  };
  return {data,query,condition,yes,no,scan,gate,task};
}

test("a shared pinned query selects routes once per attempt and reevaluates them on repair",async()=>{
  const {data,query,condition,yes,no,scan,gate,task}=await routeFixture();
  const zero={...condition,id:randomUUID(),name:"Empty",operator:"==",value:0};
  const cleanup=task("sql",[yes],{name:"Cleanup",condition:"done"});
  const join=task("sql",[yes,no],{name:"Join"});
  const alert=task("sql",[condition,gate],{name:"Alert",condition:"allFailed",branch:no.branch});
  data.workflow.tasks.push(zero,cleanup,join,scan,gate,alert);
  data.decisions=[false,true];
  query.retries=1;
  data.bad=data.items[0].source.original;
  data.onTask=(t,n)=>{if(t.id===query.id && n===2) data.bad=null;};
  const full=await data.run();
  assert.equal(full.ok,false);
  const reads=data.calls.filter(m=>m.comparisons);
  assert.deepEqual(reads,[1,2].map(()=>({op:"run",sql:data.items[0].source.original,workflow:true,querySchema:"gold",
    comparisons:[{operator:">",value:25},{operator:"==",value:0}],parameters:data.parameters})));
  assert.deepEqual(full.byKind("query").attemptLog.map(a=>a.status),["failed","succeeded"]);
  assert.deepEqual(full.row.tasks.map(workflowOutcome),["succeeded","succeeded","excluded","succeeded","succeeded",
    "excluded","succeeded","succeeded","failed","succeeded"]);
  assert.deepEqual(full.row.tasks.filter(t=>t.kind==="condition").map(t=>t.decision),[false,true]);
  assert.deepEqual(full.row.tasks.filter(t=>t.branch).map(t=>t.branch),[yes.branch,no.branch,alert.branch]);
  assert.doesNotMatch(JSON.stringify(full.row),/Private|SELECT|9007199254740993|operator|"value"/);

  const plan=workflowRepair(full.baseline,data.workflow);
  assert.deepEqual(plan.reuse,[scan.id]);
  assert.deepEqual(plan.rerun,[query,condition,yes,no,zero,cleanup,join,gate,alert].map(t=>t.id));
  for(const [target,key,value] of [[condition,"value",5],[condition,"operator","<"],[yes.branch,"outcome",false]]){
    const before=target[key];
    target[key]=value;
    await assert.rejects(data.run(full.baseline),/graph changed/);
    assert.deepEqual(data.calls,[]);
    target[key]=before;
  }
  data.failed=0;
  data.decisions=[true,false];
  const repaired=await data.run(full.baseline);
  assert.equal(repaired.ok,true);
  assert.deepEqual(repaired.row.tasks.map(workflowOutcome),["succeeded","succeeded","succeeded","excluded","succeeded",
    "succeeded","succeeded","skipped","succeeded","excluded"]);
  for(const {row} of [full,repaired]) for(const task of row.tasks){
    if(task.attemptLog || task.status==="skipped") assert.ok(!("startedAt" in task));
    else assert.ok(Number.isSafeInteger(task.startedAt));
  }
  assert.equal(data.calls.filter(m=>m.comparisons).length,1);
});

test("invalid or missing decisions cannot activate either route even for All done",async()=>{
  const {data,query,condition,yes,no,scan}=await routeFixture();
  yes.after.push(query.id);
  yes.condition="done";
  no.after.push(query.id);
  no.condition="failed";
  for(const [reply,detail] of [[["shape"],/one row/],[["null"],/NULL/],[["type"],/Boolean/],[["range"],/between/],
    [undefined,/valid decision/],[["Private diagnostic"],/valid decision/],[[true,false],/valid decision/]]){
    data.decisions=reply;
    const result=await data.run();
    assert.deepEqual(result.row.tasks.map(workflowOutcome),["succeeded","failed","upstreamFailed","upstreamFailed"]);
    assert.match(result.byKind("condition").detail,detail);
    assert.equal(result.byKind("condition").decision,undefined);
    assert.deepEqual(data.calls.map(m=>m.op),["statements","run"]);
    assert.doesNotMatch(JSON.stringify(result.row),/Private/);
  }
  data.decisions=[false];
  const matched=await data.run();
  assert.deepEqual(matched.row.tasks.map(workflowOutcome),["succeeded","succeeded","excluded","excluded"]);
  assert.match(matched.row.tasks[3].detail,/failure condition/);

  query.after=[scan.id];
  query.condition="failed";
  data.workflow.tasks.unshift(scan);
  assert.deepEqual((await data.run()).row.tasks.map(workflowOutcome),["succeeded","excluded","excluded","excluded","excluded"]);
  assert.deepEqual(data.calls.map(m=>m.op),["scan"]);
  data.workflow.tasks.shift();
  query.after=[];
  query.condition="success";
  no.after.pop();
  no.condition="success";
  data.parameters=[];
  query.disabled=true;
  const disabled=await data.run();
  assert.deepEqual(disabled.row.tasks.map(workflowOutcome),["disabled","failed","upstreamFailed","upstreamFailed"]);
  assert.match(disabled.byKind("condition").detail,/Enable/);
  assert.deepEqual(data.calls,[]);
  delete query.disabled;
  data.items[0].source.original="SELECT 1; SELECT 2";
  query.revision=(await workflowSources(data)).find(s=>s.kind==="query").revision;
  const request=data.request;
  data.request=message=>message.op==="statements"?{statements:[{sql:"SELECT 1"},{sql:"SELECT 2"}]}:request(message);
  const multiple=await data.run();
  assert.match(multiple.byKind("query").detail,/one SQL statement/);
  assert.deepEqual(multiple.row.tasks.map(workflowOutcome),["failed","upstreamFailed","upstreamFailed","upstreamFailed"]);
  assert.deepEqual(data.calls,[]);
  condition.disabled=true;
  assert.deepEqual((await data.run()).row.tasks.map(workflowOutcome),["succeeded","disabled","disabled","disabled"]);
  assert.deepEqual(data.calls.map(m=>m.comparisons),[undefined,undefined]);
});

test("one-run selections ignore omitted pins and parents, but always enforce selected branch decisions",async()=>{
  const {data,query,condition,yes,no,scan}=await routeFixture();
  const job=data.workflow;
  const other={...query,id:randomUUID(),name:"Other month",bindings:[{name:"limit",input:"otherLimit"}]};
  job.tasks.push(scan,other);
  query.disabled=condition.disabled=yes.disabled=true;
  yes.after.push(scan.id);
  yes.condition="allFailed";
  // This unrelated, changed revision must not block the selected route.
  scan.revision="0".repeat(64);
  const sources=await workflowSources(data);
  for(const choice of [null,[],[query.id,query.id],[randomUUID()],new Array(1)])
    assert.throws(()=>workflowInputs(job,sources,choice),/Select/);
  assert.throws(()=>workflowInputs(job,sources,[condition.id]),/SQL query.*Month.*Busy/);
  await assert.rejects(data.run(undefined,[query.id,yes.id]),/If\/else condition.*Busy.*true/);
  assert.throws(()=>workflowInputs(job,sources,[scan.id]),/changed source/);
  assert.deepEqual(data.calls,[]);
  assert.deepEqual(workflowInputs(job,sources,[other.id]),[{name:"otherLimit",type:"number"}]);
  assert.deepEqual(workflowInputs(job,sources,[query.id]),[{name:"limit",type:"number"}]);
  await data.run(undefined,[query.id]);
  assert.deepEqual(data.calls.map(m=>m.op),["statements","run"]);
  assert.equal(data.calls[1].comparisons,undefined);

  data.decisions=[true];
  const selected=[no.id,yes.id,condition.id,query.id];
  const run=await data.run(undefined,selected);
  // The topological order still follows the original graph in history.
  assert.deepEqual(run.row.tasks.map(workflowOutcome),["succeeded","succeeded","excluded","notSelected","succeeded","notSelected"]);
  assert.deepEqual(run.row.tasks[4].after,[condition.id,scan.id]);
  assert.deepEqual(data.calls.map(m=>m.op),["statements","run","scan"]);
  assert.ok(query.disabled && condition.disabled && yes.disabled);

  data.decisions=["null"];
  const failed=await data.run(undefined,selected);
  assert.deepEqual(failed.row.tasks.map(workflowOutcome),["succeeded","failed","upstreamFailed","notSelected","upstreamFailed","notSelected"]);
  assert.equal(failed.baseline,null);
  await assert.rejects(data.run({},selected),/Repair uses the full job/);
  assert.deepEqual(data.calls,[]);
});

test("a failure-only branch excludes its own cleanup but permits a shared report",async()=>{
  const {data,task,scan}=await fixture();
  const handler=task("sql",[scan],{name:"Handle failure",condition:"failed"});
  const cleanup=task("sql",[handler],{name:"Cleanup",condition:"done"});
  const shared=task("sql",[scan,handler],{name:"Shared report"});
  data.parameters=[];
  data.workflow.tasks=[scan,handler,cleanup,shared];
  const result=await data.run();
  assert.equal(result.ok,true);
  assert.deepEqual(result.row.tasks.map(workflowOutcome),["succeeded","excluded","excluded","succeeded"]);
  assert.deepEqual(result.row.tasks.map(t=>t.attempts),[1,0,0,1]);
  assert.deepEqual(data.calls.map(c=>c.op),["scan","scan"]);
  assert.equal(result.row.tasks[1].detail,"The failure condition was not met.");
  assert.equal(result.row.tasks[2].detail,"All upstream tasks were excluded.");

  const request=data.request;
  let first=true;
  data.request=message=>{
    if(first){first=false;throw Error("Missing file");}
    return request(message);
  };
  const failed=await data.run();
  assert.deepEqual(failed.row.tasks.map(workflowOutcome),["failed","succeeded","succeeded","upstreamFailed"]);
  const repair=await data.run(failed.baseline);
  assert.equal(repair.ok,true);
  assert.deepEqual(repair.row.tasks.map(workflowOutcome),result.row.tasks.map(workflowOutcome));

  first=true;
  scan.retries=handler.retries=1;
  const recovered=await data.run();
  assert.equal(recovered.ok,true);
  assert.deepEqual(recovered.row.tasks[0].attemptLog.map(a=>a.status),["failed","succeeded"]);
  assert.doesNotMatch(JSON.stringify(recovered),/Missing file|position/);
  assert.ok(recovered.row.tasks.slice(1).every(t=>!t.attemptLog));
});

test("all six run conditions evaluate resolved dependencies including blocked and excluded tasks",async()=>{
  const conditions=["success","anySuccess","noneFailed","done","failed","allFailed"];
  const cases=[
    [["pass"],["success","anySuccess","noneFailed","done"]],
    [["fail"],["done","failed","allFailed"]],
    [["pass","fail"],["anySuccess","done","failed"]],
    [["blocked"],["done","failed","allFailed"]],
    [["fail","blocked"],["done","failed","allFailed"]],
    [["excluded","pass"],["success","anySuccess","noneFailed","done"]],
    [["excluded","fail"],["anySuccess","done","failed"]],
    [["excluded","blocked"],["anySuccess","done","failed"]],
    [["excluded","cascade"],[]],
    [["off"],["done"],["success","anySuccess","noneFailed","failed","allFailed"]],
    [["off","pass"],["anySuccess","noneFailed","done"],["success","allFailed"]],
    [["off","excluded"],["anySuccess","noneFailed","done"],["success","allFailed"]],
    [["off","fail"],["done","failed"],["success","allFailed"]],
    [["off","pass","fail"],["anySuccess","done","failed"],["success","allFailed"]]
  ];
  for(const [parents,runs,disabled=[]] of cases){
    const {data,task,scan,gate}=await fixture();
    const excluded=task("sql",[scan],{name:"Excluded",condition:"failed"});
    const cascade=task("sql",[excluded],{name:"Cascade",condition:"done"});
    const blocked=task("sql",[gate],{name:"Blocked"});
    const tasks={pass:scan,fail:gate,excluded,cascade,blocked};
    if(disabled.length) tasks.off=task("sql",[],{name:"Off",disabled:true});
    const after=parents.map(key=>tasks[key]);
    const children=conditions.map(condition=>task("sql",after,{name:condition,condition}));
    data.parameters=[];
    data.workflow.tasks=[...Object.values(tasks),...children];
    const {row}=await data.run();
    for(const condition of conditions){
      const item=row.tasks.find(t=>t.name===condition);
      const excluded=!runs.length || condition==="failed" || condition==="allFailed";
      const expected=disabled.includes(condition)?"disabled":runs.includes(condition)?"succeeded":excluded?"excluded":"upstreamFailed";
      const label=parents.join(" + ")+" / "+condition;
      assert.equal(workflowOutcome(item),expected,label);
      assert.equal(item.attempts,runs.includes(condition)?1:0,label);
      if(!runs.includes(condition)) assert.equal(item.status,"skipped",label);
    }
  }
});

test("disabled branches keep their identities but never run or supply repair evidence",async()=>{
  const {data,query,diagnostics,report,audit,scan,gate}=await fixture();
  query.disabled=true;
  query.retries=2;
  diagnostics.after=[query.id];
  report.after=[diagnostics.id];
  data.workflow.tasks=[query,diagnostics,report,audit,scan,gate];
  // The first three sources are unavailable. All done still runs the audit.
  data.items=[];
  data.parameters=[];
  const full=await data.run();
  assert.deepEqual(data.calls.map(c=>c.op),["scan","scan","run"]);
  const plan=workflowRepair(full.baseline,data.workflow);
  assert.deepEqual(plan.reuse,[audit.id,scan.id]);
  assert.deepEqual(plan.rerun,[gate.id]);
  data.failed=0;
  const repair=await data.run(full.baseline);
  assert.equal(repair.ok,true);
  assert.deepEqual(data.calls.map(c=>c.op),["run"]);
  for(const run of [full,repair]){
    for(const task of [query,diagnostics,report]){
      const item=run.byKind(task.kind);
      assert.equal(item.taskId,task.id);
      assert.equal(item.detail,task.disabled?disabledDetail:upstreamDisabledDetail);
      assert.equal(workflowOutcome(item),"disabled");
      assert.equal(item.attempts,0);
      assert.equal(item.attemptLog,undefined);
      assert.deepEqual(item.reads,[]);
    }
  }
  query.bindings=[{name:"month",input:"other"}];
  assert.equal(workflowRepair(full.baseline,data.workflow).eligible,false);
  delete query.bindings;
  scan.disabled=true;
  assert.equal(workflowRepair(full.baseline,data.workflow).eligible,false);
  await assert.rejects(data.run(full.baseline),/graph changed/);
  assert.deepEqual(data.calls,[]);
  delete scan.disabled;
  delete query.disabled;
  assert.equal(workflowRepair(full.baseline,data.workflow).eligible,false);
});

test("historical skips, reused successes and ordinary workspace records retain their own labels",()=>{
  const taskId=randomUUID();
  for(const detail of ["No upstream task failed.","An upstream task did not succeed.",reusedDetail]){
    assert.equal(workflowOutcome({taskId,status:"skipped",detail}),"skipped");
  }
  assert.equal(workflowOutcome({status:"skipped",detail:"All upstream tasks were excluded."}),"skipped");
  assert.equal(workflowOutcome({status:"failed",detail:"Execution stopped before completion."}),"failed");
  assert.equal(workflowOutcome({taskId,status:"failed",detail:"All upstream tasks were excluded."}),"failed");
});

test("explicit branches gate a dashboard while diagnostics continue, with typed execution evidence",async()=>{
  const {data,gate,report,diagnostics,checkTask,audit}=await fixture();
  const fail=await data.run();
  assert.equal(fail.ok,false);
  const {row,byKind}=fail;
  assert.equal(byKind("quality").status,"failed");
  assert.deepEqual(byKind("quality").reads,["gold.daily"]);
  assert.equal(byKind("dashboard").status,"skipped");
  assert.deepEqual(byKind("dashboard").reads,[]);
  assert.equal(byKind("check").attempts,0);
  assert.equal(byKind("notebook").status,"succeeded");
  assert.deepEqual(byKind("notebook").reads,["bronze.rides","gold.daily"]);
  assert.deepEqual(byKind("query").reads,["bronze.rides","gold.daily"]);
  assert.equal(row.tasks.find(t=>t.taskId===audit.id).status,"succeeded");
  assert.equal(row.tasks.find(t=>t.taskId===gate.id).revision,gate.revision);
  assert.deepEqual(data.calls.filter(m=>m.parameters?.length).map(m=>m.parameters),[
    [data.parameters[0]],[data.parameters[1]],[data.parameters[0]]]);
  assert.doesNotMatch(JSON.stringify(data.calls),/Never run|Draft only/);
  assert.doesNotMatch(JSON.stringify(fail),/SELECT|2026-12-01|9007199254740993|Private row/);
  data.failed=0;
  const plan=workflowRepair(fail.baseline,data.workflow);
  assert.deepEqual(new Set(plan.rerun),new Set([gate,report,diagnostics,checkTask,audit].map(t=>t.id)));
  const repair=await data.run(fail.baseline);
  assert.equal(repair.ok,true);
  assert.equal(repair.baseline,null);
  assert.equal(repair.byKind("query").detail,reusedDetail);
  assert.deepEqual(repair.byKind("query").reads,[]);
  assert.equal(workflowOutcome(repair.byKind("notebook")),"excluded");
  assert.equal(repair.byKind("dashboard").status,"succeeded");
  assert.deepEqual(repair.byKind("dashboard").reads,["gold.daily"]);
  assert.equal(repair.byKind("check").status,"succeeded");
  assert.equal(data.calls.filter(c=>c.op==="scan").length,1);
  assert(!data.calls.some(c=>c.op==="statements"));
});

test("clones bind separate dates across attempts and cannot reuse a remapped result",async()=>{
  const {data,query,scan,gate}=await fixture();
  const previous=cloneTask(data.workflow,query,"Previous month");
  const audit=cloneTask(data.workflow,query,"Verify current month");
  previous.bindings=[{name:"month",input:"earlier"}];
  previous.retries=1;
  const earlier={name:"earlier",type:"date",value:"2026-11-01"};
  data.parameters.push(earlier);
  data.workflow.tasks=[query,previous,audit,scan,gate];
  data.onTask=(task,n)=>{
    data.bad=task.id===previous.id && n===1?"SELECT :month FROM bronze.rides;":undefined;
  };
  const {baseline,row}=await data.run();
  const [month,limit]=data.parameters,other={...earlier,name:"month"};
  assert.deepEqual(data.calls.filter(c=>c.parameters?.length).map(c=>c.parameters),
    [[month],[limit],[other],[other],[limit],[month],[limit]]);
  assert.doesNotMatch(JSON.stringify(row),/earlier|2026-11-01|2026-12-01|9007199254740993/);
  assert.deepEqual(workflowRepair(baseline,data.workflow).reuse,[query.id,previous.id,audit.id,scan.id]);

  // The prompt names, types, order and values are unchanged.
  audit.bindings=[...previous.bindings];
  assert.equal(workflowRepair(baseline,data.workflow).eligible,false);
  await assert.rejects(data.run(baseline),/Job input names changed.*Verify current month/);
  assert.deepEqual(data.calls,[]);
  delete audit.bindings;
  data.items[0].source.original+=" LIMIT 1";
  query.revision=(await workflowSources(data)).find(s=>s.kind==="query").revision;
  await assert.rejects(data.run(baseline),/changed source/);
  assert.deepEqual(data.calls,[]);
  previous.revision=audit.revision=query.revision;
  assert.deepEqual(workflowRepair(baseline,data.workflow).reuse,[scan.id]);
});

test("job date ranges bind the reviewed pair and require the same dates on repair",async()=>{
  const {data,diagnostics}=await fixture();
  const parameter={name:"period",type:"dateRange"};
  const dates={min:"2025-02-01",max:"2025-02-28"};
  const book=data.items[1].source;
  book.cells[1].source="SELECT :period.min, :window.min FROM bronze.rides";
  book.parameters.push(parameter,{...parameter,name:"window"});
  diagnostics.bindings=[{name:"window",input:"period"}];
  diagnostics.revision=(await workflowSources(data)).find(s=>s.kind==="notebook").revision;
  const input={...parameter,value:{...dates,max:""}};
  data.parameters.push(input);
  await assert.rejects(data.run(),/period.*end date/);
  assert.deepEqual(data.calls,[]);
  input.value={...dates};
  data.onTask=()=>{input.value.max="2025-03-01";};
  const failed=await data.run();
  assert.deepEqual(data.calls.find(c=>c.sql===book.cells[1].source).parameters,
    [{...parameter,value:dates},{...parameter,name:"window",value:dates}]);
  assert.doesNotMatch(JSON.stringify(failed),/2025-/);
  data.onTask=undefined;
  await assert.rejects(data.run(failed.baseline),/parameters or views changed/);
  input.value={...dates,min:"2025-02-02"};
  await assert.rejects(data.run(failed.baseline),/parameters or views changed/);
  input.value={max:dates.max,min:dates.min};
  data.failed=0;
  assert.equal((await data.run(failed.baseline)).ok,true);
});

test("reject stale pins and ineligible repairs before the first SQL request",async()=>{
  const {data,query,gate,scan,audit}=await fixture();
  const source=data.project.sources[0];
  Object.assign(source,{pattern:"rides-*.csv",recordKey:null});
  const {baseline}=await data.run();
  assert.equal(workflowRepair(structuredClone(baseline),data.workflow).eligible,false);
  const {workflow}=data;
  const copy=cloneTask(workflow,workflow.tasks[0],"Independent check");
  assert.equal(workflowRepair(baseline,{...workflow,tasks:[...workflow.tasks,copy]}).eligible,false);
  await assert.rejects(data.run({}),/failed full run/);
  assert.deepEqual(data.calls,[]);
  source.rowMode="append";
  await assert.rejects(data.run(baseline),/Inputs/);
  assert.deepEqual(data.calls,[]);
  delete source.rowMode;
  data.parameters[1].value="9007199254740994";
  await assert.rejects(data.run(baseline),/Inputs/);
  data.parameters[1].value="9007199254740993";
  data.project.views[0].sql+=" LIMIT 10";
  await assert.rejects(data.run(baseline),/changed source/);
  const first=scan.revision;
  scan.revision=audit.revision=(await workflowSources(data)).find(s=>s.kind==="sql" && s.target===scan.target).revision;
  await assert.rejects(data.run(baseline),/Inputs/);
  scan.revision=audit.revision=first;
  data.project.views[0].sql="SELECT * FROM bronze.rides";
  data.items[0].source.original+=" LIMIT 5";
  await assert.rejects(data.run(),/pin/);
  assert.deepEqual(data.calls,[]);
  const updated=await workflowSources(data);
  query.revision=updated.find(s=>s.kind==="query").revision;
  assert(workflowRepair(baseline,data.workflow).rerun.includes(query.id));
  const old=gate.after;
  gate.after=[];
  await assert.rejects(data.run(baseline),/graph changed/);
  gate.after=old;
  data.items[1].source.cells.push({type:"python",source:"print(0)"});
  await assert.rejects(data.run(),/SQL-only/);
  assert.deepEqual(data.calls,[]);
});

test("bounded retries track only successful statement references, including within a failed task",async t=>{
  const {data,query,diagnostics}=await fixture();
  query.retries=2;
  query.delayMs=1;
  data.bad="SELECT :limit FROM gold.daily";
  // Control elapsed time without relying on real scheduler precision.
  const request=data.request, waits=[];
  let now=Date.UTC(2026,0,1);
  t.mock.method(Date,"now",()=>now);
  data.request=message=>{
    if(message.sql===data.bad) now+=7;
    return request(message);
  };
  data.onRetry=(task,next)=>{waits.push(next);now+=task.delayMs;};
  const first=await data.run();
  assert.equal(first.byKind("query").attempts,3);
  assert.deepEqual(waits,[2,3]);
  assert.equal(first.byKind("query").durationMs,23);
  assert.deepEqual(first.byKind("query").attemptLog,[0,8,16].map(offset=>({
    startedAt:first.row.startedAt+offset,durationMs:7,status:"failed",position:2
  })));
  assert.equal(first.byKind("sql").startedAt,first.row.startedAt+23);
  assert.deepEqual(first.byKind("query").reads,["bronze.rides"]);
  assert.equal(first.byKind("query").status,"failed");
  assert.match(first.byKind("query").detail,/Statement 2/);
  assert.doesNotMatch(JSON.stringify(first),/Private/);
  data.onTask=(task,n)=>{if(task.id===query.id && n===2) data.bad=null;};
  const second=await data.run();
  assert.equal(second.byKind("query").attempts,2);
  assert.equal(second.byKind("query").status,"succeeded");
  assert.deepEqual(second.byKind("query").attemptLog.map(a=>[a.status,a.position]),
    [["failed",2],["succeeded",undefined]]);
  assert.equal(second.byKind("query").detail,undefined);
  assert.deepEqual(second.byKind("query").reads,["bronze.rides","gold.daily"]);
  data.bad="SELECT :month FROM gold.daily";
  diagnostics.retries=1;
  const third=await data.run();
  assert.deepEqual(third.byKind("query").attemptLog.map(a=>a.status),["succeeded"]);
  assert.deepEqual(third.byKind("notebook").attemptLog.map(a=>a.position),[3,3]);
  assert.deepEqual(waits,[2,3,2]);
  assert.equal(third.byKind("notebook").status,"failed");
  assert.match(third.byKind("notebook").detail,/Cell 3/);
  assert.deepEqual(third.byKind("notebook").reads,["bronze.rides"]);
  assert.doesNotMatch(JSON.stringify([second,third]),/SELECT|Private|2026-12-01|9007199254740993/);

  // Only a valid preflight ordinal can enter the log, never diagnostic text.
  const ordinals=[2,11,undefined];
  data.request=message=>{
    if(message.op!=="statements") return request(message);
    throw Object.assign(Error("Statement 9 · Private"),{location:{statement:ordinals.shift()}});
  };
  const rejected=(await data.run()).byKind("query");
  assert.deepEqual(rejected.attemptLog.map(a=>a.position),[2,undefined,undefined]);
  assert.deepEqual(rejected.reads,[]);
  assert.doesNotMatch(JSON.stringify(rejected),/Private|Statement 9/);
});

test("repair revalidates volatile reads and false conditions without trusting prior history",async()=>{
  const {data,query}=await fixture();
  data.items[0].source.original+=" /*\nlocaltimestamp */";
  query.revision=(await workflowSources(data)).find(s=>s.kind==="query").revision;
  data.failed=0;
  data.check=false;
  const first=await data.run();
  assert.equal(first.byKind("check").status,"failed");
  assert.equal(first.byKind("notebook").status,"skipped");
  assert.equal(first.byKind("dashboard").status,"skipped");
  assert(workflowRepair(first.baseline,data.workflow).rerun.includes(query.id));
  data.check=true;
  const second=await data.run(first.baseline);
  assert.equal(second.byKind("query").status,"succeeded");
  assert.equal(second.byKind("check").status,"succeeded");
  assert.equal(second.ok,true);
});

test("repair reruns a private dashboard query and its descendants after an independent failure",async()=>{
  const {data,report,gate,audit,query}=await fixture();
  query.retries=1;
  const board=data.items.find(item=>item.type==="Dashboard").source;
  const dataset={name:"recent",columns:[["id","INTEGER"]],depends:[board.source],
    sql:"SELECT id FROM gold.daily WHERE current_date >= :month",
    parameters:[{name:"month",type:"date",initial:"2024-01-01"}]};
  board.datasets=[dataset];
  board.widgets[0].source="dataset.recent";
  board.filters=[{source:"dataset.recent",column:"id"}];
  report.revision=(await workflowSources(data)).find(s=>s.kind==="dashboard").revision;
  report.after=[gate.id];
  const request=data.request;
  data.request=message=>message.op==="dashboardDataset"?dataset:request(message);
  data.failed=0;
  data.check=false;
  const first=await data.run();
  assert.equal(first.byKind("check").status,"failed");
  assert.equal(first.byKind("dashboard").status,"succeeded");
  assert.equal(first.row.tasks.find(t=>t.taskId===audit.id).status,"succeeded");
  // Changing only the dashboard default invalidates the saved pin.
  dataset.parameters[0].initial="2024-03-01";
  await assert.rejects(data.run(first.baseline),/changed source/);
  assert.deepEqual(data.calls,[]);
  dataset.parameters[0].initial="2024-01-01";
  data.check=true;
  const repair=await data.run(first.baseline);
  assert.equal(repair.ok,true);
  assert.equal(repair.byKind("query").detail,reusedDetail);
  assert.equal(repair.byKind("query").attemptLog,undefined);
  assert.equal(repair.byKind("dashboard").status,"succeeded");
  assert.equal(repair.row.tasks.find(t=>t.taskId===audit.id).status,"succeeded");
  const reads=data.calls.filter(m=>m.op==="run" && m.sql.includes(dataset.sql));
  assert.equal(reads.length,2);
  // A query task also uses :month. It must not override a dataset default.
  for(const read of reads) assert.deepEqual(read.parameters,[{name:"month",type:"date",value:"2024-01-01"}]);
  assert.doesNotMatch(JSON.stringify(repair.row),/current_date|2024-01-01/);
});

test("invalid parameters and Stop cannot leave an eligible success or trigger more retries",async()=>{
  const {data,query}=await fixture();
  data.parameters[0].value="2026-02-31";
  await assert.rejects(data.run(),/valid date/);
  assert.deepEqual(data.calls,[]);
  data.parameters[0].value="2026-02-25";
  data.bad="SELECT :limit FROM gold.daily";
  query.retries=2;
  query.delayMs=5000;
  data.stopped=()=>data.calls.some(c=>c.sql===data.bad);
  const tasks=[];
  await assert.rejects(executeWorkflow({...data,report:t=>tasks.push(t)}),/stopped/);
  assert.equal(tasks.length,1);
  assert.equal(tasks[0].status,"failed");
  assert.equal(workflowOutcome(tasks[0]),"canceled");
  assert.equal(workflowOutcome({status:"failed",detail:"Saved job stopped before completion."}),"canceled");
  assert.equal(tasks[0].attempts,1);
  assert.deepEqual(tasks[0].attemptLog.map(a=>[a.status,a.position]),[["canceled",undefined]]);

  let waiting=false;
  data.stopped=()=>waiting;
  data.onRetry=()=>{waiting=true;};
  const delayed=[];
  await assert.rejects(executeWorkflow({...data,report:t=>delayed.push(t)}),/stopped/);
  assert.equal(workflowOutcome(delayed[0]),"canceled");
  assert.equal(delayed[0].attempts,1);
  assert.deepEqual(delayed[0].attemptLog.map(a=>[a.status,a.position]),[["failed",2]]);

  const {data:route}=await routeFixture();
  route.decisions=[true];
  let stop=false;
  const canceled=[];
  await assert.rejects(executeWorkflow({...route,stopped:()=>stop,onTask:t=>{stop=t.kind==="condition";},
    report:t=>canceled.push(t)}),/stopped/);
  assert.deepEqual(canceled.map(workflowOutcome),["succeeded","canceled"]);
  assert.equal(canceled[1].decision,undefined);
  assert.ok(Number.isSafeInteger(canceled[1].startedAt));
});

test("saved queries and SQL notebooks validate wide results without access to session views",{timeout:90000},async()=>{
  const {withSession}=require("../cli/runner.cjs");
  const project={sources:[],views:[]};
  await withSession(project,async({request,catalog})=>{
    const scans=[];
    async function run(sql){
      const items=[
        {type:"Query",id:randomUUID(),name:"Saved query",source:{original:sql}},
        {type:"Notebook",id:randomUUID(),name:"SQL notebook",source:{cells:[{type:"sql",source:sql}]}}
      ];
      const sources=await workflowSources({project,catalog,items});
      const tasks=sources.map(({name,kind,target,revision})=>({name,kind,target,revision,id:randomUUID()}));
      const workflow={id:randomUUID(),name:"Check both sources",tasks};
      const outcomes=[];
      await executeWorkflow({workflow,project,catalog,items,report:t=>outcomes.push(t.status),
        async request(message){
          const reply=await request(message);
          if(message.op==="run") scans.push(reply);
          return reply;
        }});
      return outcomes;
    }

    const wide="SELECT "+Array.from({length:1024},(_,i)=>i+" AS c"+i).join(",");
    assert.deepEqual(await run(wide),["succeeded","succeeded"]);
    assert.deepEqual(scans,[{depends:[]},{depends:[]}]);
    assert.deepEqual(await run(wide+",1 AS extra"),["failed","failed"]);
    await assert.rejects(request({op:"run",sql:wide}),/150 columns/);

    await request({op:"sessionView",name:"scratch",sql:"SELECT 1 AS id"});
    const sql="SELECT * FROM session.scratch";
    assert.equal((await request({op:"run",sql,interactive:true})).rows.length,1);
    assert.deepEqual(await run(sql),["failed","failed"]);
    assert.equal(scans.length,2);
  });
});

test("the real offline worker handles saved batches, notebook reads and monthly checks without drafts",{
  timeout:90000
},async t=>{
  const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
  const {withSession}=require("../cli/runner.cjs");
  const folder=fs.mkdtempDisposableSync(path.join(os.tmpdir(),"dv-jobs-"));
  t.after(()=>folder.remove());
  const file=path.join(folder.path,"rides.csv");
  fs.writeFileSync(file,"id,miles\n001,30\n002,25\n003,13\n004,10\n005,13\n");
  const {data,diagnostics,query,scan,audit,report}=await fixture();
  const {project}=data;
  project.schemas=["bronze","silver","gold","dataset"];
  project.views.push({layer:"dataset",name:"rides",sql:"SELECT id FROM bronze.rides"});
  diagnostics.condition="done";
  await withSession({sources:[{...project.sources[0],path:file}],views:project.views,schemas:project.schemas},async({catalog,request})=>{
    data.catalog=catalog;
    data.request=async msg=>{
      data.calls.push(msg);
      return request(msg);
    };
    scan.revision=audit.revision=(await workflowSources(data)).find(s=>s.kind==="sql" && s.target===scan.target).revision;
    const run=await data.run();
    assert.equal(run.ok,true,JSON.stringify(run.row.tasks));
    assert.deepEqual(run.byKind("query").reads,["bronze.rides","gold.daily"]);
    assert.deepEqual(run.byKind("notebook").reads,["bronze.rides","gold.daily"]);
    assert.deepEqual(run.byKind("dashboard").reads,["gold.daily"]);
    assert.deepEqual(run.byKind("check").reads,["gold.daily"]);
    assert.equal(data.calls.some(msg=>msg.sql?.includes("Draft only")),false);
    const source=data.items[0].source;
    source.original="SELECT :month, :period.min FROM rides; SELECT :limit, :period.max FROM gold.daily";
    const range={name:"period",type:"dateRange"};
    source.originalParameters.push(range);
    query.bindings=[{name:"period",input:"cycle"}];
    data.parameters.push({...range,name:"cycle",value:{min:"2026-10-01",max:"2026-10-31"}});
    source.originalQuerySchema="bronze";
    source.querySchema="silver";
    query.revision=(await workflowSources(data)).find(s=>s.kind==="query").revision;
    const scoped=await data.run();
    assert.equal(scoped.ok,true,JSON.stringify(scoped.row.tasks));
    assert.doesNotMatch(JSON.stringify(scoped.row),/2026-10-/);
    assert.deepEqual(scoped.byKind("query").reads,["bronze.rides","gold.daily"]);
    assert.deepEqual(data.calls.filter(m=>m.querySchema).map(m=>[m.op,m.querySchema]),
      [["statements","bronze"],["run","bronze"],["run","bronze"]]);
    assert.equal(data.calls.find(m=>m.op==="statements").interactive,false);
    source.originalQuerySchema=source.querySchema;
    await assert.rejects(data.run(),/changed source/);
    assert.deepEqual(data.calls,[]);
    query.revision=(await workflowSources(data)).find(s=>s.kind==="query").revision;
    const missing=await data.run();
    assert.equal(missing.byKind("query").status,"failed");
    assert.deepEqual(missing.byKind("query").reads,[]);
    data.items[0].source.original="SELECT 22 FROM gold.daily; CREATE TABLE bad AS SELECT 1";
    delete query.bindings;
    data.parameters=data.parameters.slice(0,1);
    query.revision=(await workflowSources(data)).find(s=>s.kind==="query").revision;
    const failed=await data.run();
    assert.equal(failed.byKind("query").status,"failed");
    assert.deepEqual(failed.byKind("query").reads,[]);
    assert(!data.calls.some(msg=>msg.op==="run" && msg.sql.includes("SELECT 22")));

    // A dashboard may use the real dataset.rides and a private dataset
    // named rides in two different widgets. Evidence follows executed SQL.
    const board=data.items.find(item=>item.type==="Dashboard").source;
    const parameter={name:"private_id",type:"text",initial:"003"};
    const parsed=await request({op:"dashboardDataset",sql:"SELECT id FROM bronze.rides WHERE id=:private_id",
      parameters:[{name:parameter.name,type:parameter.type,value:parameter.initial}]});
    board.datasets=[{name:"rides",...parsed,parameters:[parameter]}];
    board.widgets[0].source="catalog:dataset.rides";
    board.widgets.push({...board.widgets[0],source:"dataset.rides"});
    data.parameters=[];
    data.workflow.tasks=[{...report,after:[],revision:(await workflowSources(data)).find(s=>s.kind==="dashboard").revision}];
    const chart=await data.run();
    assert.equal(chart.ok,true);
    assert.deepEqual(chart.byKind("dashboard").reads,["dataset.rides","bronze.rides"]);
    assert.deepEqual(chart.byKind("dashboard").dependsOn,chart.byKind("dashboard").reads);
    assert.doesNotMatch(JSON.stringify(chart.row),/catalog:dataset|SELECT|private_id/);
  });
});
