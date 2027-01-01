const test=require("node:test");
const assert=require("node:assert/strict");
const {planTasks,planRepair}=require("../src/job-repair.js");
const {executeTasks}=require("../src/job-runner.js");
const {startRun}=require("../src/job-model.js");
const {jobSession,originalId,checkEdges}=require("../src/job-session.js");
const {protectInputs}=require("../src/refresh-snapshot.js");
const {widget}=require("../src/dashboard-presets.js");

function workspace() {
  const sources=["orders","items"].map(name=>({name,format:"csv",file:"private.csv"}));
  const views=[
    {layer:"silver",name:"sales",sql:"SELECT * FROM bronze.orders"},
    {layer:"gold",name:"totals",sql:"SELECT * FROM silver.sales"},
    {layer:"gold",name:"stock",sql:"SELECT * FROM bronze.items"}
  ];
  const annotations=[
    {table:"gold.stock",expectations:[{type:"nonempty"}]},
    {table:"gold.stock",column:"id",expectations:[{type:"relationship",source:"gold.totals",sourceColumn:"id"}]}
  ];
  const checks=[{name:"Four orders",sql:"WITH t AS (SELECT * FROM gold.totals) SELECT count(*)=4 FROM t"}];
  const boards={items:[{name:"Orders",source:"gold.stock",widgets:[],filters:[{source:"gold.totals",column:"id"}]}]};
  const project={sources,views,annotations,checks,boards};
  const catalog=[...sources,...views].map(({name,layer="bronze"},i)=>({
    layer,name,columns:[["id","INTEGER"]],depends:[[],[],["bronze.orders"],["silver.sales"],["bronze.items"]][i]
  }));
  const calls=[];
  const job={project,catalog,calls,fail:"silver.sales",inputs:["gold.totals"]};
  job.request=async message=>{
    calls.push(message);
    if (message.op==="dependencies") {
      if (!job.inputs) throw Error("bad SQL");
      return {depends:job.inputs};
    }
    if (message.op==="scan" && message.key===job.fail) throw Error("private row");
    if (message.sql===checks[0].sql)
      return {fields:["ok"],types:["BOOLEAN"],rows:[[job.fail!=="check"]]};
    return {rows:[[4,0]]};
  };
  return job;
}

async function execute(job,baseline) {
  const tasks=await planTasks(job);
  const repair=baseline && planRepair(baseline,tasks);
  const run=startRun("sql","Test","Workspace");
  job.calls.length=0;
  const result=await executeTasks({...job,tasks,repair,report:run.report});
  return {...result,repair,row:run.finish()};
}

test("repair reruns failures, blocked descendants and cross-table validations only",async t=>{
  const job=workspace();
  const request=job.request;
  let now=Date.UTC(2026,0,1);
  t.mock.method(Date,"now",()=>now);
  job.request=message=>{now+=3;return request(message);};
  const {baseline,row,quality}=await execute(job);
  assert.equal(row.status,"failed");
  assert.equal(row.tasks[1].startedAt,row.startedAt+3);
  assert.equal(quality.length,1);
  assert.deepEqual(baseline.outcomes,row.tasks.map(t=>t.status));
  assert.deepEqual(row.tasks.find(t=>t.kind==="check").dependsOn,["gold.totals"]);
  assert.doesNotMatch(JSON.stringify(row),/SELECT|private|signature|definition/);
  assert.doesNotMatch(JSON.stringify(baseline),/SELECT|private|rows|file|signature/);
  const repeat=await execute(job,baseline);
  assert.equal(repeat.ok,false);
  assert.equal(repeat.baseline,null);
  assert.equal(repeat.row.tasks.at(-1).detail,"An upstream table failed its scan.");
  job.project.views[0].sql+=" WHERE id > 0";
  job.fail=null;
  const success=await execute(job,baseline);
  assert.equal(success.ok,true);
  assert.equal(success.baseline,null);
  assert.equal(success.row.status,"succeeded");
  assert.deepEqual(success.repair.rerun,["sql:silver.sales","sql:gold.totals","quality:gold.stock.id",
    "check:Four orders","dashboard:Orders"]);
  assert.deepEqual(success.repair.reuse,["sql:bronze.orders","sql:bronze.items","sql:gold.stock","quality:gold.stock"]);
  assert.deepEqual(success.row.tasks.filter(t=>t.status==="skipped").map(t=>t.durationMs),[0,0,0,0]);
  for(const run of [row,repeat.row,success.row]) for(const task of run.tasks){
    if(task.status==="skipped") assert.ok(!("startedAt" in task));
    else assert.ok(Number.isSafeInteger(task.startedAt));
  }
  assert.ok(success.row.tasks.filter(t=>t.status==="skipped").every(t=>t.detail.startsWith("Reused")));
  assert.deepEqual(job.calls.filter(c=>c.op==="scan").map(c=>c.key),["silver.sales","gold.totals"]);
  assert.deepEqual(success.quality.map(q=>q.type),["relationship"]);
  assert.equal(success.checks.length,1);
});

