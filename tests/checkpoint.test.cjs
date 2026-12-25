const {test} = require("node:test");
const assert = require("node:assert/strict");
const {checkpoint} = require("../src/checkpoint.js");

function channel(t,write) {
  const state={draft:"a",log:[]};
  const sink=checkpoint({
    capture:()=>{
      if (state.draft===null) throw Error("Invalid workspace");
      return state.draft;
    },
    notify:()=>{},
    write:async json=>{state.log.push(json);await write?.(json);},
    delay:500,limit:2000
  });
  t.after(sink.detach);
  return {state,sink};
}

test("burst edits coalesce, continuous edits have a deadline and unchanged snapshots stay quiet",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const {state,sink}=channel(t);
  for (let i=1;i<=5;i++) {
    state.draft="edit "+i;
    sink.schedule();
    assert.equal(state.log.length,0);
    t.mock.timers.tick(400);
  }
  assert.deepEqual(state.log,["edit 5"]);
  await sink.flush();
  await sink.flush();
  assert.deepEqual(state.log,["edit 5"]);
  state.draft="last";
  sink.schedule();
  t.mock.timers.tick(499);
  assert.equal(state.log.length,1);
  t.mock.timers.tick(1);
  assert.deepEqual(state.log,["edit 5","last"]);
});

test("a slow file write preserves the latest edit without delaying recovery", async t=>{
  const hold=Promise.withResolvers();
  const file=channel(t,()=>hold.promise),local=channel(t);
  const writing=file.sink.flush();
  for (const sql of ["b","c"]) {
    file.state.draft=local.state.draft=sql;
    file.sink.flush();
    await local.sink.flush();
  }
  assert.deepEqual(local.state.log,["b","c"]);
  assert.deepEqual(file.state.log,["a"]);
  assert.equal(file.sink.status.busy,true);
  hold.resolve();
  await writing;
  assert.deepEqual(file.state.log,["a","c"]);
  assert.equal(file.sink.status.busy,false);
});

test("detaching discards pending edits and never schedules another write",async t=>{
  const hold=Promise.withResolvers();
  const {state,sink}=channel(t,()=>hold.promise);
  const writing=sink.flush();
  state.draft="new project";
  sink.flush();
  sink.detach();
  hold.resolve();
  await writing;
  await sink.flush();
  assert.deepEqual(state.log,["a"]);
});

test("invalid edits are recoverable and destination errors pause attempts",async t=>{
  const {state,sink}=channel(t,json=>{if(json==="d") throw Error("Lost access");});
  await sink.flush();
  const stamp=sink.status.time;
  state.draft=null;
  await sink.flush();
  assert.equal(sink.status.invalid,true);
  assert.equal(sink.status.time,stamp);
  state.draft="c";
  await sink.flush();
  assert.equal(sink.status.invalid,false);
  state.draft="d";
  await sink.flush();
  assert.equal(sink.status.error,"Lost access");
  state.draft="e";
  await sink.flush();
  assert.deepEqual(state.log,["a","c","d"]);
});
