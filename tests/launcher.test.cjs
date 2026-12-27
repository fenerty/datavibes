const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {run}=require("../cli/datavibes.cjs");
const {openWindow}=require("../cli/launcher.cjs");
const {localJob}=require("../cli/local-job.cjs");
const {startRun}=require("../src/job-model.js");

async function fixture(t,example="jobs") {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"dv-launch-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:3}));
  const dir=path.join(temp,"Order lab");
  await run(["init",dir,"--example",example]);
  const file=name=>path.join(dir,name);
  const opts={dir,trust:true,python:process.env.DV_TEST_PYTHON||process.execPath};
  return {dir,file,opts};
}

async function windowFor(t,job) {
  const {page,done}=await openWindow(job,{headless:true});
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",req=>{if (/^https?:/.test(req.url())) errors.push(req.url());});
  t.after(async()=>{
    if (!page.isClosed()) await page.close();
    await done;
    assert.deepEqual(errors,[]);
  });
  page.setDefaultTimeout(12000);
  return page;
}

test("launch requires trust and refuses changed definitions before starting a window or interpreter",async t=>{
  const {dir,file,opts}=await fixture(t);
  await assert.rejects(run(["launch",dir]),/--trust/);
  assert.throws(()=>localJob({...opts,trust:false}),/--trust/);
  const job=localJob(opts);
  assert.equal(job.info.dbt,true);
  assert.equal(job.info.fingerprint,job.fingerprint);
  fs.appendFileSync(file("prepare.py"),"\n# different\n");
  await assert.rejects(run(["launch",dir,"--trust","--python",opts.python,"--pin",job.fingerprint]),/changed/);
  const result=await job.run(new AbortController().signal,()=>{});
  assert.equal(result.run.status,"failed");
  assert.equal(result.run.tasks[0].name,"Prepare inputs");
  assert.equal(job.result(),undefined);
  assert.ok(!fs.existsSync(file("runs")));
  assert.ok(!fs.existsSync(file(".datavibes-job.lock")));
});

test("only a real confirmation can run the selected job and closing the window cancels it", {timeout:60000},async t=>{
  const {opts}=await fixture(t);
  const job=localJob(opts);
  let launches=0,stops=0;
  job.run=async (signal,progress)=>{
    launches++;
    const attempt=startRun("dbt",job.info.name,"Workspace");
    progress("dbt build");
    await new Promise(resolve=>signal.addEventListener("abort",resolve,{once:true}));
    stops++;
    return {run:attempt.finish("Stopped by user."),historySaved:true};
  };
  const page=await windowFor(t,job);
  assert.equal(launches,0);
  assert.equal(await page.evaluate(()=>window.requestJob("wrong","run")),null);
  assert.equal(await page.evaluate(()=>window.requestJob("wrong","run","--file")),null);
  await page.click("#runNow");
  assert.match(await page.locator("#dialog").innerText(),/file and network access/);
  await page.locator("#dialog summary").click();
  assert.match(await page.locator("#dialog").innerText(),/models\/order_totals.sql/);
  await page.keyboard.press("Escape");
  await page.click("#runNow");
  await page.evaluate(()=>document.getElementById("confirmJob").click());
  await page.locator("#error").waitFor();
  assert.equal(launches,0);
  await page.keyboard.press("Escape");
  await page.click("#runNow");
  await page.focus("#confirmJob");
  await page.keyboard.press("Enter");
  await page.getByText("dbt build…",{exact:true}).waitFor();
  assert.equal(launches,1);
  assert.equal(await page.locator("#project").isDisabled(),true);
  await page.click("#runNow");
  await page.locator(".jobInspector .failed").waitFor();
  assert.equal(stops,1);
  await page.click("#runNow");
  await page.click("#confirmJob");
  await page.getByText("dbt build…",{exact:true}).waitFor();
  await page.close();
  assert.equal(launches,2);
  assert.equal(stops,2);
});

for (const mode of ["Python","dbt"]) {
  test("the "+mode+" plan and confirmation show only the reviewed stages", {timeout:45000},async t=>{
    const {file,opts}=await fixture(t,mode.toLowerCase()+"-job");
    if (mode==="dbt") fs.writeFileSync(file("data/orders.parquet"),"preview only");
    const job=localJob(opts);
    job.run=()=>assert.fail("preview cannot execute the job");
    const page=await windowFor(t,job);
    const nav=page.locator(".wfNav");
    assert.match(await nav.innerText(),new RegExp("Local plan · "+mode));
    await nav.getByRole("button",{name:"Tasks",exact:true}).click();
    const plan=await page.locator(".jobDetails").innerText();
    assert.match(plan,/Validate workspace/);
    const expected=mode==="dbt"?/dbt build/:/prepare\.py/;
    const omitted=mode==="dbt"?/prepare\.py|Python/:/dbt build|dbt\.json/;
    assert.match(plan,expected);
    assert.doesNotMatch(plan,omitted);
    assert.ok(plan.includes(job.fingerprint.slice(0,12)));
    await page.click("#runNow");
    await page.locator("#dialog summary").click();
    const dialog=await page.locator("#dialog").innerText();
    assert.match(dialog,expected);
    assert.doesNotMatch(dialog,omitted);
    assert.ok(dialog.includes(job.fingerprint.slice(0,12)));
    assert.match(dialog,/file and network access/);
    await page.keyboard.press("Escape");
    assert.equal(job.result(),undefined);
    assert.ok(!fs.existsSync(file("datavibes.runs.json")));
  });
}

