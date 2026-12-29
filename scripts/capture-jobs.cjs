// Only the explicit jobs group creates and runs this repository's synthetic
// Python/dbt example. Never load a contributor's existing project or profile.
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const os=require("node:os");
const {execFileSync}=require("node:child_process");

async function captureJobs({page,open,shot}) {
  const {DV_GUIDE_PYTHON:python,DV_GUIDE_DBT:dbt}=process.env;
  if (![python,dbt].every(p=>p && path.isAbsolute(p)))
    throw Error("Set DV_GUIDE_PYTHON and DV_GUIDE_DBT to reviewed executable paths. See CONTRIBUTING.md.");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"dv-jobs-guide-"));
  const dir=path.join(root,"order-lab");
  const cli=path.resolve(__dirname,"../cli/datavibes.cjs");
  const run=(command,...args)=>execFileSync(process.execPath,[cli,command,dir,...args],{windowsHide:true});
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  try {
    run("init","--example","jobs");
    run("python","--file","prepare.py","--table","bronze.orders","--format","parquet","--python",python,"--trust");
    execFileSync(dbt,["build","--profiles-dir","."],{cwd:dir,windowsHide:true,
      env:{...process.env,DBT_SEND_ANONYMOUS_USAGE_STATS:"false"}});
    run("dbt","--target","target","--file","dbt.json");
    run("run");
    await open("home");
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[accept=".json"]').setInputFiles(path.join(dir,"order-lab.datavibes.json"));
    await command("Review project");
    await dialog.locator('input[accept=".parquet"]').setInputFiles(path.join(dir,"data/python/orders.parquet"));
    await command("Open without preview");
    await page.click("#jobsNav:enabled");
    const runs=page.locator(".jobRuns");
    const pick=name=>runs.getByRole("button",{name,exact:true}).click();
    await pick("Prepare bronze.orders");
    await shot("jobs-python");
    await pick("Import dbt project");
    await page.locator(".jobInspector pre").filter({hasText:"unit_price"}).waitFor();
    await shot("jobs-dbt");
    await page.getByRole("button",{name:"Open in SQL editor"}).click();
    const sql=await page.inputValue("#sql");
    assert.match(sql,/sum\(quantity \* unit_price\)/i);
    await page.fill("#sql",sql.replace(/sum\(quantity \* unit_price\)/i,"sum(unit_price)"));
    await page.click("#saveView");
    await command("Replace view");
    await dialog.waitFor({state:"hidden"});
    await page.click("#jobsNav");
    await page.click("#runNow");
    await page.locator(".jobInspector .failed").waitFor();
    assert.match(await page.locator(".jobInspector").innerText(),/order_totals_match/);
    const jobsButton=name=>page.locator("#jobs").getByRole("button",{name,exact:true}).click();
    await jobsButton("Graph");
    await shot("jobs-failure");
    await jobsButton("View exceptions");
    await page.locator("#results tbody tr").nth(2).waitFor();
    const values=()=>page.locator("#results tbody tr").evaluateAll(rows=>rows.map(row=>Array.from(row.cells,c=>c.textContent)));
    assert.deepEqual((await values()).map(r=>r[0]).sort(),["001","002","004"]);
    await page.click("#jobsNav");
    await page.locator(".jobGraph").getByRole("button",{name:"gold.order_totals",exact:true}).click();
    await jobsButton("Edit task");
    await dialog.locator("textarea").fill(sql);
    await command("Check dependencies");
    await dialog.locator(".jobSources").filter({hasText:"bronze.orders"}).waitFor();
    await command("Save task");
    await dialog.waitFor({state:"hidden"});
    await jobsButton("Repair run");
    await dialog.locator(".jobSummary").filter({hasText:"3 to rerun · 1 to reuse"}).waitFor();
    await shot("jobs-repair");
    await command("Repair run");
    await jobsButton("Compare runs");
    const compare=dialog.locator(".jobReview tbody tr");
    assert.match(await compare.first().innerText(),/bronze.orders.*Succeeded.*Reused/s);
    assert.match(await compare.last().innerText(),/order_totals_match.*Failed.*Succeeded/s);
    await shot("jobs-compare");
    await command("Done");
    await page.click("#runNow");
    await runs.locator("tbody tr").first().filter({hasText:"Run workspace"}).waitFor();
    assert.equal(await page.locator(".jobNode .succeeded").count(),4);
    await page.locator(".jobGraph").getByRole("button",{name:"gold.order_totals",exact:true}).click();
    await jobsButton("Open in SQL editor");
    await page.click("#run");
    await page.locator("#results tbody tr").nth(3).waitFor();
    const totals=await values();
    assert.equal(totals.length,4);
    assert.equal(totals.reduce((n,r)=>n+Number(r[1]),0),11);
    assert.equal(totals.reduce((n,r)=>n+Number(r[2]),0),78);

    // A second clean order project exercises the exact launcher path.
    const fresh=path.join(root,"orders");
    await require("../cli/init.cjs").init(fresh,"jobs");
    const job=require("../cli/local-job.cjs").localJob({dir:fresh,trust:true,python});
    const {page:local,done}=await require("../cli/launcher.cjs").openWindow(job,{headless:true});
    const errors=[];
    local.on("pageerror",e=>errors.push(e.message));
    local.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("External request");});
    try {
      await local.setViewportSize({width:1360,height:850});
      await local.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
      await local.click("#runNow");
      await shot("jobs-confirm",local,local);
      await local.click("#confirmJob");
      await local.locator("#openResult").waitFor({timeout:90000});
      await local.locator(".jobTasks tr").filter({hasText:"Fresh dbt test"}).getByRole("button").click();
      assert.match(await local.locator(".jobInspector").innerText(),/Fresh dbt test/);
      await shot("jobs-result",local,local);
      await local.click("#openResult");
      await local.click("#confirmResult");
      await local.locator("#results tbody tr").nth(3).waitFor();
      assert.deepEqual(errors,[]);
    } finally {
      await local.close();
      await done;
    }

    // Two standalone reviewed plans, joined only by an explicit file copy.
    const {init}=require("../cli/init.cjs");
    const {localJob}=require("../cli/local-job.cjs");
    const {openWindow}=require("../cli/launcher.cjs");
    const prepare=path.join(root,"prepare-orders"),build=path.join(root,"build-orders");
    await init(prepare,"python-job");
    await init(build,"dbt-job");
    async function launchStep(dir,inspect){
      const task=localJob({dir,trust:true,python});
      const {page:win,done}=await openWindow(task,{headless:true});
      win.on("pageerror",e=>errors.push(e.message));
      win.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("External request");});
      try {
        await win.setViewportSize({width:1360,height:850});
        await win.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
        await inspect(win,task);
        assert.deepEqual(errors,[]);
      } finally {
        await win.close();
        await done;
      }
    }
    async function runStep(win){
      await win.click("#runNow");
      await win.click("#confirmJob");
      await win.locator("#openResult").waitFor({timeout:90000});
    }
    await launchStep(prepare,async(win,task)=>{
      await win.locator(".wfNav").getByRole("button",{name:"Tasks"}).click();
      await win.locator(".jobInspector").getByText("prepare.py").first().waitFor();
      assert.doesNotMatch(await win.locator("#jobs").innerText(),/dbt build/);
      await shot("jobs-python-plan",win,win);
      await runStep(win);
      assert.deepEqual(JSON.parse(task.result().json).jobs.runs[0].tasks.map(t=>t.kind),["python","sql"]);
      fs.copyFileSync(task.result().files()[0],path.join(build,"data/orders.parquet"),fs.constants.COPYFILE_EXCL);
    });
    await launchStep(build,async(win,task)=>{
      await runStep(win);
      const log=JSON.parse(task.result().json).jobs.runs[0].tasks;
      assert.deepEqual(log.map(t=>t.kind),["dbt","nativeTest","sql","dbt","test"]);
      await win.locator(".jobTasks tr").filter({hasText:"SQL replay"}).getByRole("button").click();
      assert.match(await win.locator(".jobInspector").innerText(),/compiled test SQL/);
      await shot("jobs-dbt-replay",win,win);
    });
  } finally {
    fs.rmSync(root,{recursive:true,force:true});
  }
}

module.exports={captureJobs};
