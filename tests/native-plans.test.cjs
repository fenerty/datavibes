const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const childProcess=require("node:child_process");
const {EventEmitter}=require("node:events");
const {init}=require("../cli/init.cjs");
const {localJob}=require("../cli/local-job.cjs");

const python=process.env.DV_TEST_PYTHON;
async function fixture(t,example) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"dv-native-plan-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const dir=path.join(root,"Order lab");
  await init(dir,example);
  const file=name=>path.join(dir,name);
  const read=name=>fs.readFileSync(file(name),"utf8");
  const write=(name,body)=>fs.writeFileSync(file(name),body);
  const job=()=>localJob({dir,python:python||process.execPath,trust:true});
  return {dir,file,read,write,job};
}

async function execute(job,controller=new AbortController()) {
  const {run,historySaved}=await job.run(controller.signal,()=>{});
  assert.equal(historySaved,true);
  assert.equal(run.trigger,"Workspace");
  return run;
}

test("fresh tests keep safe timings and names only, including warnings, failures and cancellation",async t=>{
  const {file,write,read,job}=await fixture(t,"dbt-job");
  write("data/orders.parquet","simulated");
  fs.mkdirSync(file("target"));
  write("target/run_results.json",JSON.stringify({args:{which:"build"},
    results:[{unique_id:"test.orders.stale",status:"pass",failures:0}]}));
  const plan=job();
  let rows,which,exit,abort;
  t.mock.method(childProcess,"spawn",(_exe,_args,{cwd})=>{
    const child=new EventEmitter();
    if (rows) {
      fs.writeFileSync(path.join(cwd,"target/run_results.json"),JSON.stringify({args:{which},results:rows}));
      fs.writeFileSync(path.join(cwd,"target/manifest.json"),"{}");
    }
    queueMicrotask(()=>{abort?.abort();child.emit("close",exit);});
    return child;
  });
  const sample={unique_id:"test.orders.not_null_orders_id.a123",status:"pass",failures:0,
    execution_time:0.2436,message:"PRIVATE",compiled_code:"PRIVATE"};
  which="build";
  exit=1;
  const failed=await execute(plan);
  assert.deepEqual(failed.tasks.map(t=>t.kind),["dbt"]);
  assert.equal(failed.status,"failed");
  rows=[sample,{...sample,unique_id:"test.orders.control",status:"fail",failures:1},
    {...sample,unique_id:"test.orders.sibling",status:"skipped"},
    {...sample,unique_id:"test.orders.BAD PATH"},sample];
  const broken=await execute(plan);
  assert.deepEqual(broken.tasks.map(t=>[t.name,t.status]),[
    ["dbt build","failed"],["not_null_orders_id","succeeded"],["control","failed"],["sibling","skipped"]
  ]);
  assert.ok(broken.tasks.every(t=>t.revision===plan.fingerprint));
  assert.ok(broken.tasks.slice(1).every(t=>t.kind==="nativeTest" && t.durationMs===244 && !t.output));
  exit=0;
  rows=[{...sample,status:"warn",failures:2}];
  const warning=await execute(plan);
  assert.equal(warning.status,"failed");
  assert.equal(warning.tasks[1].status,"skipped");
  assert.match(warning.tasks[1].detail,/warning/);
  rows=[{...sample,failures:1}];
  const unconfirmed=await execute(plan);
  assert.deepEqual(unconfirmed.tasks.map(t=>[t.kind,t.status]),[["dbt","succeeded"],["nativeTest","failed"]]);
  which="compile";
  assert.deepEqual((await execute(plan)).tasks.map(t=>t.kind),["dbt"]);
  which="build";
  exit=null;
  assert.deepEqual((await execute(plan)).tasks.map(t=>t.kind),["dbt"]);
  exit=0;
  abort=new AbortController();
  const cancelled=await execute(plan,abort);
  assert.deepEqual(cancelled.tasks.map(t=>[t.kind,t.status]),[["dbt","failed"]]);
  assert.doesNotMatch(read("datavibes.runs.json"),/PRIVATE|stale|BAD PATH/);
  assert.equal(plan.result(),undefined);
  assert.ok(!fs.existsSync(file("runs")));
});

