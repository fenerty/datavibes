const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {run}=require("../cli/datavibes.cjs");
const {readHistory,readJobs,startRun,mergeRuns,addRun}=require("../src/job-model.js");
const {parseRecipe,recipe}=require("../src/project.js");

async function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"dv-jobs-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const dir=path.join(root,"rides");
  await run(["init",dir,"--example","rides"]);
  const file=name=>path.join(dir,name);
  const read=name=>fs.readFileSync(file(name),"utf8");
  const write=(name,data)=>fs.writeFileSync(file(name),data);
  return {dir,file,read,write};
}

test("bounded history keeps the first failure and rejects payloads masquerading as metadata",()=>{
  const job=startRun("sql","Local","Workspace");
  for (let i=0;i<300;i++) job.report({name:"View "+i,kind:"sql",status:"succeeded",durationMs:1});
  const row=job.finish("Could not publish.");
  assert.equal(row.status,"failed");
  assert.equal(row.tasks.at(-1).status,"failed");
  assert.equal(row.tasks.length+row.omitted,301);
  const runs=Array.from({length:30},(_,i)=>({...row,id:crypto.randomUUID(),startedAt:i+1}));
  const recent=mergeRuns([],runs);
  assert.ok(recent.length<=25 && recent[0].startedAt===30);
  const latest={...row,startedAt:1};
  assert.equal(addRun(recent,latest)[0].id,latest.id);
  const read=entry=>readHistory({version:1,runs:[entry]});
  assert.deepEqual(read(row),[row]);
  assert.throws(()=>read({...row,script:"anything"}));
  assert.throws(()=>read({...row,tasks:[{...row.tasks[0],sql:"select 1"}]}));
  assert.throws(()=>read({...row,status:"succeeded"}));
  assert.throws(()=>readJobs({runs:[],checks:[{name:"a",sql:" ",command:"x"}]}));
  assert.throws(()=>readHistory({version:1,runs:[row,row]}));
  assert.equal(mergeRuns([row],[{...row,name:"replacement"}])[0].name,"Local");
});

test("reader, lock and explicit commands protect prior files",async t=>{
  const {dir,read,write,file}=await fixture(t);
  assert.deepEqual(await run(["runs",dir]),{runs:[]});
  await assert.rejects(run(["python",dir,"--file","code.py","--table","bronze.x"]),/trust/);
  await assert.rejects(run(["dbt",dir]),/target/);
  await assert.rejects(run(["run",dir,"--trust"]),/Unexpected/);
  assert.equal(fs.existsSync(file("datavibes.runs.json")),false);
  write(".datavibes-job.lock","held");
  await assert.rejects(run(["run",dir]),/job lock/);
  assert.equal(read(".datavibes-job.lock"),"held");
  fs.unlinkSync(file(".datavibes-job.lock"));
  write("datavibes.runs.json","unrelated");
  await assert.rejects(run(["run",dir]),/Invalid/);
  assert.equal(read("datavibes.runs.json"),"unrelated");
  assert.equal(fs.existsSync(file(".datavibes-job.lock")),false);
});

test("run records actual view scans, checks, dashboards and the failed branch without replacing the last good project", {timeout:90000},async t=>{
  const {dir,read,write}=await fixture(t);
  const first=await run(["run",dir]);
  assert.equal(first.run.status,"succeeded");
  const saved=read("rides.datavibes.json");
  const spec=parseRecipe(saved);
  assert.equal(spec.version,8);
  assert.equal(spec.jobs.checks.length,1);
  assert.deepEqual(spec.jobs.runs[0],first.run);
  assert.ok(first.run.tasks.some(t=>t.kind==="dashboard" && t.status==="succeeded"));
  assert.deepEqual(first.run.tasks.find(t=>t.output==="gold.ride_log").dependsOn,["silver.rides"]);
  assert.equal(recipe({sources:[],views:[],jobs:spec.jobs},[]).jobs,undefined);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:7})),/version 8/);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,workspace:undefined})));
  const check=read("checks/weekly.sql");
  write("checks/weekly.sql","SELECT false AS private_check_value FROM gold.ride_log LIMIT 1");
  const second=await run(["run",dir,"--replace"]);
  assert.equal(second.ok,false);
  assert.equal(second.run.tasks.find(t=>t.kind==="check").status,"failed");
  write("checks/weekly.sql",check);
  write("silver/rides.sql",read("silver/rides.sql").replace(/^/,"SELECT * REPLACE (CAST('private_bad_cast' AS INTEGER) AS miles) FROM (\n").replace(/;?\s*$/,"\n)"));
  const third=await run(["run",dir,"--replace"]);
  assert.equal(third.ok,false);
  const byOutput=key=>third.run.tasks.find(t=>t.output===key);
  assert.equal(byOutput("silver.rides").status,"failed");
  assert.equal(byOutput("gold.ride_log").status,"skipped");
  assert.equal(third.run.tasks.find(t=>t.kind==="dashboard").status,"skipped");
  assert.equal(read("rides.datavibes.json"),saved);
  assert.deepEqual((await run(["runs",dir,"--id",second.run.id])).run,second.run);
  assert.doesNotMatch(read("datavibes.runs.json"),/private_|\.csv|SELECT|FROM |stack|raw rows/i);
  assert.equal((await run(["runs",dir])).runs.length,3);
});
