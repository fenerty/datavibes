const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {run} = require("../cli/datavibes.cjs");
const {format} = require("../cli/eval.cjs");
const {withSession} = require("../cli/runner.cjs");
const {readSuite} = require("../src/eval-spec.js");
const {sumDifference} = require("../src/eval-trial.js");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"dv-eval-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const dir = path.join(root,"project");
  const file = name=>path.join(dir,name);
  return {dir,file,write:(name,value)=>fs.writeFileSync(file(name),value),
    read:name=>fs.readFileSync(file(name),"utf8")};
}

const unchanged = {unchanged:"gold.results"};
const reverse = {name:"Reverse",change:"reverse",input:"bronze.rows",expect:[unchanged]};
const duplicate = {...reverse,change:"duplicate",row:1};
const copy = {...duplicate,change:"copy",set:{id:"002"}};

test("evaluation specs reject ambiguous actions, implicit casts, fragments and empty passes",()=>{
  const suite = (...cases)=>readSuite({version:1,cases});
  assert.deepEqual(suite(copy),[copy]);
  assert.throws(()=>readSuite({version:2,cases:[copy]}));
  assert.throws(()=>suite());
  assert.throws(()=>suite(copy,copy));
  assert.throws(()=>suite(...Array(33).fill(copy)));
  for (const item of [null, {...reverse,name:" "},{...duplicate,row:0},{...copy,set:{}},
    {...copy,set:{x:1}},{...copy,set:{x:"a\0b"}},{...reverse,sql:"DELETE"},
    {...copy,match:{id:"a"}},{...copy,row:undefined,match:{}},
    {...copy,input:"gold.sales"},{...copy,change:"duplicate"},{...reverse,change:"replay"},
    {...copy,expect:[]},{...copy,expect:[{unchanged:"gold.results; DROP"}]},
    {...copy,expect:[{table:"gold.results",sum:"x",delta:0.1}]},
    {...copy,expect:[{table:"gold.results",sum:"x",delta:"1e9"}]},
    {...copy,expect:[{table:"gold.results",rowsDelta:0.1}]},{...copy,expect:[{...unchanged,file:"x.sql"}]}])
    assert.throws(()=>suite(item),/Case 1/);
  assert.deepEqual(sumDifference("9007199254740994.01","9007199254740994.02","-0.01"),
    {actual:"-0.01",passed:true});
  assert.deepEqual(sumDifference("0","-0.02","0.020"),{actual:"0.020",passed:true});
});

test("start with a project, choose an output, and never overwrite a suite or accept escaped paths",async t=>{
  const {dir,read,write}=fixture(t);
  await run(["init",dir,"--example","rides"]);
  const cmd=["eval",dir];
  await assert.rejects(run(cmd),/--init/);
  await assert.rejects(run([...cmd,"--init","--table","gold.nope"]),/catalog/);
  await assert.rejects(run([...cmd,"--init","--input","silver.rides"]),/Bronze/);
  await assert.rejects(run([...cmd,"--init","--file","datavibes.json"]),/--init/);
  await assert.rejects(run([...cmd,"--input","bronze.rides"]),/--init/);
  const starter=await run([...cmd,"--init","--input","bronze.rides"]);
  assert.equal(starter.table,"gold.ride_log");
  const text=read("evals.json");
  assert.equal((await run([...cmd,"--list"])).cases.length,2);
  await assert.rejects(run([...cmd,"--case","missing"]),/--list/);
  await assert.rejects(run([...cmd,"--init"]),/already exists/);
  await assert.rejects(run([...cmd,"--file","../other.json"]),/relative/);
  write("other.json",JSON.stringify({version:1,cases:[{...reverse,expect:[{file:"../answer.sql"}]}]}));
  await assert.rejects(run([...cmd,"--file","other.json"]),/relative/);
  assert.equal(read("evals.json"),text);
});