test("a changed successful view invalidates descendants and untouched quality stays partial",async()=>{
  const job=workspace();
  job.fail="check";
  const {baseline}=await execute(job);
  job.fail=null;
  job.project.checks[0].sql+=" /* revised */";
  const onlyCheck=await execute(job,baseline);
  assert.deepEqual(onlyCheck.repair.rerun,["check:Four orders"]);
  assert.deepEqual(onlyCheck.quality,[]);
  job.project.views[0].sql+=" WHERE id IS NOT NULL";
  const withView=await execute(job,baseline);
  assert.deepEqual(withView.repair.rerun,["sql:silver.sales","sql:gold.totals","quality:gold.stock.id",
    "check:Four orders","dashboard:Orders"]);
});

test("changed expectations and dashboard definitions rerun even on previously successful branches",async()=>{
  const job=workspace();
  job.fail="check";
  const fixedFilter={column:"id",value:"1"};
  job.project.boards.items[0].widgets.push(widget(job.catalog.at(-1),"counter",{fixedFilter}));
  const {baseline}=await execute(job);
  fixedFilter.value="PRIVATE";
  const changed=await execute(job,baseline);
  assert.deepEqual(changed.repair.rerun,["check:Four orders","dashboard:Orders"]);
  assert.ok(job.calls.some(m=>m.sql?.includes("= 'PRIVATE'")));
  assert.doesNotMatch(JSON.stringify(changed.row),/PRIVATE/);
  fixedFilter.column="missing";
  assert.equal((await execute(job,baseline)).row.tasks.at(-1).status,"failed");
  Object.assign(fixedFilter,{column:"id",value:"1"});
  job.project.annotations[1].expectations.push({type:"not_null"});
  job.project.boards.items[0].filters.push({source:"gold.stock",column:"id"});
  const repair=planRepair(baseline,await planTasks(job));
  assert.deepEqual(repair.rerun,["quality:gold.stock.id","check:Four orders","dashboard:Orders"]);
});

test("a threshold edit invalidates a successful dashboard and any pending repair",async()=>{
  const job=workspace();
  job.fail="check";
  const board=job.project.boards.items[0];
  const band={source:board.source,kind:"dimension",name:"tier",column:"id",threshold:"10",below:"Low",otherwise:"High"};
  board.calculations=[band,{...band,source:"bronze.items"}];
  board.widgets.push(widget(job.catalog.at(-1),"counter",{fixedFilter:{column:"tier",value:"High"}}));
  const {baseline,row}=await execute(job);
  const dashboard=row.tasks.at(-1);
  assert.equal(dashboard.status,"succeeded");
  assert.ok(dashboard.dependsOn.includes("bronze.items")); // Even an unused calculation was checked.
  const tasks=await planTasks(job),repair=planRepair(baseline,tasks);
  assert.ok(repair.reuse.includes("dashboard:Orders"));
  band.threshold="76543";
  await assert.rejects(executeTasks({...job,tasks,repair}),/changed/);
  job.fail=null;
  const changed=await execute(job,baseline);
  assert.equal(changed.ok,true);
  assert.deepEqual(changed.repair.rerun,["check:Four orders","dashboard:Orders"]);
  assert.ok(job.calls.some(m=>m.sql?.includes("76543")));
  assert.doesNotMatch(JSON.stringify(changed.row),/76543|threshold/);
});

