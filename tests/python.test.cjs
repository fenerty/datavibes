const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {spawnSync} = require("node:child_process");
const {init} = require("../cli/init.cjs");
const {run} = require("../cli/datavibes.cjs");
const {runPython} = require("../cli/python.cjs");
const {execute, interpreter} = require("../cli/python-process.cjs");

function available() {
  try { return interpreter(__dirname, process.env.DV_TEST_PYTHON); }
  catch (error) { if (process.env.DV_TEST_PYTHON) throw error; }
}
const python = available();
const options = {skip:!python && "Python 3 unavailable. Set DV_TEST_PYTHON to the interpreter.", timeout:120000};

async function fixture(t, example) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dv-python-"));
  const dir = path.join(root, "Local task");
  // Windows can briefly retain the working directory of a timed-out child.
  t.after(() => fs.rmSync(root, {recursive:true, force:true, maxRetries:3}));
  await init(dir, example);
  const file = name => path.join(dir, name);
  const write = (name, value) => fs.writeFileSync(file(name), value);
  const read = name => fs.readFileSync(file(name), "utf8");
  const task = {dir, file:"prepare & check.py", table:"bronze.orders", python, trust:true};
  write(task.file, "from pathlib import Path\nPath('ran').touch()\n");
  const records=[];
  const submit = (opts={}) => runPython({...task,...opts}, item=>records.push(item));
  return {dir, file, write, read, task, submit, records};
}

test("trust, task paths and interpreter selection are explicit", async t => {
  const {dir, file, task, submit, write} = await fixture(t);
  for (const opts of [{trust:false},{trust:"true"},{trust:undefined}])
    await assert.rejects(submit(opts), /--trust/);
  await assert.rejects(run(["python",dir,"--file",task.file,"--table",task.table]), /--trust/);
  await assert.rejects(run(["validate",dir,"--trust"]), /Unexpected/);
  await assert.rejects(submit({table:"silver.orders"}), /bronze/);
  await assert.rejects(submit({format:"json"}), /csv or parquet/);
  await assert.rejects(submit({file:"../outside.py"}), /relative/);
  await assert.rejects(submit({file:"datavibes.json"}), /\.py/);
  await assert.rejects(submit({python:"python3"}), /absolute/);
  await assert.rejects(submit({python:file(task.file)}), /outside/);
  write("datavibes.json",JSON.stringify({version:1,name:"Invalid",inputs:[],scripts:[]}));
  await assert.rejects(submit({python:process.execPath}),/Unknown manifest/);
  fs.linkSync(file(task.file),file("alias.py"));
  await assert.rejects(submit({file:"alias.py"}), /regular/);
  assert.equal(fs.existsSync(file("ran")), false);
  assert.equal(fs.existsSync(file("data/python")), false);
  assert.equal(fs.existsSync(file("datavibes.runs.json")), false);
  assert.throws(()=>interpreter(dir, "//server/share/python.exe"), /trusted/);
});