test("NYC taxi starter writes editable Home definitions and three variations without source rows",async t=>{
  const {dir,file,write,read}=fixture(t);
  const {taxiProject}=require("../src/taxi-example.js");
  const lab=taxiProject(true);
  const created=await run(["init",dir,"--example","nyc-taxi"]);
  assert.equal(created.evals,file("evals.json"));
  assert.deepEqual(fs.readdirSync(file("data")),[]);
  assert.deepEqual(JSON.parse(read("datavibes.json")).inputs,[
    {name:"trips",file:"data/trips.csv"},{name:"zones",file:"data/zones.csv"}
  ]);
  await assert.rejects(run(["validate",dir]),/trips\.csv/);
  // Headers alone let the real manifest reader check the CLI mapping without
  // downloading data or launching a second copy of the SQL worker in CI.
  for (const input of lab.inputs) write("data/"+input.name+".csv",input.columns.map(([name])=>name).join(",")+"\n");
  const project=require("../cli/manifest.cjs").read(dir);
  const trim=({sql,...item})=>({...item,sql:sql.trimEnd()});
  assert.deepEqual(project.views.map(trim),lab.views.map(trim));
  assert.deepEqual(project.checks.map(trim),lab.jobs.checks.map(trim));
  assert.deepEqual(project.annotations,lab.annotations);
  assert.deepEqual(project.boards,lab.workspace.boards);
  const {cases}=await run(["eval",dir,"--list"]);
  assert.deepEqual(cases.map(c=>[c.input,c.change,c.checks]),[
    ["bronze.zones","duplicate",2],["bronze.zones","reverse",2],["bronze.trips","duplicate",2]
  ]);
});

test("High Street passes, then catches equal-priced purchases lost by a DISTINCT sum", {timeout:180000},async t=>{
  const {dir,write,read}=fixture(t);
  await run(["init",dir,"--example","high-street"]);
  const initial=["data/sales.csv","data/refunds.csv","datavibes.json","evals.json"].map(read);
  const good=await run(["eval",dir]);
  assert.equal(good.ok,true,format(good));
  assert.equal(good.baseline.expectations,28);
  assert.equal(good.baseline.checks,3);
  assert.equal(good.summary.passed,6);
  assert.equal(good.cases[3].results[1].actual,"89.99");
  assert.equal(good.cases[4].results[2].actual,"-89.99");
  assert.equal(good.cases[5].results[2].actual,"-3.25");
  const sql="gold/store_totals.sql";
  write(sql,read(sql).replace("sum(net_usd)","sum(DISTINCT net_usd)"));
  const result=spawnSync(process.execPath,[path.join(__dirname,"../cli/datavibes.cjs"),"eval",dir,
    "--case",good.cases[3].name,"--json"],{encoding:"utf8",timeout:90000});
  assert.equal(result.status,1,result.stderr);
  const wrong = JSON.parse(result.stdout);
  assert.equal(wrong.ok,false);
  assert.equal(wrong.baseline.passed,true);
  assert.deepEqual(wrong.summary,{total:1,passed:0,failed:1,error:0,skipped:0});
  assert.match(format(wrong),/expected change 89\.99, observed 0\.00/);
  assert.deepEqual(wrong.cases[0].results.map(r=>r.passed),[true,false,false]);
  assert.deepEqual(["data/sales.csv","data/refunds.csv","datavibes.json","evals.json"].map(read),initial);
});

