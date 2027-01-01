const assert=require("node:assert/strict");

async function captureWorkflows({page,shot,open}){
  await open();
  await page.setViewportSize({width:1440,height:990});
  const button=(host,name)=>host.getByRole("button",{name,exact:true});
  const dialog=page.locator("#dialog");
  await page.click("#workspaceNav");
  await page.click("#createObject");
  await button(page.locator("#objectBrowser"),"Query").click();
  await dialog.getByLabel("Name",{exact:true}).fill("Distance threshold");
  await button(dialog,"Create").click();
  await page.fill("#sql","SELECT sum(dv_value)::INT AS miles FROM silver.rides\nWHERE dv_status = 'accepted' AND dv_value >= CAST(:minimum AS INTEGER)");
  await page.click("#saveQuery");
  await page.click("#newMenu");
  await page.click("#newNotebook");
  await page.fill("#notebookName","Daily totals");
  await page.press("#notebookName","Enter");
  await page.locator(".nb-cell textarea").fill("SELECT weekday, sum(dv_value) AS miles FROM silver.rides WHERE dv_status = 'accepted' GROUP BY weekday");
  await page.click("#jobsNav");
  const host=page.locator("#jobsBody");
  await button(host,"+ Create job").click();
  const add=async (name,kind,source,after,condition)=>{
    if(after) await button(host,"+ Add task").click();
    const panel=(after?host:dialog).locator(".wfForm");
    if(!after) await panel.getByLabel("Job name").fill("Weekly ride report");
    else await panel.getByText("New task",{exact:true}).waitFor();
    await panel.getByLabel("Type",{exact:true}).selectOption(kind);
    if(source) await panel.getByLabel("Source",{exact:true}).selectOption({label:source});
    await panel.getByLabel("Task name").fill(name);
    if(after) await panel.getByLabel(after,{exact:true}).check();
    if(condition) await panel.getByLabel("Run if").selectOption(condition);
    if(kind==="query"){
      await panel.getByLabel("Retry policy").selectOption("1");
      await panel.getByLabel("Delay (ms)").fill("200");
    }
    await button(panel,after?"Add task":"Create job").click();
    await button(host,name).waitFor();
  };
  await add("Check rides","sql","silver.rides");
  await add("Filter distance","query","Distance threshold","Check rides");
  await add("Daily totals","notebook","Daily totals","Filter distance");
  await add("Inspect weekly view","sql","gold.weekly_miles","Filter distance","failed");
  await button(host,"Filter distance").click();
  await host.locator(".wfForm").getByLabel("Delay (ms)").waitFor();
  await host.locator(".wfForm").getByText(/Revision /).click();
  await shot("jobs-design");
  for(const [i,value] of ["5","10","15","20","ten"].entries()){
    await page.click("#runNow");
    await dialog.locator(".wfRun input").fill(value);
    await button(dialog,"Run job").click();
    await host.locator(".wfMatrix thead button").nth(i).waitFor();
  }
  const states=await host.locator(".wfMatrix tbody tr td:last-child button").evaluateAll(els=>els.map(el=>el.className));
  assert.deepEqual(states,["succeeded","failed","upstreamFailed","succeeded"]);
  await host.locator(".wfMatrix tbody tr:nth-child(2) td:last-child button").click();
  assert.match(await host.locator(".jobInspector").innerText(),/Statement 1 failed/);
  const attempts=host.getByRole("list",{name:"Attempts"});
  assert.match(await attempts.innerText(),/Initial.*Failed.*Statement 1.*Retry 1.*Failed.*Statement 1/s);
  await page.setViewportSize({width:1440,height:1090});
  await shot("jobs-matrix");
  // Compare the next executed task with the preceding failed retry.
  const handler=host.locator(".wfMatrix tbody tr:last-child td:last-child button");
  await page.keyboard.press("Tab");
  await handler.focus();
  await host.locator(".wfTiming:popover-open").getByText("Inspect weekly view").waitFor();
  await shot("jobs-task-start");
  await page.keyboard.press("Escape");
  await page.setViewportSize({width:1440,height:990});

  await button(host,"Tasks").click();
  await button(host,"Filter distance").click();
  await button(host,"Clone task").click();
  const copy="Verify weekly totals";
  await dialog.getByLabel("Cloned task name").fill(copy);
  await button(dialog,"Clone").click();
  const form=host.locator(".wfForm");
  await button(host,copy).waitFor();
  assert.equal(await form.getByLabel("Task name").inputValue(),copy);
  assert.ok(await form.getByLabel("Check rides",{exact:true}).isChecked());
  assert.equal(await form.getByLabel("Delay (ms)").inputValue(),"200");
  await page.click("#runNow");
  assert.equal(await dialog.locator(".wfInputScope").innerText(),"Shared by 2 tasks · Filter distance, "+copy);
  await button(dialog,"Cancel").click();
  await form.getByLabel("Type",{exact:true}).selectOption("sql");
  await form.getByLabel("Source",{exact:true}).selectOption({label:"gold.weekly_miles"});
  await button(form,"Save task").click();
  await form.getByText(/Revision /).waitFor();
  assert.equal(await form.getByLabel("Retry policy").inputValue(),"1");
  await shot("jobs-clone");

  await page.click("#runNow");
  await dialog.locator(".wfRun input").fill("10");
  await button(dialog,"Run job").click();
  await host.locator(".wfMatrix thead button").nth(5).waitFor();
  await button(host,"Tasks").click();
  await button(host,"Filter distance").click();
  await button(form,"Disable task").click();
  await button(form,"Enable task").waitFor();
  assert.match(await button(host,"Daily totals").innerText(),/Upstream disabled/);
  assert.match(await button(host,"Inspect weekly view").innerText(),/Upstream disabled/);
  await shot("jobs-disabled");
  await page.click("#runNow");
  await dialog.getByText(/3 disabled/).waitFor();
  assert.equal(await dialog.locator(".wfRun input").count(),0);
  await button(dialog,"Run job").click();
  await host.locator(".wfMatrix thead button").nth(6).waitFor();
  const latest=host.locator(".wfMatrix tbody tr td:last-child button");
  assert.deepEqual(await latest.evaluateAll(els=>els.map(el=>el.className)),
    ["succeeded","disabled","disabled","disabled","succeeded"]);

  await button(host,"Tasks").click();
  await button(host,"Filter distance").click();
  await button(form,"Enable task").click();
  await button(form,"Disable task").waitFor();
  await button(host,"Run now with different settings").click();
  await button(dialog,"Deselect all").click();
  await button(dialog,"Filter distance").click();
  await button(dialog,"Add upstream").click();
  await dialog.locator(".wfRun input").fill("10");
  assert.equal(await dialog.locator(".wfInputScope").innerText(),"Used by Filter distance");
  await shot("jobs-selection");
  await button(dialog,"Run").click();
  await host.locator(".wfMatrix thead button").nth(7).waitFor();
  assert.deepEqual(await latest.evaluateAll(els=>els.map(el=>el.className)),
    ["succeeded","succeeded","notSelected","notSelected","notSelected"]);
}
module.exports={captureWorkflows};