test("a real Jobs click builds the order workspace, opens all files and preserves success across a failed retry",
  {timeout:160000,skip:!process.env.DV_TEST_PYTHON},async t=>{
    const {file,opts}=await fixture(t);
    const job=localJob(opts);
    const page=await windowFor(t,job);
    const execute=async()=>{
      await page.click("#runNow");
      await page.click("#confirmJob");
    };
    await execute();
    await page.locator("#openResult").waitFor({timeout:90000});
    const id=job.result().id;
    const json=path.join(file("runs"),id,"workspace.datavibes.json");
    const first=fs.readFileSync(json,"utf8");
    const record=JSON.parse(first).jobs.runs[0];
    assert.equal(record.status,"succeeded");
    assert.deepEqual(record.tasks.map(t=>t.kind),["python","dbt","nativeTest","sql","dbt","test"]);
    assert.ok(record.tasks.slice(0,3).every(item=>item.revision===job.fingerprint));
    assert.equal(record.tasks[2].name,"order_totals_match");
    assert.equal(record.tasks[2].output,undefined);
    assert.equal(record.tasks.at(-1).name,"order_totals_match");
    assert.equal(record.tasks.at(-1).output,"gold.order_totals_match_exceptions");
    assert.equal(fs.existsSync(file("data/python/orders.parquet")),false);
    assert.equal(fs.existsSync(file("target")),false);
    assert.equal(fs.existsSync(file("dbt-import")),false);
    assert.doesNotMatch(first,/prepare\.py|dbt_project.yml|--trust|profiles.yml/);
    await page.click("#openResult");
    await page.click("#confirmResult");
    await page.locator("#results tbody tr").nth(3).waitFor();
    assert.match(await page.inputValue("#sql"),/order_totals"/);
    assert.equal(await page.locator("#results tbody tr").count(),4);
    await page.click("#jobsNav");
    const tests=page.locator(".jobTasks").getByRole("button",{name:"order_totals_match",exact:true});
    assert.equal(await tests.count(),2);
    const inspector=page.locator(".jobInspector");
    await tests.first().click();
    assert.match(await inspector.innerText(),/Fresh dbt test/);
    assert.ok((await inspector.innerText()).includes(job.fingerprint.slice(0,12)));
    assert.equal(await inspector.getByRole("button",{name:"View exceptions"}).count(),0);
    await tests.last().click();
    assert.match(await inspector.innerText(),/compiled test SQL/);
    assert.equal(await inspector.getByRole("button",{name:"View exceptions"}).count(),1);
    await page.getByRole("button",{name:"Check workspace"}).click();
    await page.locator(".jobRuns tbody tr").nth(1).waitFor();
    assert.match(await page.locator(".jobRuns tbody tr").first().innerText(),/Succeeded/);
    // A workspace repair in the privileged window must remain SQL-only.
    const selectModel=()=>page.locator(".jobTasks").getByRole("button",{name:"gold.order_totals",exact:true}).click();
    const edit=async transform=>{
      await selectModel();
      await page.locator(".jobInspector").getByRole("button",{name:"Edit task"}).click();
      const sql=page.locator("#dialog textarea");
      await sql.fill(transform(await sql.inputValue()));
      await page.locator("#dialog").getByRole("button",{name:"Save task"}).click();
      await page.locator("#dialog").waitFor({state:"hidden"});
    };
    let saved;
    await edit(sql=>{saved=sql;return sql.replace(/sum\(quantity \* unit_price\)/i,"sum(unit_price)");});
    await page.getByRole("button",{name:"Check workspace"}).click();
    await page.locator(".jobInspector .failed").waitFor();
    await edit(()=>saved);
    await page.locator("#jobs").getByRole("button",{name:"Repair run"}).click();
    await page.locator("#dialog").getByRole("button",{name:"Repair run"}).click();
    await page.locator(".jobRuns tbody tr").nth(3).waitFor();
    assert.equal(await page.locator(".jobRuns tbody tr").first().locator(".jobState.partial").innerText(),"Partial");
    assert.match(await page.locator(".jobScope").innerText(),/3 succeeded · 1 reused.*Choose Check workspace/s);
    assert.match(await page.locator("#jobs .jobHint[role=status]").innerText(),/Partial repair/);
    assert.equal(job.result().id,id);
    assert.equal(fs.readFileSync(json,"utf8"),first);
    assert.deepEqual(fs.readdirSync(file("runs")),[id]);
    fs.appendFileSync(file("models/order_totals.sql"),"\n-- requires a new review\n");
    await execute();
    await page.locator(".jobInspector .failed").waitFor();
    assert.equal(job.result().id,id);
    assert.equal(fs.readFileSync(json,"utf8"),first);
    assert.deepEqual(fs.readdirSync(file("runs")),[id]);
    assert.equal(await page.locator("#openResult").isVisible(),true);
    assert.equal(fs.existsSync(file(".datavibes-job.lock")),false);
  });