test("variations see all rows, keep multiplicity, bind cell values and roll back errors", {timeout:90000}, async t=>{
  const {dir,write,file}=fixture(t);
  fs.mkdirSync(dir);
  const csv = "id,dv_position,amount\n" + Array.from({length:211},(_,i)=>i+",first,1.25").join("\n")+"\n";
  write("all.csv",csv);
  const sources=[{name:"rows",format:"csv",path:file("all.csv")}];
  const views=[{layer:"gold",name:"results",sql:"SELECT id,dv_position,amount::DECIMAL(18,2) AS amount FROM bronze.rows"}];
  await withSession({sources,views},async({request})=>{
    const trial=(item,assertions=[],quality=[])=>request({op:"trial",trial:item,assertions,quality});
    const compare = await trial({...duplicate,row:211});
    assert.deepEqual(compare.results[0],{...unchanged,removed:0,added:1,passed:false});
    await assert.rejects(trial({...copy,row:212}),/does not exist/);
    await assert.rejects(trial({...copy,set:{missing:"value"}}),/No such column/);
    await assert.rejects(trial({...copy,set:{id:"0"}}),/No values changed/);
    await assert.rejects(trial({...copy,set:{amount:"PRIVATE_MARKER"}}),e=>!e.message.includes("PRIVATE_MARKER"));
    const {row,...keyed}=copy;
    await assert.rejects(trial({...keyed,match:{dv_position:"first"}}),/More than one/);
    await assert.rejects(trial({...keyed,match:{id:"missing"}}),/No matching/);
    const custom={...copy,expect:[{file:"check.sql"}]};
    await assert.rejects(trial(custom,["SELECT * FROM gold.results"]),/BOOLEAN/);
    await assert.rejects(trial(custom,["DELETE FROM bronze.rows"]),/read-only/);
    const result=await trial({...custom,set:{id:"O'Brien; --",amount:null}},
      ["SELECT count(*) = 1 FROM gold.results WHERE id='O''Brien; --' AND amount IS NULL"],
      ["SELECT count(*),count(*) - count(amount) FROM gold.results"]);
    assert.equal(result.results[0].passed,true);
    assert.deepEqual(result.failures,[{i:0,failed:1,total:212}]);
    assert.deepEqual((await request({op:"run",sql:"SELECT count(*),sum(amount) FROM gold.results"})).rows,[[211,"263.75"]]);
    assert.equal(fs.readFileSync(file("all.csv"),"utf8"),csv);
    const typed = await request({op:"export",sql:"SELECT * FROM gold.results"});
    write("typed.parquet",typed.bytes);
  });
  const typed=[{name:"rows",format:"parquet",path:file("typed.parquet")}];
  await withSession({sources:typed,views:[]},async({request})=>{
    const trial={...reverse,change:"update",match:{id:"210",dv_position:"first"},set:{amount:"1.256"},
      expect:[{table:"bronze.rows",sum:"amount",delta:"0.01"}]};
    const send=()=>request({op:"trial",trial,quality:[],assertions:[]});
    await assert.rejects(send(),/rounding/);
    trial.set.amount="1.26";
    assert.equal((await send()).results[0].passed,true);
  });
});

test("baseline failures skip cases and new violations on varied data fail the case", {timeout:90000}, async t=>{
  const {dir,read,write}=fixture(t);
  await run(["init",dir,"--example","rides"]);
  const doc=JSON.parse(read("datavibes.json"));
  doc.annotations[0].expectations=[{type:"nonempty"}];
  doc.annotations.push({table:"bronze.rides",column:"weekday",expectations:[{type:"not_blank"}]});
  write("datavibes.json",JSON.stringify(doc));
  write("small.json",JSON.stringify({version:1,cases:[
    {...copy,name:"Clear day",input:"bronze.rides",change:"update",set:{weekday:null},
      expect:[{table:"bronze.rides",rowsDelta:0}]},
    {...duplicate,name:"Bad row",input:"bronze.rides",row:111,expect:[{unchanged:"gold.ride_log"}]},
    {name:"Recovery",change:"replay",expect:[{unchanged:"gold.ride_log"}]}
  ]}));
  const cmd=["eval",dir,"--file","small.json"];
  const mixed=await run(cmd);
  assert.deepEqual(mixed.cases.map(c=>c.status),["failed","error","passed"]);
  assert.equal(mixed.cases[0].failedQuality[0].column,"weekday");
  write("checks/weekly.sql","SELECT false");
  const skipped=await run(cmd);
  assert.equal(skipped.ok,false);
  assert.equal(skipped.summary.skipped,3);
  assert.equal(skipped.baseline.failedChecks.length,1);
  write("silver/rides.sql","SELECT miles::INTEGER AS n FROM bronze.rides");
  doc.views=doc.views.slice(0,1);
  write("datavibes.json",JSON.stringify(doc));
  write("data/rides.csv","ride_id,weekday,miles\n001,Mon,PRIVATE_MARKER\n");
  await assert.rejects(run(cmd),e=>/baseline/.test(e.message) && !e.message.includes("PRIVATE_MARKER"));
});