test("standalone Python validates the restored project before publication, then standalone dbt consumes its snapshot",
  {timeout:180000,skip:!python && "Set DV_TEST_PYTHON to a trusted dbt-duckdb environment."},async t=>{
    const py=await fixture(t,"python-job");
    const doc=JSON.parse(py.read("datavibes.json"));
    doc.views.push({name:"gold.receipts",file:"gold/receipts.sql"});
    doc.checks.push({name:"Four receipts",file:"checks/receipts.sql"});
    doc.annotations.push({table:"gold.receipts",column:"order_id",expectations:[{type:"unique"}]});
    doc.dashboards.push({name:"Sales",source:"gold.receipts",widgets:[{kind:"counter",title:"Receipts",op:"count"}]});
    py.write("gold/receipts.sql","select distinct order_id from bronze.orders");
    py.write("checks/receipts.sql","select count(*) = 4 from gold.receipts");
    py.write("datavibes.json",JSON.stringify(doc));
    const plan=py.job();
    assert.equal(plan.info.dbt,false);
    assert.equal(plan.info.steps.length,1);
    const first=await execute(plan);
    assert.equal(first.kind,"python");
    assert.equal(first.status,"succeeded");
    assert.deepEqual(first.tasks.map(t=>t.kind),["python","sql","sql","quality","check","dashboard"]);
    assert.equal(first.tasks[0].revision,plan.fingerprint);
    assert.equal(first.tasks[2].output,"gold.receipts");
    const published=JSON.parse(plan.result().json);
    assert.equal(published.jobs.checks[0].name,"Four receipts");
    assert.deepEqual(JSON.parse(py.read("datavibes.json")),doc);
    assert.ok(!fs.existsSync(py.file("data/python/orders.parquet")));
    py.write("checks/receipts.sql","select count(*) = 5 from gold.receipts");
    assert.equal((await execute(plan)).tasks[0].name,"Prepare inputs");
    assert.equal(plan.result().id,first.id);
    const bad=await execute(py.job());
    assert.deepEqual(bad.tasks.filter(t=>t.status==="failed").map(t=>t.name),["Four receipts"]);
    assert.deepEqual(fs.readdirSync(py.file("runs")),[first.id]);

    const dbt=await fixture(t,"dbt-job");
    assert.throws(dbt.job,/orders\.parquet/);
    fs.copyFileSync(plan.result().files()[0],dbt.file("data/orders.parquet"));
    const build=dbt.job();
    assert.equal(build.info.dbt,true);
    assert.deepEqual(build.info.steps,[]);
    assert.deepEqual(build.info.inputs,["data/orders.parquet"]);
    const result=await execute(build);
    assert.equal(result.kind,"dbt");
    assert.equal(result.status,"succeeded");
    assert.deepEqual(result.tasks.map(t=>t.kind),["dbt","nativeTest","sql","dbt","test"]);
    const [native,replay]=result.tasks.filter(t=>t.name==="order_totals_match");
    assert.equal(native.revision,build.fingerprint);
    assert.equal(native.output,undefined);
    assert.equal(replay.output,"gold.order_totals_match_exceptions");
    assert.equal(replay.revision,undefined);
    const sql="models/order_totals.sql";
    dbt.write(sql,dbt.read(sql).replace("quantity * unit_price","unit_price"));
    const failedPlan=dbt.job();
    assert.notEqual(failedPlan.fingerprint,build.fingerprint);
    const failed=await execute(failedPlan);
    assert.deepEqual(failed.tasks.map(t=>[t.kind,t.status]),[["dbt","failed"],["nativeTest","failed"]]);
    assert.equal(failed.tasks[1].name,"order_totals_match");
    assert.equal(failed.tasks[1].revision,failedPlan.fingerprint);
    assert.equal(failedPlan.result(),undefined);
    assert.deepEqual(fs.readdirSync(dbt.file("runs")),[result.id]);
    assert.ok(!fs.existsSync(dbt.file("target")));
  });