test("changed SQL checks rerun even if the worker resolves the same inputs",async()=>{
  const job=workspace();
  job.fail="gold.stock";
  const {baseline}=await execute(job);
  assert.ok(planRepair(baseline,await planTasks(job)).reuse.includes("check:Four orders"));
  job.project.checks[0].sql="SELECT count(*) > 0 FROM gold.totals";
  assert.ok(planRepair(baseline,await planTasks(job)).rerun.includes("check:Four orders"));
});

test("SQL with clock or sampling inputs is rechecked even without an edit",async()=>{
  const job=workspace();
  job.project.views[2].sql+=" USING SAMPLE 10%";
  job.project.checks[0].sql="SELECT current_timestamp IS NOT NULL";
  job.inputs=[];
  const {baseline}=await execute(job);
  const repair=planRepair(baseline,await planTasks(job));
  assert.ok(repair.rerun.includes("sql:gold.stock"));
  assert.ok(repair.rerun.includes("quality:gold.stock"));
  assert.ok(repair.rerun.includes("check:Four orders"));
});

test("repair rechecks private dashboard SQL and reuses a plain Gold dashboard",async()=>{
  const job=workspace();
  const dataset={name:"stock",columns:[["id","INTEGER"]],depends:["gold.stock"],
    sql:"SELECT id FROM gold.stock WHERE current_date >= DATE '2024-01-01'"};
  const counter=widget({...dataset,layer:"dataset"},"counter");
  const uncharted={...dataset,sql:"SELECT id FROM gold.stock"};
  job.project.boards.items.push(
    {name:"Recent stock",source:"gold.stock",datasets:[dataset],widgets:[counter],filters:[]},
    {name:"Draft",source:"gold.stock",datasets:[uncharted],widgets:[],filters:[]}
  );
  const request=job.request;
  job.request=message=>message.op==="dashboardDataset"?
    [dataset,uncharted].find(d=>d.sql===message.sql):request(message);
  job.fail="check";
  const {baseline,row}=await execute(job);
  assert.ok(row.tasks.filter(t=>t.kind==="dashboard").every(t=>t.status==="succeeded"));
  job.fail=null;
  const result=await execute(job,baseline);
  assert.deepEqual(result.repair.rerun,["check:Four orders","dashboard:Recent stock","dashboard:Draft"]);
  assert.ok(result.repair.reuse.includes("dashboard:Orders"));
  assert.equal(result.ok,true);
  assert.ok(job.calls.some(m=>m.op==="run" && m.sql.includes(dataset.sql)));
  assert.doesNotMatch(JSON.stringify(result.row),/current_date/);
});

test("dashboard repair follows actual file names, private SQL and linked fields across schemas",async()=>{
  const job=workspace();
  const file={layer:"dataset",kind:"table",name:"sales",columns:[["id","INTEGER"]],depends:[]};
  const direct="catalog:dataset.sales";
  const dataset={name:"sales",columns:file.columns,sql:"SELECT id FROM silver.sales WHERE id > :cutoff",
    parameters:[{name:"cutoff",type:"number",initial:"12345678901234567890"}],depends:["silver.sales"]};
  job.catalog.push(file);
  job.project.sources.push({layer:file.layer,name:file.name,format:"csv"});
  job.project.boards.items.push({name:"Linked",source:direct,datasets:[dataset],
    widgets:[widget({...file,layer:"catalog:dataset"},"counter"),widget({...dataset,layer:"dataset"},"counter")],
    filters:[{source:direct,column:"id",mappings:[{source:"bronze.items",column:"id"}]}]});
  const request=job.request;
  job.request=m=>m.op==="dashboardDataset"?dataset:request(m);
  job.fail="dataset.sales";
  const {baseline,row}=await execute(job);
  assert.equal(row.tasks.at(-1).status,"skipped");
  assert.deepEqual(row.tasks.at(-1).dependsOn,["dataset.sales","silver.sales","bronze.items"]);
  assert.doesNotMatch(JSON.stringify(row),/catalog:dataset|SELECT/);
  job.fail=null;
  const result=await execute(job,baseline);
  assert.equal(result.ok,true);
  assert.deepEqual(result.repair.rerun,["sql:dataset.sales","dashboard:Linked"]);
  const sql=job.calls.filter(m=>m.op==="run").map(m=>m.sql);
  assert.equal(sql.filter(s=>s.includes('FROM "dataset"."sales" AS g')).length,2);
  const widgetRead=job.calls.find(m=>m.op==="run" && m.sql.includes(dataset.sql));
  assert.deepEqual(widgetRead.parameters,[{name:"cutoff",type:"number",value:"12345678901234567890"}]);
  assert.doesNotMatch(JSON.stringify(result.row),/cutoff|12345678901234567890/);
  assert.ok(sql.some(s=>s.includes('FROM "bronze"."items" AS g')));
  const tasks=await planTasks(job);
  const repair=planRepair(baseline,tasks);
  dataset.parameters[0].initial="0";
  await assert.rejects(executeTasks({...job,tasks,repair}),/changed/);
});

