const test=require("node:test");
const assert=require("node:assert/strict");
const {setTimeout:wait}=require("node:timers/promises");
const {createKernel}=require("../cli/notebook-kernel.cjs");

// Only run these fixed, synthetic cells with an explicitly chosen interpreter.
const python=process.env.DV_TEST_PYTHON;
const trusted={skip:!python && "Set DV_TEST_PYTHON to a trusted CPython interpreter.",timeout:60000};
function setup(t,limit){
  const kernel=createKernel(python,limit);
  t.after(()=>kernel.stop());
  return kernel;
}

test("the notebook kernel requires an explicit interpreter",()=>{
  for(const file of [undefined,"python","./python","https://example.invalid/python"])
    assert.throws(()=>createKernel(file),/absolute/);
});

test("state and failures stay in one interpreter until stop, and output is bounded text",trusted,async t=>{
  const one=setup(t),two=setup(t);
  assert.equal(one.active,false);
  await assert.rejects(one.run("x".repeat(16001)),/source/);
  assert.equal(one.active,false);
  const first=await one.run([
    "import os, sys",
    "assert sys.flags.isolated and sys.dont_write_bytecode",
    "assert 'DV_TEST_PYTHON' not in os.environ",
    "print('rides')",
    "print('on stderr',file=sys.stderr)",
    "os.write(1,b'not part of the protocol\\n')",
    "total = 91",
    "total"
  ].join("\n"));
  assert.deepEqual(first,{text:"rides\non stderr\n91\n"});
  assert.equal(one.active,true);
  assert.equal((await one.run("total + 1")).text,"92\n");
  const other=await two.run("total");
  assert.match(other.error,/NameError/);
  assert.equal(other.line,1);
  assert.match((await one.run("input()")).error,/EOFError/);
  const failure=await one.run("print('before')\n1 / 0");
  assert.equal(failure.line,2);
  assert.equal(failure.text,"before\n");
  assert.match(failure.error,/ZeroDivisionError/);
  assert.equal((await one.run("total += 10\nif")).line,2);
  assert.equal((await one.run("total")).text,"91\n");
  const long=await one.run("print('🚲'*200000)\nraise ValueError('x'*300000)");
  assert.ok(Buffer.byteLength(long.text)<=65536);
  assert.match(long.text,/truncated/);
  assert.ok(Buffer.byteLength(long.error)<=2048);
  assert.deepEqual(await one.run("print('<script>never()</script>')"),{text:"<script>never()</script>\n"});
  await one.stop();
  assert.equal(one.active,false);
  assert.match((await one.run("total")).error,/NameError/);
});

test("an explicit SQL snapshot crosses the preview boundary and publishes lossless scalars",trusted,async t=>{
  const kernel=setup(t);
  const snapshot={
    fields:["zone","trips","fare","wet","day","stamp","note","ratio"],
    types:["VARCHAR","BIGINT","DECIMAL(8,2)","BOOLEAN","DATE","TIMESTAMP","VARCHAR","DOUBLE"],
    rows:Array.from({length:3772},(_,i)=>[i===3771?"003":"001","9007199254740993","100.25",
      "true","2025-01-06","2025-01-06 12:34:56.123456",null,"0.5"])
  };
  assert.deepEqual(await kernel.run("save = publish\nn = len(sql_rows)\nn",snapshot),{text:"3772\n"});
  const out=await kernel.run([
    "from datetime import date,datetime",
    "from decimal import Decimal",
    "r = sql_rows[-1]",
    "assert r['wet'] is True and r['note'] is None",
    "assert type(r['day']) is date and type(r['stamp']) is datetime",
    "assert type(r['trips']) is int and type(r['fare']) is Decimal and type(r['ratio']) is float",
    "save(sql_rows)",
    "n"
  ].join("\n"));
  assert.equal(out.text,"3772\n");
  assert.deepEqual(out.table,{fields:snapshot.fields,
    types:["VARCHAR","BIGINT","DECIMAL(5,2)","BOOLEAN","DATE","TIMESTAMP","VARCHAR","DOUBLE"],
    rows:snapshot.rows});
  assert.deepEqual(await kernel.run("len(sql_rows)",{...snapshot,rows:[]}),{text:"0\n"});
  const mult=await kernel.run("publish([{'a':Decimal('0.001'),'b':-2**100},{'b':None,'a':301}])");
  assert.deepEqual(mult.table.types,["DECIMAL(6,3)","HUGEINT"]);
  assert.deepEqual(mult.table.rows,[["0.001",String(-(2n**100n))],["301",null]]);
  const failed=await kernel.run("publish([{'a':1}])\nraise ValueError('stop')");
  assert.equal(failed.table,undefined);
  assert.match(failed.error,/stop/);
  assert.deepEqual(await kernel.run("n"),{text:"3772\n"});
});

test("invalid or oversized tables never reach the next language",trusted,async t=>{
  const kernel=setup(t);
  const value=(x,type="VARCHAR")=>({fields:["n"],types:[type],rows:[[x]]});
  for(const snapshot of [value("NaN","DOUBLE"),value("1","BLOB"),value("é".repeat(2100000)),
    {...value("a"),rows:Array(10001).fill(["a"])}])
    await assert.rejects(kernel.run("print('must stay idle')",snapshot));
  assert.equal(kernel.active,false);
  for(const rows of [
    "[]","[{'a':1},{'b':2}]","[{'A':1,'a':2}]","[{'a':float('inf')}]","[{'a':None}, {'a':object()}]",
    "[{'x':2**129}]","[{'n':2**53+1},{'n':0.5}]","[{'t':'x'*4194305}]","[{'n':1}]*10001",
    "[{str(i):i for i in range(33)}]","[{'n':__import__('decimal').Decimal('1e99999999')}]"
  ]){
    const result=await kernel.run("publish("+rows+")");
    assert.ok(result.error,rows);
    assert.equal(result.table,undefined);
    assert.equal(result.line,1);
  }
  assert.deepEqual(await kernel.run("42"),{text:"42\n"});
});

test("stop, timeout and interpreter exit invalidate the session and reject overlapping cells",trusted,async t=>{
  const kernel=setup(t);
  const pid=Number((await kernel.run("import os, time\nos.getpid()")).text);
  assert.ok(Number.isSafeInteger(pid) && pid>0);
  const cancelled=assert.rejects(kernel.run("time.sleep(30)"),/stopped/);
  await assert.rejects(kernel.run("2"),/active/);
  await wait(100);
  await Promise.all([kernel.stop(),kernel.stop(),cancelled]);
  // Signal zero tests liveness only, including a Windows venv redirector's child.
  assert.throws(()=>process.kill(pid,0),{code:"ESRCH"});
  await assert.rejects(kernel.run("import os\nos._exit(23)"),/stopped/);
  await assert.rejects(kernel.run("123"),/stopped/);
  await kernel.stop();
  const timed=setup(t,1000);
  await assert.rejects(timed.run("import time\ntime.sleep(30)"),/time limit/);
  await timed.stop();
  assert.equal(timed.active,false);
});
