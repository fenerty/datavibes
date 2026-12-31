const test=require("node:test");
const {openHome,openCycling}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {launch}=require("../cli/runner.cjs");

test("two local jobs preserve task identity, reject stale pins and never reopen with repair authority",{
  timeout:150000
},async t=>{
  const browser=await launch();
  const errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const page=await browser.newPage({offline:true,serviceWorkers:"block",viewport:{width:1360,height:880}});
  page.setDefaultTimeout(12000);
  page.on("pageerror",err=>errors.push(err.message));
  page.on("request",req=>{if(/^https?:/.test(req.url())) errors.push("Unexpected network request");});
  await openCycling(page);

  const jobs=page.locator("#jobs"),dialog=page.locator("#dialog");
  const button=(root,name)=>root.getByRole("button",{name,exact:true});
  const cmd=name=>button(dialog,name).click();
  const field=(root,name)=>root.getByLabel(name,{exact:true});
  const action=name=>button(jobs,name).click();
  const jobChoice=field(jobs,"Job");
  const form=page.locator(".wfForm:visible");
  const matrix=jobs.getByRole("table",{name:"Task runs"});
  const started=async n=>{
    await matrix.locator("thead button").nth(n-1).waitFor();
    await page.locator("#runNow:not(.jobStop)").waitFor();
    assert.equal(await matrix.locator("thead button").count(),n);
  };
  const task=async({job,name,kind,source,after,condition,retry})=>{
    await action(job?"+ Create job":"+ Add task");
    if(job) await field(form,"Job name").fill(job);
    else await form.getByRole("heading",{name:"New task"}).waitFor();
    await form.getByRole("combobox",{name:"Type"}).selectOption(kind);
    await form.getByRole("combobox",{name:"Source"}).selectOption({label:source});
    await field(form,"Task name").fill(name);
    if(after) await form.getByRole("checkbox",{name:after,exact:true}).check();
    if(condition) await form.getByRole("combobox",{name:"Run if"}).selectOption(condition);
    if(retry) await form.getByRole("combobox",{name:"Retry policy"}).selectOption(String(retry));
    await button(form,job?"Create job":"Add task").click();
    await button(form,"Save task").waitFor();
    assert.equal(await field(form,"Task name").inputValue(),name);
  };
  const download=async()=>{
    await page.click("#saveProject");
    const [file]=await Promise.all([page.waitForEvent("download"),cmd("Download project")]);
    return fs.readFileSync(await file.path());
  };

  // Save a deliberately broken projection and leave a good working draft.
  const valid="SELECT ride_id FROM silver.rides WHERE dv_value >= :cutoff";
  const invalid=valid.replace("ride_id","missing_field");
  await page.click("#newMenu:enabled");
  await page.click("#newQuery");
  await page.fill("#sql",invalid);
  await field(page,"Type for cutoff").selectOption("number");
  await page.click("#saveQuery");
  await field(dialog,"Name").fill("Long rides");
  await cmd("Save");
  await page.fill("#sql",valid);
  await page.click("#newMenu");
  await page.click("#newNotebook");
  await page.fill("#notebookName","Investigate");
  await page.press("#notebookName","Enter");
  await page.fill(".nb-cell textarea","SELECT * FROM bronze.rides_a");
  await page.click("#jobsNav");
  await task({job:"Monthly rides",name:"Read rides",kind:"query",source:"Long rides",retry:1});
  await task({name:"Show examples",kind:"notebook",source:"Investigate",after:"Read rides",condition:"failed"});
  await task({name:"Verify Gold",kind:"sql",source:"gold.weekly_miles",after:"Read rides"});
  await task({name:"Source check",kind:"sql",source:"bronze.rides_a"});

  const inspector=page.locator("#jobs .wfForm");
  await field(inspector,"Type").selectOption("query");
  assert.equal(await button(inspector,"Open source").isDisabled(),true);
  assert.equal(await page.locator("#runNow").isDisabled(),true);
  await page.click("#workspaceNav");
  await page.click("#jobsNav");
  assert.equal(await field(inspector,"Type").inputValue(),"query");
  assert.equal(await page.locator("#runNow").isDisabled(),true);
  await button(inspector,"Cancel").click();
  await page.click("#runNow:enabled");
  await dialog.getByText(/only excluded dependencies/).waitFor();
  const input=dialog.locator(".wfRun input");
  await input.waitFor();
  assert.match(await dialog.locator(".wfSource pre").first().textContent(),/missing_field/);
  await input.fill("bad");
  await cmd("Run job");
  await dialog.getByText(/Enter a number/).waitFor();
  const parameter="4512.00291";
  await input.fill(parameter);
  await cmd("Run job");
  await started(1);
  await matrix.getByRole("button",{name:/Read rides.*Failed/}).waitFor();
  await matrix.getByRole("button",{name:/Show examples.*Succeeded/}).waitFor();
  await matrix.getByRole("button",{name:/Verify Gold.*Upstream failed/}).waitFor();

  // Save the correction, then leave a different invalid, unsaved edit.
  await page.click("#workspaceNav");
  await page.locator("#objectRows .object-open").filter({hasText:"Long rides"}).click();
  assert.equal(await page.inputValue("#sql"),valid);
  await page.click("#saveQuery");
  await page.fill("#sql","SELECT missing_again FROM gold.weekly_miles");
  await page.click("#jobsNav");
  await page.click("#runNow");
  await dialog.getByText("Review job tasks",{exact:true}).waitFor();
  await cmd("Review tasks");
  await form.getByRole("checkbox",{name:/Use this revision/}).waitFor();
  await button(form,"Save task").click();
  await form.getByText(/confirm the new revision/).waitFor();
  assert.equal(await form.locator("pre").textContent(),valid);
  await form.getByRole("checkbox",{name:/Use this revision/}).check();
  await button(form,"Save task").click();
  await action("Runs");
  await action("Repair run");
  await input.waitFor();
  assert.match(await dialog.innerText(),/3 to rerun · 1 to reuse/);
  await input.fill(parameter);
  await cmd("Start repair");
  await started(2);
  await matrix.getByRole("button",{name:/Source check.*Reused/}).waitFor();
  await matrix.getByRole("button",{name:/Read rides.*Succeeded/}).waitFor();
  await matrix.getByRole("button",{name:/Show examples.*Excluded/}).waitFor();

  const details=jobs.getByRole("region",{name:"Task details"});
  const attempts=details.getByRole("list",{name:"Attempts"});
  await matrix.getByRole("button",{name:/Source check.*Reused/}).click();
  assert.equal(await attempts.count(),0);
  // Clone a saved branch without giving it results for the earlier runs.
  await action("Tasks");
  await action("Verify Gold");
  const clone=button(form,"Clone task");
  const name=field(dialog,"Cloned task name");
  await clone.click();
  assert.equal(await name.inputValue(),"Verify Gold copy");
  await name.fill("  read RIDES ");
  await name.press("Enter");
  await dialog.getByText(/already exists/).waitFor();
  await name.fill("Audit Gold");
  await name.press("Enter");
  await button(jobs,"Audit Gold").waitFor();
  assert.equal(await field(form,"Task name").inputValue(),"Audit Gold");
  assert.ok(await field(form,"Read rides").isChecked());
  await field(form,"Run if").selectOption("done");
  assert.ok(await clone.isDisabled());
  await button(form,"Save task").click();
  await action("Runs");
  assert.equal(await matrix.getByText("Audit Gold").count(),0);
  // Fail one real worker execution. The saved query and the retry stay intact.
  await page.evaluate(()=>{
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(message,...args){
      if(message.op==="run" && message.workflow){
        Worker.prototype.postMessage=post;
        message={...message,sql:"SELECT CAST('PRIVATE_TRANSIENT' AS INTEGER), :cutoff"};
      }
      return post.call(this,message,...args);
    };
  });
  for(let i=3;i<=5;i++){
    await page.click("#runNow");
    assert.equal(await input.inputValue(),"");
    await input.fill(parameter);
    await cmd("Run job");
    await started(i);
  }
  const recovered=matrix.getByRole("button",{name:/Read rides.*Succeeded.*1 retry/});
  await page.setViewportSize({width:320,height:710});
  await recovered.press("Enter");
  assert.equal(await details.evaluate(el=>el===document.activeElement && el.getBoundingClientRect().top<innerHeight),true);
  assert.match(await attempts.innerText(),/Initial.*Failed.*Statement 1.*Retry 1.*Succeeded/s);
  await button(details,"Back to matrix").press("Enter");
  const visibleFocus=cell=>cell.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    return el===document.activeElement && el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
  });
  assert.ok(await visibleFocus(recovered));
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  assert.ok(await visibleFocus(matrix.getByRole("button",{name:/Read rides.*Failed/})));
  await page.setViewportSize({width:1360,height:880});
  await matrix.getByRole("button",{name:/Read rides.*Failed/}).press("Enter");
  assert.match(await details.innerText(),/Read rides.*Retry 1.*Failed/s);
  await task({job:"Weekly notebook",name:"Details",kind:"notebook",source:"Investigate"});
  await page.click("#runNow");
  await cmd("Run job");
  await started(1);
  const bytes=await download();
  assert.doesNotMatch(bytes.toString(),/4512\.00291/);
  const saved=JSON.parse(bytes);
  assert.equal(saved.version,37);
  assert.equal(saved.jobs.runs.length,6);
  assert.equal(saved.jobs.workflows.length,2);
  assert.doesNotMatch(JSON.stringify(saved.jobs),/SELECT|missing_again|missing_field|PRIVATE_TRANSIENT/);
  const failed=saved.jobs.runs.at(-1),repair=saved.jobs.runs.at(-2);
  const [read,,original,,copy]=saved.jobs.workflows[0].tasks;
  assert.notEqual(copy.id,original.id);
  assert.equal(original.condition,"success");
  assert.deepEqual(original.after,[read.id]);
  assert.deepEqual(copy,{...original,id:copy.id,name:"Audit Gold",condition:"done"});
  assert.ok(!repair.tasks.some(t=>t.taskId===copy.id));
  assert.ok(saved.jobs.runs.at(-3).tasks.some(t=>t.taskId===copy.id));
  assert.equal(repair.repairOf,failed.id);
  assert.equal(failed.tasks[0].attempts,2);
  assert.deepEqual(saved.jobs.runs.at(-3).tasks[0].attemptLog.map(a=>a.status),["failed","succeeded"]);
  assert.equal(repair.tasks[0].attemptLog.length,1);
  assert.notEqual(failed.tasks[0].revision,repair.tasks[0].revision);
  assert.deepEqual(repair.tasks[0].reads,["silver.rides"]);
  assert.equal(failed.tasks[0].taskId,repair.tasks[0].taskId);
  assert.equal(failed.workflowId,saved.jobs.workflows[0].id);
  assert.equal(saved.jobs.runs[0].workflowId,saved.jobs.workflows[1].id);
  await openHome(page);
  await page.click("#project");
  await cmd("Open project");
  await dialog.locator('input[accept=".json"]').setInputFiles({name:"monthly.json",mimeType:"application/json",buffer:bytes});
  await cmd("Review project");
  await cmd("Open and run");
  await dialog.waitFor({state:"hidden"});
  await jobChoice.selectOption({label:"Monthly rides"});
  await started(5);
  await matrix.getByRole("button",{name:/Verify Gold.*Upstream failed/}).waitFor();
  assert.equal(await matrix.getByRole("button",{name:/Show examples.*Excluded/}).count(),4);
  assert.equal(await matrix.getByRole("button",{name:/Audit Gold.*Succeeded/}).count(),3);
  const cells=await matrix.getByRole("row",{name:/Audit Gold/}).locator("td").allTextContents();
  assert.deepEqual(cells.slice(0,2),["—","—"]);
  await recovered.click();
  assert.match(await attempts.innerText(),/Initial.*Failed.*Statement 1.*Retry 1.*Succeeded/s);
  await matrix.getByRole("button",{name:/Read rides.*Failed/}).click();
  await action("Repair run");
  await dialog.getByText("Repair unavailable",{exact:true}).waitFor();
  await page.keyboard.press("Escape");
  await page.click("#runNow");
  assert.equal(await input.inputValue(),"");
  await cmd("Cancel");
  assert.deepEqual(await page.evaluate(async()=>[localStorage.length,sessionStorage.length,
    (await indexedDB.databases()).length]),[0,0,0]);
});