test("changing a reader setting, folder exclusion or row rule invalidates repair even with unchanged headers",async()=>{
  const job=workspace();
  job.project.sources[0]={name:"orders",format:"csv",pattern:"orders-*.csv",recordKey:null};
  const {baseline}=await execute(job);
  for(const options of [{csv:{delimiter:";"}},{ignoredColumns:[["region","VARCHAR"]]},{rowMode:"append"}]){
    const source=job.project.sources[0];
    job.project.sources[0]={...source,...options};
    assert.equal(planRepair(baseline,await planTasks(job)).eligible,false);
    job.project.sources[0]=source;
  }
});

test("new, missing, ambiguous, changed, unresolved or oversized graphs require a full run",async()=>{
  const {baseline}=await execute(workspace());
  for (const edit of [
    j=>j.project.boards.items.pop(),
    j=>j.project.boards.items.push({...j.project.boards.items[0],name:"New"}),
    j=>j.project.boards.items.push(j.project.boards.items[0]),
    j=>j.project.views.pop(),
    j=>j.inputs=["gold.stock"],
    j=>j.inputs=null,
    j=>j.inputs=["gold.unknown"],
    j=>j.catalog[2].depends=["bronze.items"],
    j=>j.catalog[2].depends=["gold.totals"],
    j=>j.catalog[0].columns.push(["new_field","VARCHAR"]),
    j=>j.project.sources[0].recordKey="id",
    j=>j.project.sources[0].files=["one.csv","two.csv"],
    j=>j.project.views[0].sql="x".repeat(2*1024*1024),
  ]) {
    const job=workspace();
    edit(job);
    assert.equal(planRepair(baseline,await planTasks(job)).eligible,false,String(edit));
  }
  const job=workspace();
  job.inputs=null;
  assert.equal((await execute(job)).baseline,null);
  job.inputs=[];
  job.project.annotations[1].column="id".repeat(100);
  assert.equal((await execute(job)).baseline,null);
  job.project.annotations[1].column="id";
  job.project.checks=Array.from({length:200},(_,i)=>({name:"Check "+i,sql:"SELECT TRUE"}));
  assert.equal((await execute(job)).baseline,null);
});

test("a graph that cannot fit in task history cannot support repair",async()=>{
  const job=workspace();
  job.inputs=Array.from({length:33},(_,i)=>{
    const name="source_"+i;
    job.project.sources.push({name,format:"csv"});
    job.catalog.unshift({layer:"bronze",name,columns:[["id","INTEGER"]],depends:[]});
    return "bronze."+name;
  });
  const {row,baseline}=await execute(job);
  assert.equal(row.tasks.find(t=>t.kind==="check").moreDependencies,1);
  assert.equal(baseline,null);
});

test("completed, serialized or stale attempts cannot grant repair, full CLI result stays unchanged",async()=>{
  const job=workspace(), {baseline}=await execute(job);
  const tasks=await planTasks(job);
  const repair=planRepair(baseline,tasks);
  assert.equal(planRepair(structuredClone(baseline),tasks).eligible,false);
  assert.equal(planRepair(baseline,structuredClone(tasks)).eligible,false);
  await assert.rejects(executeTasks({...job,tasks,repair:{...repair}}),/unavailable/);
  job.project.views[0].sql+=" /* changed after planning */";
  await assert.rejects(executeTasks({...job,tasks,repair}),/changed/);
  job.fail=null;
  assert.equal((await execute(job)).baseline,null);
  const records=[];
  const cli=await executeTasks({...job,report:record=>records.push(record)});
  assert.deepEqual(Object.keys(cli),["ok","quality","checks"]);
  assert.equal(cli.ok,true);
  assert.ok(records.length && records.every(task=>!("startedAt" in task)));
});

