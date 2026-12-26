const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {notebookSession,install}=require("../cli/notebook-window.cjs");
const {isolatedWindow}=require("../cli/isolated-window.cjs");

// No interpreter or user scripts. Record exactly what the gate
// would release to a kernel and advance the approval clock deterministically.
function fixture(){
  const book=randomUUID(),a=randomUUID(),b=randomUUID();
  const cells=[{id:a,source:"miles = 91"},{id:b,source:"print(miles)"}];
  const snapshot={fields:["id"],types:["VARCHAR"],rows:[["003"],[null]]};
  const calls=[],state={time:0,stops:0};
  const kernel={
    async run(source,table){
      calls.push({source,table});
      return {text:"ok"};
    },
    async stop(){state.stops++;}
  };
  const {invoke,reset}=notebookSession(kernel,()=>state.time);
  const prepare=extra=>invoke({op:"prepare",book,cells,snapshot,...extra});
  const confirm=ticket=>invoke({op:"confirm",ticket});
  const run=(ticket,id=a,owner=book)=>invoke({op:"run",ticket,id,book:owner});
  return {book,a,b,cells,snapshot,calls,kernel,state,invoke,reset,prepare,confirm,run};
}

test("a reviewed notebook plan is frozen, ordered and bound to one notebook",async()=>{
  const {book,a,b,cells,snapshot,calls,invoke,prepare,confirm,run,reset}=fixture();
  const ticket=await prepare();
  assert.ok(ticket);
  const expected=structuredClone(snapshot);
  cells[0].source="changed";
  cells[1].id=randomUUID();
  snapshot.rows[0][0]="changed";
  assert.equal(await run(ticket),null);
  assert.equal(await confirm(ticket),true);
  assert.equal(await run(randomUUID()),null);
  assert.equal(await run(ticket,a,randomUUID()),null);
  assert.equal(await run(ticket,b),null);
  assert.deepEqual(calls,[]);
  assert.deepEqual(await invoke({op:"run",ticket,book,id:a,source:"other"}),{text:"ok"});
  assert.equal(await run(ticket),null);
  assert.deepEqual(await run(ticket,b),{text:"ok"});
  assert.equal(await run(ticket,b),null);
  assert.deepEqual(calls,[{source:"miles = 91",table:expected},{source:"print(miles)",table:null}]);
  const other=randomUUID();
  assert.equal(await prepare({book:other}),null);
  await reset();
  assert.ok(await prepare({book:other}));
});

test("malformed reviews, canceled approvals, expiry and replaced plans never run",async()=>{
  const {book,a,cells,calls,state,snapshot,invoke,prepare,confirm,run}=fixture();
  for(const bad of [{book:"-".repeat(36)},{cells:[]},{cells:[cells[0],cells[0]]},
    {cells:[{id:book,source:"test"}]},{cells:Array.from({length:101},()=>({id:randomUUID(),source:"1"}))},
    {snapshot:{...snapshot,rows:[[12]]}},{snapshot:{...snapshot,rows:Array(10001).fill(["x"])}}])
    assert.equal(await prepare(bad),null);
  for(const source of ["","  ","1".repeat(16001),"x\u202eprint(1)","a\0b","\ud800"])
    assert.equal(await prepare({cells:[{id:a,source}]}),null);
  const old=await prepare();
  state.time+=120000;
  assert.equal(await confirm(old),null);
  const expired=await prepare();
  assert.ok(await confirm(expired));
  state.time+=120000;
  assert.equal(await run(expired),null);
  const pending=await prepare();
  await invoke({op:"cancel",ticket:pending});
  assert.equal(await confirm(pending),null);
  const canceled=await prepare();
  assert.ok(await confirm(canceled));
  await invoke({op:"cancel",ticket:canceled});
  assert.equal(await run(canceled),null);
  const replaced=await prepare();
  assert.ok(await confirm(replaced));
  await prepare();
  assert.equal(await run(replaced),null);
  assert.deepEqual(calls,[]);
});

test("an active batch renews its idle deadline only on confirmation and successful cells",async()=>{
  const {prepare,confirm,run,kernel,state,calls,a,b}=fixture();
  const execute=kernel.run;
  kernel.run=async(...args)=>{state.time+=45000;return execute(...args);};
  const cells=Array.from({length:4},()=>({id:randomUUID(),source:"print(1)"}));
  const ticket=await prepare({cells});
  state.time+=119999;
  assert.ok(await confirm(ticket));
  for(const {id} of cells){
    state.time+=119999;
    assert.deepEqual(await run(ticket,id),{text:"ok"});
  }
  assert.equal(await run(ticket,cells.at(-1).id),null);

  const idle=await prepare();
  assert.ok(await confirm(idle));
  assert.ok(await run(idle));
  state.time+=119999;
  assert.equal(await run(idle,a),null); // Replaying a consumed cell cannot extend the grant.
  state.time++;
  assert.equal(await run(idle,b),null);
  assert.equal(calls.length,5);
});

