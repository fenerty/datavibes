const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {init} = require("../cli/init.cjs");
const {prepareJob} = require("../cli/job-stage.cjs");

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"dv-stage-test-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const dir = path.join(root,"orders");
  await init(dir,"jobs");
  const file = name=>path.join(dir,name);
  function write(name,content) {
    fs.mkdirSync(path.dirname(file(name)),{recursive:true});
    fs.writeFileSync(file(name),content);
  }
  const config = JSON.parse(fs.readFileSync(file("datavibes.job.json")));
  const doc = JSON.parse(fs.readFileSync(file("datavibes.json")));
  function prepare(job=config,project=doc) {
    write("datavibes.job.json",JSON.stringify(job));
    write("datavibes.json",JSON.stringify(project));
    return prepareJob(dir);
  }
  function stage(job) {
    const work = job.stage();
    t.after(work.dispose);
    return work;
  }
  return {config,doc,dir,file,write,prepare,stage};
}

test("a fresh order job stages only reviewed definitions and fresh data on each run",async t=>{
  const {config,doc,dir,file,write,prepare,stage} = await fixture(t);
  doc.inputs.push({name:"items",file:"data/items.csv"});
  doc.inputs.push({name:"events",file:"data/events.ndjson"});
  doc.inputs.push({name:"rates",file:"data/rates.TAB"});
  config.python[0].inputs = ["bronze.items"];
  config.data = ["raw/lines.csv","raw/labels.tsv"];
  for (const other of ["target/run_results.json","models/extra.sql","dbt_packages/demo.sql","raw/extra.csv",
      "data/python/orders.parquet","datavibes.runs.json",".env","note.txt"]) write(other,"private");
  write("data/items.csv","id\n1");
  write("data/events.ndjson",'{"id":"001"}\n');
  write("data/rates.TAB","id\trate\n001\t1\n");
  write("raw/labels.tsv","id\tlabel\n001\tFirst\n");
  write("raw/lines.csv","line\n1");
  const plan = prepare();
  assert.equal(plan.name,config.name);
  assert.match(plan.fingerprint,/^[0-9a-f]{64}$/);
  assert.deepEqual(plan.python,config.python);
  assert.throws(()=>plan.python[0].inputs.push("bronze.extra"));
  const a = stage(plan);
  for (const name of ["prepare.py",...config.dbt.files,"data/items.csv","data/events.ndjson","data/rates.TAB",...config.data])
    assert.deepEqual(fs.readFileSync(path.join(a.dir,name)),fs.readFileSync(file(name)));
  assert.deepEqual(fs.readdirSync(a.dir).sort(),
    ["data","datavibes.json","dbt.json","dbt_project.yml","models","prepare.py","raw","tests"]);
  for (const name of ["models/extra.sql","raw/extra.csv","data/python/orders.parquet"])
    assert.equal(fs.existsSync(path.join(a.dir,name)),false);
  assert.throws(a.restoreManifest,/outputs/);
  write("data/items.csv","id\n2");
  write("raw/lines.csv","line\n2");
  assert.equal(prepareJob(dir).fingerprint,plan.fingerprint);
  const b = stage(plan);
  assert.notEqual(a.dir,b.dir);
  assert.equal(fs.readFileSync(path.join(a.dir,"raw/lines.csv"),"utf8"),"line\n1");
  assert.equal(fs.readFileSync(path.join(b.dir,"raw/lines.csv"),"utf8"),"line\n2");
  assert.equal(fs.readFileSync(path.join(b.dir,"data/items.csv"),"utf8"),"id\n2");
  a.dispose();
  a.dispose();
  assert.equal(fs.existsSync(a.dir),false);
  assert.ok(fs.existsSync(b.dir));
  assert.equal(fs.readFileSync(file("data/python/orders.parquet"),"utf8"),"private");
});

