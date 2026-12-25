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
    await open();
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
    await shot("jobs-failure");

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
      await shot("jobs-result",local,local);
      await local.click("#openResult");
      await local.click("#confirmResult");
      await local.locator("#results tbody tr").nth(3).waitFor();
      assert.deepEqual(errors,[]);
    } finally {
      await local.close();
      await done;
    }
  } finally {
    fs.rmSync(root,{recursive:true,force:true});
  }
}

module.exports={captureJobs};
