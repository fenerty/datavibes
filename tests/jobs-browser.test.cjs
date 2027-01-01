const {openHome}=require("../scripts/capture-start.cjs");
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {chromium}=require("playwright");
const {run}=require("../cli/datavibes.cjs");
const {parseRecipe}=require("../src/project.js");

test("Jobs reviews CLI history, reruns checks, links to current SQL and restores the active panel offline",
  {timeout:90000},async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"dv-view-runs-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const dir=path.join(temp,"rides");
  await run(["init",dir,"--example","rides"]);
  const {output}=await run(["run",dir]);
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",req=>{ if (/^https?:/.test(req.url())) errors.push("Unexpected network request"); });
  await openHome(page);
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const open=async file=>{
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[accept=".json"]').setInputFiles(file);
    await command("Review project");
    await dialog.locator('input[accept=".csv"]').setInputFiles(path.join(dir,"data/rides.csv"));
    await command("Open without preview");
    await dialog.waitFor({state:"hidden"});
  };
  const save=async (definitions=false)=>{
    await page.click("#saveProject");
    if (definitions) await dialog.getByLabel("Include").selectOption("recipe");
    const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    const buffer=fs.readFileSync(await download.path());
    return {name:"workspace.datavibes.json",mimeType:"application/json",buffer};
  };

  await open(output);
  await page.focus("#jobsNav");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(".jobRuns tbody tr").count(),1);
  await page.click("#runNow");
  await page.locator(".jobRuns tbody tr").nth(1).waitFor();
  assert.match(await page.locator(".jobRuns tbody tr").first().innerText(),/Workspace.*Succeeded/s);
  await page.click("#openHistory");
  const load=text=>dialog.locator("input[type=file]").setInputFiles({
    name:"datavibes.runs.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(text))
  });
  await load({version:1,runs:[],script:"never"});
  await command("Review runs");
  await dialog.locator("#error").waitFor();
  const record={id:crypto.randomUUID(),kind:"sql",name:"Failure <img>",trigger:"CLI",startedAt:Date.now(),
    durationMs:17,status:"failed",tasks:[{name:"Five rides and 91 miles",kind:"check",status:"failed",
      durationMs:3,dependsOn:["gold.ride_log"]}]};
  await load({version:1,runs:[record]});
  await command("Review runs");
  await command("Add runs");
  await page.getByRole("button",{name:"Failure <img>"}).click();
  assert.equal(await page.locator("#jobs img").count(),0);
  assert.match(await page.locator(".jobInspector pre").innerText(),/sum\(miles\) = 91/);
  await page.getByRole("button",{name:"Matrix",exact:true}).click();
  const imported=page.locator(".wfMatrix").getByRole("button",{name:/Five rides and 91 miles.*Failed/});
  await imported.hover();
  assert.match(await imported.getAttribute("aria-label"),/Task start · Not recorded · Duration · 3 ms/);
  assert.match(await page.locator(".wfTiming:popover-open").innerText(),/Not recorded/);
  await page.getByRole("button",{name:"Table",exact:true}).click();
  const full=await save();
  const spec=parseRecipe(full.buffer.toString());
  assert.equal(spec.workspace.panel,"jobs");
  assert.equal(spec.jobs.runs.length,3);
  assert.equal(parseRecipe((await save(true)).buffer.toString()).jobs,undefined);
  await open(full);
  await page.locator("#jobs").waitFor();
  assert.equal(await page.locator(".jobRuns tbody tr").count(),3);
  await page.getByLabel("Run status").selectOption("failed");
  await page.getByRole("button",{name:"Open in SQL editor"}).click();
  assert.match(await page.inputValue("#sql"),/FROM gold.ride_log/);
  assert.equal(await page.locator("#results td").count(),0);
  await page.click("#jobsNav");
  await page.locator(".jobInspector").getByRole("button",{name:"gold.ride_log"}).click();
  assert.equal(await page.locator("#jobs").isVisible(),false);
  await page.click("#project");
  await command("Clear workspace");
  await command("Clear workspace");
  await page.click("#jobsNav");
  assert.match(await page.locator("#jobs").innerText(),/No runs yet/);
  assert.equal(await page.locator("#runNow").isVisible(),false);
  assert.deepEqual(errors,[]);
});