test("defer a built project's SQL and checks until all generated inputs are registered",async t=>{
  const {config,doc,file,write,prepare,stage} = await fixture(t);
  const orders = {name:"orders",file:"data/python/orders.parquet"};
  const totals = {name:"totals",file:"data/python/totals.csv"};
  doc.inputs.push(orders);
  write(orders.file,"stale");
  doc.views.push({name:"gold.orders",file:"dbt-import/gold.orders.sql"});
  doc.checks.push({name:"No missing IDs",file:"checks/missing.sql"});
  write(doc.views[0].file,"select * from bronze.orders");
  write(doc.checks[0].file,"select count(*) = count(id) from gold.orders");
  config.python.push({file:"tasks/total.py",table:"bronze.totals",format:"csv",inputs:["bronze.orders"]});
  write("tasks/total.py","# synthetic");
  const plan = prepare();
  assert.deepEqual(plan.python[0].inputs,[]);
  const {dir,restoreManifest} = stage(plan);
  const project = path.join(dir,"datavibes.json");
  const provisional = JSON.parse(fs.readFileSync(project));
  assert.deepEqual(provisional,{version:1,name:doc.name,inputs:[]});
  assert.equal(fs.existsSync(path.join(dir,orders.file)),false);
  fs.mkdirSync(path.join(dir,"data/python"));
  for (const entry of [orders,totals]) {
    fs.writeFileSync(path.join(dir,entry.file),"fresh");
    provisional.inputs.push(entry);
    fs.writeFileSync(project,JSON.stringify(provisional));
  }
  restoreManifest();
  assert.deepEqual(JSON.parse(fs.readFileSync(project)),{...doc,inputs:[orders,totals]});
  assert.deepEqual(JSON.parse(fs.readFileSync(file("datavibes.json"))),doc);
  assert.equal(fs.readFileSync(file(orders.file),"utf8"),"stale");
  assert.equal(fs.existsSync(file(totals.file)),false);
});

test("native mappings distinguish generated inputs from same-named and Bronze views before launch",async t=>{
  const {config,doc,prepare,write} = await fixture(t);
  const job = {...config,version:2};
  const project = {...doc,schemas:["bronze","silver","gold","sales"],
    views:[{name:"sales.orders",file:"orders.sql"},{name:"bronze.copy",file:"copy.sql"}]};
  write("orders.sql","SELECT * FROM bronze.copy");
  write("copy.sql","SELECT * FROM bronze.orders");
  assert.equal(prepare(job,project).python[0].table,"bronze.orders");
  for (const name of ["bronze.orders","sales.orders"])
    assert.throws(()=>prepare(job,{...project,inputs:[{name,file:"data/python/orders.parquet"}]}),/bare Bronze/);
  assert.throws(()=>prepare(job,{...project,views:[{name:"bronze.orders",file:"orders.sql"}]}),
    /Duplicate name: bronze.orders/);
  const python = [{...job.python[0],inputs:["bronze.copy"]}];
  assert.throws(()=>prepare({...job,python},project),/existing Bronze/);
  write("dbt.json",JSON.stringify({sources:{"source.shop.orders":"bronze.copy"}}));
  assert.throws(()=>prepare(job,project),/Map dbt/);
});

test("changing a script, mapping, SQL, manifest or job definition requires a restart",async t=>{
  const {config,doc,write,file,prepare} = await fixture(t);
  doc.views.push({name:"silver.clean",file:"silver/clean.sql"});
  write("silver/clean.sql","select 1");
  const plan = prepare();
  write("silver/clean.sql","select 2");
  assert.notEqual(prepare().fingerprint,plan.fingerprint);
  write("silver/clean.sql","select 1");
  assert.equal(prepare().fingerprint,plan.fingerprint);
  for (const name of ["prepare.py","datavibes.job.json","datavibes.json","silver/clean.sql",...config.dbt.files]) {
    const original = fs.readFileSync(file(name));
    const bytes = Buffer.from(original);
    bytes[0] ^= 1;
    write(name,bytes);
    assert.throws(plan.stage,/restart/);
    write(name,original);
  }
  fs.linkSync(file("prepare.py"),file("linked.py"));
  assert.throws(plan.stage,/restart/);
  assert.throws(()=>prepare(),/regular/);
});