test("stopping during dependency lookup or the very last worker request cannot certify success",async()=>{
  const job=workspace();
  job.fail=null;
  const tasks=await planTasks(job);
  const run=startRun("sql","Test","Workspace");
  let stopped=false;
  const request=async msg=>{
    if (msg.op==="run" && msg.sql.includes("AS label")) stopped=true;
    return job.request(msg);
  };
  await assert.rejects(executeTasks({...job,tasks,request,stopped:()=>stopped,report:run.report}),/stopped/);
  const row=run.finish();
  assert.equal(row.status,"failed");
  assert.match(row.tasks.at(-1).detail,/stopped/);
  stopped=false;
  await assert.rejects(planTasks({...job,stopped:()=>stopped,request:()=>{stopped=true;}}),/stopped/);
});

function openJob() {
  const job=workspace();
  const {project,catalog}=job;
  for (const source of project.sources) source.file=new File(["id\n1\n"],source.name+".csv");
  project.jobs={checks:project.checks,runs:[]};
  const state={project,catalog,boards:project.boards};
  const session=jobSession(state,{
    runBatch:task=>task(null,()=>!!job.closed,job),
    refresh(){}
  });
  return {job,state,session};
}

test("only the original failed run is reusable, even after a partial retry or a matching import",async()=>{
  const {job,state,session}=openJob();
  const {perform}=session;
  await perform();
  const original=state.project.jobs.runs[0];
  assert.equal((await perform(original,true)).eligible,true);
  assert.equal((await perform(structuredClone(original),true)).eligible,false);
  await perform(original);
  const failed=state.project.jobs.runs[0];
  assert.equal(originalId(failed),original.id);
  assert.equal(failed.status,"failed");
  assert.deepEqual(state.quality,[]);
  assert.equal((await perform(failed,true)).eligible,true);
  // Even a plausible repair label in the same history grants no reuse.
  const imported={...structuredClone(failed),id:crypto.randomUUID()};
  state.project.jobs.runs.unshift(imported);
  assert.equal((await perform(imported,true)).eligible,false);
  assert.equal((await perform(failed,true)).eligible,true);
  job.fail=null;
  await perform(failed);
  const repaired=state.project.jobs.runs[0];
  assert.equal(originalId(repaired),original.id);
  assert.equal(repaired.status,"succeeded");
  assert.equal(state.project.jobs.runs.at(-1),original);
  await perform();
  assert.equal((await perform(original,true)).eligible,false);
  assert.equal(state.quality.length,2);
});

test("a new file object, changed bytes under the same identity or a reset disallows reuse",async()=>{
  const {job,state,session}=openJob();
  await session.perform();
  const [original]=state.project.jobs.runs;
  const [source]=state.project.sources, file=source.file;
  source.file=new File([file],file.name,{lastModified:file.lastModified});
  assert.equal((await session.perform(original,true)).eligible,false);
  source.file=file;
  // Simulate a disk-backed file whose bytes changed after the original scan.
  const replaced=new Blob(["id\n2\n"]);
  file.slice=(...args)=>replaced.slice(...args);
  job.calls.length=0;
  assert.equal((await session.perform(original)).eligible,false);
  assert.equal(job.calls.some(c=>c.op==="scan" || c.op==="run"),false);
  assert.equal(state.project.jobs.runs.length,1);
  delete file.slice;
  assert.equal((await session.perform(original,true)).eligible,true);
  // Enabling a gate protects the same bytes but changes a passing rule.
  state.project.annotations[0].expectations[0].blockRefresh=true;
  state.project=await protectInputs(state.project);
  const review=await session.perform(original,true);
  assert.ok(review.reuse.includes("sql:bronze.orders"));
  assert.ok(review.rerun.includes("quality:gold.stock"));
  session.reset();
  assert.equal((await session.perform(original,true)).eligible,false);
});

