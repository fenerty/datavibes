const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
const {examples,parseRecipe}=require("../src/project.js");

const bad="SELECT weekday::INTEGER AS distance FROM bronze.rides_a";
const fixed="SELECT miles::INTEGER AS distance FROM bronze.rides_a";
const check="Positive total <img>";
function project() {
  return {
    version:8,sample:true,name:"Two ride files",
    inputs:examples().sources.map(({name,format})=>({name,format,
      columns:["ride_id","weekday","miles"].map(c=>[c,"VARCHAR"])})),
    views:[
      {layer:"silver",name:"rides",sql:bad},
      {layer:"gold",name:"mileage",sql:"SELECT sum(distance) AS total FROM silver.rides"},
      {layer:"gold",name:"other_rides",sql:"SELECT count(*) AS rides FROM bronze.rides_b"}
    ],
    jobs:{checks:[{name:check,sql:"SELECT total>0 FROM gold.mileage"}],runs:[]},
    workspace:{selected:"silver.rides",panel:"jobs",active:0,others:[],pipeline:null,chart:null,
      drafts:[{title:"Test",sql:"SELECT 1",original:"SELECT 1"}]}
  };
}

test("Jobs repairs failed and blocked tasks, retaining the original and requiring a fresh baseline after reload",
  {timeout:120000},async t=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",req=>{if (/^https?:/.test(req.url())) errors.push("Unexpected network request");});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  const jobs=page.locator("#jobs"),dialog=page.locator("#dialog");
  const button=(scope,name)=>scope.getByRole("button",{name,exact:true});
  const command=name=>button(dialog,name).click();
  const runs=jobs.locator(".jobRuns tbody tr"),tasks=jobs.locator(".jobTasks");
  const inspector=jobs.locator(".jobInspector"),graph=jobs.locator(".jobGraph");
  async function open(spec) {
    await page.locator("#lesson").waitFor();
    await page.click("#project");
    await command("Open project");
    await dialog.locator("input[type=file]").setInputFiles({
      name:"test.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(spec))});
    await command("Review project");
    await command("Open without preview");
    await dialog.waitFor({state:"hidden"});
    await jobs.waitFor();
  }
  async function save() {
    await page.click("#saveProject");
    const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return parseRecipe(fs.readFileSync(await download.path(),"utf8"));
  }
  async function saveTask(sql) {
    await dialog.locator("textarea").fill(sql);
    await command("Save task");
  }
  function task(name) {
    return tasks.locator("tbody tr").filter({has:button(page,name)});
  }
  const run=page.locator("#runNow");
  const repair=button(jobs,"Repair run");
  await open(project());
  await button(tasks,"gold.other_rides").press("Enter");
  await button(jobs,"Graph").click();
  assert.equal(await button(graph,"gold.other_rides").getAttribute("aria-current"),"true");
  await button(jobs,"List").click();
  assert.equal(await button(tasks,"gold.other_rides").getAttribute("aria-current"),"true");
  await run.click();
  await runs.first().waitFor();
  assert.match(await runs.first().innerText(),/Failed/);
  const scope=jobs.locator(".jobScope"),lastFull=jobs.locator(".jobLastFull");
  assert.match(await scope.innerText(),/3 succeeded · 1 failed · 2 skipped/);
  assert.match(await lastFull.innerText(),/None/);
  assert.match(await task("silver.rides").innerText(),/Failed/);
  assert.match(await task("gold.mileage").innerText(),/Skipped/);
  assert.match(await task(check).innerText(),/Skipped/);
  assert.match(await task("gold.other_rides").innerText(),/Succeeded/);
  const failed=await save();

  await button(jobs,"Graph").click();
  assert.equal(await graph.locator("button").count(),6);
  const accent=card=>card.locator(".jobState").evaluate(el=>getComputedStyle(el,"::before").backgroundColor);
  assert.notEqual(await accent(button(graph,"silver.rides")),await accent(button(graph,"gold.other_rides")));
  assert.equal(await button(graph,"gold.mileage").locator(".jobState").evaluate(el=>
    getComputedStyle(el,"::before").content),"none");
  assert.equal(await graph.locator(".jobStage>svg path").count(),4);
  assert.equal(await graph.locator("img").count(),0);
  assert.equal(await button(graph,"silver.rides").getAttribute("aria-current"),"true");
  await button(graph,"gold.mileage").press("Enter");
  assert.match(await inspector.innerText(),/gold\.mileage.*Skipped.*silver\.rides/s);
  const desktop=page.viewportSize();
  await page.setViewportSize({width:320,height:720});
  await page.waitForFunction(()=>{
    const frame=document.querySelector(".jobCanvas").getBoundingClientRect();
    const card=document.querySelector(".jobGraph [aria-current]").getBoundingClientRect();
    return frame.left<=card.left && card.right<=frame.right && frame.right<=innerWidth;
  });
  const canvas=graph.locator(".jobCanvas");
  await canvas.scrollIntoViewIfNeeded();
  const {x,y}=await canvas.boundingBox();
  const scroll=()=>canvas.evaluate(el=>el.scrollLeft);
  const before=await scroll();
  await page.mouse.move(x+30,y+10);
  await page.mouse.down();
  await page.mouse.move(x+120,y+10);
  await page.mouse.up();
  assert.ok(await scroll()<before);
  assert.equal(await button(graph,"gold.mileage").getAttribute("aria-current"),"true");
  await page.setViewportSize(desktop);
  await button(jobs,"List").click();
  assert.equal(await button(tasks,"gold.mileage").getAttribute("aria-current"),"true");
  await button(tasks,"silver.rides").press("Enter");
  await button(inspector,"Edit task").click();
  assert.equal(await dialog.locator("textarea").inputValue(),bad);
  for (const sql of ["SELECT distance FROM silver.rides","SELECT total AS distance FROM gold.mileage"]) {
    await saveTask(sql);
    await dialog.locator("#error").waitFor();
    assert.match(await dialog.locator("#error").innerText(),/cycl|circular|itself|depend/i);
  }
  await saveTask(fixed);
  await dialog.waitFor({state:"hidden"});
  assert.equal(await runs.count(),1);
  await repair.click();
  await command("Repair run");
  await runs.nth(1).waitFor();
  assert.match(await jobs.innerText(),/Partial/);
  assert.equal(await runs.first().locator(".jobState.partial").innerText(),"Partial");
  assert.match(await scope.innerText(),/3 succeeded · 3 reused.*Choose Run now to verify all SQL/s);
  assert.match(await lastFull.innerText(),/None/);
  assert.match(await task("silver.rides").innerText(),/Succeeded/);
  assert.match(await task("gold.mileage").innerText(),/Succeeded/);
  assert.match(await task(check).innerText(),/Succeeded/);
  assert.match(await task("gold.other_rides").innerText(),/Reused/);
  await button(jobs,"Graph").click();
  assert.match(await button(graph,"gold.other_rides").innerText(),/Reused/);
  await button(jobs,"List").click();
  await button(jobs,"Compare runs").click();
  assert.match(await dialog.innerText(),/silver\.rides/);
  assert.match(await dialog.innerText(),/Reused/);
  assert.match(await dialog.innerText(),/Choose Run now to verify all SQL/);
  await page.keyboard.press("Escape");
  await run.click();
  await runs.nth(2).waitFor();
  assert.doesNotMatch(await lastFull.innerText(),/None/);
  assert.equal(await scope.innerText(),"6 succeeded");
  await jobs.getByLabel("Run status").selectOption("partial");
  assert.equal(await runs.count(),1);
  assert.match(await runs.first().innerText(),/Partial/);
  await jobs.getByLabel("Run status").selectOption("succeeded");
  assert.equal(await runs.count(),1);
  assert.match(await runs.first().innerText(),/Succeeded/);
  await jobs.getByLabel("Run status").selectOption("");
  const good=await save();
  const [full,partial,original]=good.jobs.runs;
  assert.deepEqual(original,failed.jobs.runs[0]);
  assert.equal(partial.tasks.filter(t=>t.status==="skipped").length,3);
  assert.ok(full.tasks.every(t=>t.status==="succeeded"));
  assert.equal(good.views.find(view=>view.name==="rides").sql,fixed);
  await page.reload();
  await open(good);
  assert.match(await lastFull.innerText(),/None/);

  // The exact same failed record and files do not restore the session plan.
  await page.reload();
  await open(failed);
  assert.equal(await runs.count(),1);
  await repair.click();
  await button(dialog,"Run full SQL").waitFor();
  assert.equal(await button(dialog,"Repair run").count(),0);
  await command("Run full SQL");
  await runs.nth(1).waitFor();
  await button(inspector,"Edit task").click();
  await saveTask(fixed.replace("rides_a","rides_b"));
  await dialog.waitFor({state:"hidden"});
  await repair.click();
  await button(dialog,"Run full SQL").waitFor();
  assert.match(await dialog.innerText(),/dependenc/i);
  assert.equal(await button(dialog,"Repair run").count(),0);
  await command("Run full SQL");
  await runs.nth(2).waitFor();
  assert.equal(await tasks.locator(".jobState.succeeded").count(),6);

  // Stop in the same turn, before the first worker response can arrive.
  const label=await run.evaluate(button=>{
    button.click();
    const label=button.textContent;
    button.click();
    return label;
  });
  assert.match(label,/Stop/);
  await runs.nth(3).waitFor();
  assert.match(await runs.first().innerText(),/Failed/);
  assert.match(await inspector.innerText(),/stopped/i);
  await run.click();
  await runs.nth(4).waitFor();
  assert.match(await runs.first().innerText(),/Succeeded/);

  // The check editor saves a current assertion. Only a job evaluates it.
  await button(tasks,check).click();
  await button(inspector,"Edit task").click();
  await saveTask("SELECT total < 0 FROM gold.mileage");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await runs.count(),5);
  await run.click();
  await runs.nth(5).waitFor();
  assert.match(await task(check).innerText(),/Failed/);
  await button(inspector,"Edit task").click();
  await saveTask("SELECT total = 36 FROM gold.mileage");
  await dialog.waitFor({state:"hidden"});
  await repair.click();
  assert.match(await dialog.locator(".jobSummary").innerText(),/1 to rerun.*5 to reuse/);
  await command("Repair run");
  await runs.nth(6).waitFor();
  assert.match(await task(check).innerText(),/Succeeded/);
  assert.equal((await save()).jobs.checks[0].sql,"SELECT total = 36 FROM gold.mileage");
  assert.deepEqual(errors,[]);
});