test("reject ambient configuration, path escapes, conflicting bindings and unordered steps",async t=>{
  const {config,doc,prepare,write} = await fixture(t);
  const first = config.python[0];
  write("raw/items.csv","ok");
  for (const extra of [
    {version:3}, {trust:true}, {python:[]}, {data:null}, {data:["raw/items.csv","raw/items.csv"]},
    {data:["../items.csv"]}, {data:["raw/../raw/items.csv"]}, {data:["target/a.csv"]},
    {data:["data/python/orders.parquet"]}, {data:["profiles.yml"]},
    {python:[first,first]}, {python:[{...first,command:"python"}]}, {python:[{...first,inputs:["bronze.orders"]}]},
    {python:[{...first,inputs:["bronze.next"]},{...first,table:"bronze.next"}]},
    {python:[{...first,table:"gold.bad"}]}, {python:[{...first,format:"json"}]}, {python:[{...first,format:"tsv"}]},
    {dbt:{...config.dbt,profile:"local\nname"}}, {dbt:{...config.dbt,args:[]}},
    {dbt:{...config.dbt,files:["dbt_project.yml"]}},
    {dbt:{...config.dbt,files:[...config.dbt.files,"profiles.yml"]}}
  ]) assert.throws(()=>prepare({...config,...extra}));
  assert.throws(()=>prepare(config,{...doc,inputs:[{name:"orders",file:"raw/items.csv"}]}),/conflict/);
  assert.throws(()=>prepare(config,{...doc,unknown:true}),/Unknown manifest/);
  write("macros/extra.sql","select 1");
  const extra = {name:"gold.extra",file:"macros/extra.sql"};
  assert.throws(()=>prepare(config,{...doc,views:[extra]}),/dbt.files/);
  write("prepare.py",Buffer.alloc(1_000_001));
  assert.throws(()=>prepare(),/oversized/);
});

test("v1 requires both stages, v2 accepts one or both but rejects empty or implicit settings",async t=>{
  const {config,prepare}=await fixture(t);
  const {python,dbt,name}=config;
  const both=prepare({...config,version:2});
  assert.deepEqual(both.dbt,dbt);
  assert.equal(both.python.length,1);
  assert.notEqual(both.fingerprint,prepare().fingerprint);
  for (const options of [
    {version:1,python},{version:1,dbt},{version:2},{version:2,python:[]},{version:2,python:[],dbt},
    {version:2,python:null,dbt},{version:2,python,dbt:null},{version:2,python,dbt:false},
    {version:2,dbt,python:[{...python[0],args:["--run"]}]},{version:2,python,trust:true}
  ]) assert.throws(()=>prepare({name,...options}));
});

test("standalone stages pin only their own executable definitions and restore the full project",async t=>{
  const {config,doc,prepare,stage,write}=await fixture(t);
  const {python,dbt,name}=config;
  const py=prepare({name,version:2,python});
  assert.equal(py.dbt,undefined);
  assert.ok(!py.definitions.includes("dbt.json"));
  write("models/order_totals.sql","select 1");
  const a=stage(py);
  assert.ok(!fs.existsSync(path.join(a.dir,"models")));
  assert.throws(a.restoreManifest,/outputs/);
  write("prepare.py","# edited");
  assert.throws(py.stage,/restart/);
  const only={name,version:2,dbt};
  assert.throws(()=>prepare(only),/Bronze inputs/);
  const input="data/python/orders.parquet";
  doc.inputs.push({name:"orders",file:input});
  write(input,"first");
  const build=prepare(only);
  assert.deepEqual(build.python,[]);
  assert.deepEqual(build.inputs,[input]);
  write("prepare.py","# ignored");
  write(input,"second");
  const b=stage(build);
  assert.ok(!fs.existsSync(path.join(b.dir,"prepare.py")));
  assert.equal(fs.readFileSync(path.join(b.dir,input),"utf8"),"second");
  b.restoreManifest();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(b.dir,"datavibes.json"))),doc);
  write("dbt.json","{}");
  assert.throws(build.stage,/restart/);
  for (const map of [{},{sources:{source:"bronze.extra"}},{parquet:{"data/other.parquet":"bronze.orders"}},
      {parquet:{[input]:"bronze.other"}},{parquet:null}]) {
    write("dbt.json",JSON.stringify(map));
    assert.throws(()=>prepare(only),/Map dbt/);
  }
});

test("deny linked inputs, including a folder replacement after launch",async t=>{
  const {config,dir,write,file,prepare} = await fixture(t);
  write("raw/items.csv","id\n1");
  config.data = ["raw/items.csv"];
  const plan = prepare();
  fs.renameSync(file("raw"),file("other"));
  const link = process.platform === "win32" ? "junction" : "dir";
  fs.symlinkSync(file("other"),file("raw"),link);
  assert.throws(plan.stage,/subdirectory/);
  assert.throws(()=>prepare(),/subdirectory/);
  const alias = path.join(path.dirname(dir),"alias");
  fs.symlinkSync(dir,alias,link);
  assert.throws(()=>prepareJob(alias),/regular project/);
});