test("stopping a confirmed repair during file verification records the interruption",async()=>{
  const {job,state,session}=openJob();
  await session.perform();
  const original=state.project.jobs.runs[0];
  const file=state.project.sources[0].file;
  const slice=file.slice.bind(file);
  file.slice=(...args)=>{
    session.stop();
    job.closed=true;
    return slice(...args);
  };
  await session.perform(original);
  const [stopped,parent]=state.project.jobs.runs;
  assert.equal(stopped.status,"failed");
  assert.match(stopped.name,/Stopped repair/);
  assert.ok(!("startedAt" in stopped.tasks[0]));
  assert.equal(parent,original);
  assert.deepEqual(state.quality,[]);
  assert.equal((await session.perform(stopped,true)).eligible,false);
});

test("interruption and startup failure keep distinct records and discard incomplete validation",async()=>{
  const {job,state,session}=openJob();
  const request=job.request;
  job.request=message=>{
    if (message.op==="scan") {
      session.stop();
      job.closed=true;
    }
    return request(message);
  };
  state.quality=[{passed:true}];
  await session.perform();
  const [stopped]=state.project.jobs.runs;
  assert.equal(stopped.status,"failed");
  assert.match(stopped.name,/stopped/i);
  assert.deepEqual(state.quality,[]);
  assert.equal((await session.perform(stopped,true)).eligible,false);

  const unavailable=jobSession(state,{runBatch(){throw Error("private startup error");},refresh(){}});
  await unavailable.perform();
  const [failed]=state.project.jobs.runs;
  assert.equal(failed.status,"failed");
  assert.doesNotMatch(JSON.stringify(failed),/private|stopped/i);
  assert.equal((await unavailable.perform(failed,true)).eligible,false);
});

test("truncated history never certifies reuse even if all task definitions fit",async()=>{
  const {job,state,session}=openJob();
  const depends=Array.from({length:32},(_,i)=>{
    const name="source_"+i+"x".repeat(50);
    job.project.sources.push({name,format:"csv",file:new File(["id\n1\n"],"source.csv")});
    job.catalog.unshift({layer:"bronze",name,columns:[["id","INTEGER"]],depends:[]});
    return "bronze."+name;
  });
  for (let i=0;i<100;i++) {
    const view={layer:"silver",name:"many_inputs_"+i};
    job.project.views.push({...view,sql:"SELECT 1 FROM "+depends.join(", ")});
    job.catalog.push({...view,columns:[["1","INTEGER"]],depends});
  }
  await session.perform();
  const [original]=state.project.jobs.runs;
  assert.ok(original.omitted>0);
  assert.equal((await session.perform(original,true)).eligible,false);
});

test("dependency edits permit later independent views and reject cycles or unknown inputs",()=>{
  const {catalog}=workspace();
  checkEdges(catalog,"silver.sales",["bronze.items"]);
  assert.throws(()=>checkEdges(catalog,"silver.sales",["silver.sales"]),/cycle/i);
  assert.throws(()=>checkEdges(catalog,"silver.sales",["gold.totals"]),/cycle/i);
  checkEdges(catalog,"silver.sales",["gold.stock"]);
  assert.throws(()=>checkEdges(catalog,"silver.sales",["bronze.missing"]));
  assert.deepEqual(catalog[2].depends,["bronze.orders"]);
});

test("a later Gold input runs before Silver and invalidates linked checks on repair",async()=>{
  const job=workspace();
  const [orders,items,sales,totals,stock]=job.catalog;
  job.project.views[0].sql="SELECT * FROM gold.stock";
  job.catalog=[orders,items,stock,{...sales,depends:["gold.stock"]},totals];
  job.fail="gold.stock";
  const {baseline,row}=await execute(job);
  assert.ok(baseline);
  assert.equal(row.status,"failed");
  assert.ok(!job.calls.some(c=>c.op==="scan" && c.key==="silver.sales"));
  job.fail=null;
  const result=await execute(job,baseline);
  assert.equal(result.ok,true);
  assert.deepEqual(job.calls.filter(c=>c.op==="scan").map(c=>c.key),["gold.stock","silver.sales","gold.totals"]);
  assert.deepEqual(result.repair.reuse,["sql:bronze.orders","sql:bronze.items"]);
  assert.equal(result.quality.length,2);
});