test("reset ignores late successes and failures, and a failed cell ends a batch",async()=>{
  for(const late of ["success","failure"]){
    const {prepare,confirm,run,reset,kernel,state}=fixture();
    const request=Promise.withResolvers();
    kernel.run=()=>request.promise;
    const ticket=await prepare();
    assert.ok(await confirm(ticket));
    const running=run(ticket);
    assert.equal(await prepare(),null);
    assert.equal(await run(ticket),null);
    await Promise.all([reset(),reset()]);
    if(late==="success") request.resolve({text:"old output"});
    else request.reject(Error("old failure"));
    assert.equal(await running,null);
    assert.equal(state.stops,1);
    assert.equal(await run(ticket),null);
    assert.ok(await prepare({book:randomUUID()}));
  }
  const {b,prepare,confirm,run,kernel,state}=fixture();
  kernel.run=async()=>({error:"cell error"});
  const ticket=await prepare();
  assert.ok(await confirm(ticket));
  assert.deepEqual(await run(ticket),{error:"cell error"});
  assert.equal(await run(ticket,b),null);
  kernel.run=async()=>{throw Error("private details");};
  const lost=await prepare();
  assert.ok(await confirm(lost));
  const result=await run(lost);
  assert.ok(result.lost);
  assert.doesNotMatch(result.error,/private details/);
  assert.equal(state.stops,1);
});

test("only a trusted confirmation of the displayed source releases a live review",
  {timeout:60000},async t=>{
  const {book,cells,calls,state,invoke,reset}=fixture();
  const requests=[];
  const {page,done}=await isolatedWindow({binding:"requestNotebook",info:"Fake interpreter",install,
    invoke:request=>{requests.push(request.op);return invoke(request);},
    dispose:reset,ready:"#notebookPanel:visible, #lesson:visible"},{headless:true});
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  t.after(async()=>{
    if(!page.isClosed()) await page.close();
    await done;
    assert.deepEqual(errors,[]);
  });
  page.setDefaultTimeout(10000);
  assert.equal(await page.evaluate(()=>window.requestNotebook("wrong",{op:"reset"})),null);
  const button=page.locator("#confirmPython");
  async function review(){
    // Exercise the real isolated browser binding independently of editor UI.
    await page.evaluate(plan=>{
      document.getElementById("fixture")?.remove();
      const dialog=document.createElement("dialog"),btn=document.createElement("button");
      dialog.id="fixture";
      btn.id="confirmPython";
      btn.disabled=true;
      btn.textContent="Confirm";
      const sources=plan.cells.map(cell=>{
        const pre=document.createElement("pre");
        pre.textContent=cell.source;
        return pre;
      });
      dialog.append(...sources,btn);
      document.body.append(dialog);
      dialog.showModal();
      const controller=new AbortController();
      window.abortReview=()=>controller.abort();
      window.outcome=window.localNotebook.review(plan,btn,sources,controller.signal)
        .then(grant=>grant?grant.run(plan.cells[0].id):null,error=>error.message);
    },{book,cells});
    await page.locator("#confirmPython:enabled").waitFor();
  }
  const outcome=()=>page.evaluate(()=>window.outcome);
  await review();
  await button.evaluate(el=>el.click());
  await page.evaluate(()=>window.abortReview());
  assert.equal(await outcome(),null);
  assert.ok(!requests.includes("confirm"));
  await review();
  await page.locator("#fixture pre").first().evaluate(el=>{el.textContent="different";});
  await button.click();
  assert.match(await outcome(),/source changed/i);
  await review();
  await page.locator("#fixture pre").last().evaluate(el=>el.remove());
  await button.click();
  assert.match(await outcome(),/source changed/i);
  assert.ok(!requests.includes("confirm"));
  await review();
  state.time+=120000;
  await button.click();
  assert.match(await outcome(),/expired/i);
  assert.deepEqual(calls,[]);
  await review();
  await button.press("Enter");
  assert.deepEqual(await outcome(),{text:"ok"});
  assert.deepEqual(calls.map(c=>c.source),["miles = 91"]);
  const stops=state.stops;
  await page.close();
  await done;
  assert.ok(state.stops>stops);
});