test("Python cannot publish over an original file, an untracked file or a linked folder",options,async t=>{
  const {dir, file, write, submit} = await fixture(t, "rides");
  await assert.rejects(submit({input:"bronze.missing"}), /existing Bronze/);
  await assert.rejects(submit({input:"bronze.orders"}), /distinct/);
  await assert.rejects(submit({input:"bronze.rides,bronze.rides"}), /distinct/);
  await assert.rejects(submit({table:"bronze.rides",replace:true}), /same data/);
  fs.symlinkSync(file("gold"),file("data/python"),process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(submit(), /regular/);
  fs.unlinkSync(file("data/python"));
  fs.mkdirSync(file("data/python"));
  write("data/python/orders.csv","sensitive\n");
  await assert.rejects(submit(), /exists/);
  await assert.rejects(submit({replace:true}), /existing Python/);
  assert.equal(fs.existsSync(path.join(dir,"ran")),false);
});

test("a new task stages CSV, checks downstream views and keeps the old project on a failed refresh", options, async t=>{
  const {task, dir, write, read, file, submit, records} = await fixture(t);
  const script = value => [
    "import sys, os, pathlib",
    "assert sys.flags.isolated and sys.flags.dont_write_bytecode",
    "assert 'DV_TEST_SECRET' not in os.environ",
    "print('PRIVATE_STDOUT')",
    "print('PRIVATE_STDERR', file=sys.stderr)",
    "pathlib.Path(sys.argv[1]).write_text('id,amount\\n001," + value + "\\n',encoding='utf-8')"
  ].join("\n");
  write(task.file,script(15));
  const beforeEnv=process.env.DV_TEST_SECRET;
  process.env.DV_TEST_SECRET="PRIVATE_ENV";
  try {
    assert.deepEqual(await submit(), {table:"bronze.orders",format:"csv",file:"data/python/orders.csv",rows:1});
  } finally {
    if (beforeEnv === undefined) delete process.env.DV_TEST_SECRET;
    else process.env.DV_TEST_SECRET=beforeEnv;
  }
  const doc = JSON.parse(read("datavibes.json"));
  assert.deepEqual(doc.inputs, [{name:"orders",file:"data/python/orders.csv"}]);
  doc.views.push({name:"silver.items",file:"silver/items.sql"});
  doc.checks.push({name:"Positive sales",file:"checks/sales.sql"});
  write("silver/items.sql","SELECT id, CAST(amount AS INTEGER) AS amount FROM bronze.orders");
  write("checks/sales.sql","SELECT min(amount) > 0 FROM silver.items");
  write("datavibes.json",JSON.stringify(doc));
  await assert.rejects(submit(),/--replace/);
  const before = read("data/python/orders.csv");
  write(task.file,script(-1));
  await assert.rejects(submit({replace:true}),/expectation or SQL check/);
  assert.equal(read("data/python/orders.csv"),before);
  write(task.file,script("invalid"));
  await assert.rejects(submit({replace:true}));
  assert.equal(read("data/python/orders.csv"),before);
  assert.equal(read("datavibes.json"),JSON.stringify(doc));
  write(task.file,script(25));
  await submit({replace:true});
  assert.deepEqual(fs.readdirSync(file("data/python")),["orders.csv"]);
  const result = await run(["query",dir,"--sql","SELECT * FROM silver.items"]);
  assert.deepEqual(result.rows,[["001",25]]);
  assert.deepEqual(records.map(r=>r.status),["succeeded","failed","failed","succeeded"]);
  assert.doesNotMatch(JSON.stringify(records),/PRIVATE|orders\.csv|prepare|invalid/);
});

test("only declared Bronze files are passed, in order, and the worker reads typed Parquet",options,async t=>{
  const {task,dir,write,read,submit,records}=await fixture(t,"rides");
  await run(["export",dir,"--table","gold.ride_log","--out","five.parquet"]);
  const doc=JSON.parse(read("datavibes.json"));
  doc.inputs.push({name:"accepted",file:"five.parquet"});
  write("datavibes.json",JSON.stringify(doc));
  write(task.file,[
    "from pathlib import Path",
    "import sys, shutil",
    "assert len(sys.argv) == 4",
    "assert Path(sys.argv[3]).name == 'rides.csv'",
    "shutil.copyfile(sys.argv[2], sys.argv[1])"
  ].join("\n"));
  const result=await submit({input:"bronze.accepted,bronze.rides",format:"parquet"});
  assert.equal(result.rows,5);
  assert.deepEqual(records[0].dependsOn,["bronze.accepted","bronze.rides"]);
  const rows=await run(["query",dir,"--sql","SELECT sum(miles) FROM bronze.orders"]);
  assert.equal(Number(rows.rows[0][0]),91);
});

test("failed, missing, invalid and interrupted outputs stay unpublished", options, async t=>{
  const {task,dir,file,write,submit,records,read}=await fixture(t);
  const original=read("datavibes.json");
  write(task.file,"raise RuntimeError('PRIVATE_ERROR')");
  await assert.rejects(submit(), /Python task failed/);
  write(task.file,"pass");
  await assert.rejects(submit(), /nonempty/);
  write(task.file,"import sys\nopen(sys.argv[1], 'w').write('PRIVATE_ROW')");
  await assert.rejects(submit({format:"parquet"}));
  assert.doesNotMatch(JSON.stringify(records), /PRIVATE/);
  assert.equal(read("datavibes.json"),original);
  assert.deepEqual(fs.readdirSync(file("data/python")),[]);
  write(task.file,"import time\ntime.sleep(10)");
  await assert.rejects(execute({dir,executable:python,script:file(task.file),output:file("none"),inputs:[]},100), /time limit|failed/);
});

test("the CLI records the task and its dependencies without script output, paths or records", options, async t=>{
  const {task,dir,write,read}=await fixture(t,"rides");
  const call=(code,...flags)=>{
    const cmd=path.resolve(__dirname,"../cli/datavibes.cjs");
    const result=spawnSync(process.execPath,[cmd,"python",dir,"--file",task.file,"--table",task.table,
      "--python",python,"--trust","--input","bronze.rides","--json",...flags],{encoding:"utf8",timeout:60000});
    assert.equal(result.status,code,result.error?.message || result.stderr);
    assert.equal(result.stderr,"");
    assert.doesNotMatch(result.stdout,/PRIVATE/);
    return JSON.parse(result.stdout);
  };
  write(task.file,[
    "from pathlib import Path",
    "import sys",
    "print('PRIVATE_STDOUT')",
    "print('PRIVATE_STDERR', file=sys.stderr)",
    "Path(sys.argv[1]).write_text('id,note\\n001,PRIVATE_ROW\\n',encoding='utf-8')"
  ].join("\n"));
  const first=call(0);
  assert.equal(first.rows,1);
  assert.deepEqual(first.run.tasks[0].dependsOn,["bronze.rides"]);
  assert.equal(first.run.tasks[0].output,task.table);
  write(task.file,"raise RuntimeError('PRIVATE_ERROR')");
  const second=call(1,"--replace");
  assert.equal(second.run.status,"failed");
  const log=read("datavibes.runs.json");
  assert.doesNotMatch(log,/PRIVATE|\.py|\.csv|\.exe/);
  assert.equal(JSON.parse(log).runs.length,2);
  assert.match(read(first.file),/PRIVATE_ROW/);
});
