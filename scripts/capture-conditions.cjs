const assert=require("node:assert/strict");

async function captureConditions({page,shot,open}){
  await open();
  await page.setViewportSize({width:1440,height:990});
  const button=(host,name)=>host.getByRole("button",{name,exact:true});
  const dialog=page.locator("#dialog");
  await page.click("#workspaceNav");
  await page.click("#createObject");
  await button(page.locator("#objectBrowser"),"Query").click();
  await dialog.getByLabel("Name",{exact:true}).fill("Count long rides");
  await button(dialog,"Create").click();
  await page.fill("#sql","SELECT count(*) AS long_rides FROM silver.rides\nWHERE dv_status = 'accepted' AND dv_value > CAST(:miles AS INTEGER)");
  await page.click("#saveQuery");
  await page.click("#jobsNav");
  const host=page.locator("#jobsBody");
  const form=host.locator(".wfForm");
  const choose=async (name,kind)=>{
    await button(host,"+ Add task").click();
    await form.getByText("New task",{exact:true}).waitFor();
    await form.getByLabel("Type",{exact:true}).selectOption(kind);
    await form.getByLabel("Task name").fill(name);
  };
  await button(host,"+ Create job").click();
  await dialog.getByLabel("Job name").fill("Ride checks");
  await dialog.getByLabel("Type",{exact:true}).selectOption("query");
  await dialog.getByLabel("Source",{exact:true}).selectOption({label:"Count long rides"});
  await button(dialog,"Create job").click();
  await button(host,"Count long rides").waitFor();

  await choose("Long rides?","condition");
  assert.equal(await form.getByLabel("SQL task").locator("option:checked").innerText(),"Count long rides");
  const value=form.getByLabel("Value",{exact:true});
  await value.fill("1.5");
  await button(form,"Add task").click();
  await form.getByText(/Compare a whole number/).filter({hasNotText:/one row/}).waitFor();
  await value.fill("0");
  await button(form,"Add task").click();
  for(const [name,table,route] of [["Review rides","silver.rides","true"],["Check totals","gold.weekly_miles","false"]]){
    await button(host,"Long rides?").click();
    await choose(name,"sql");
    await form.getByLabel("Source",{exact:true}).selectOption({label:table});
    const outcome=form.getByLabel("Outcome for Long rides?");
    assert.equal(await outcome.inputValue(),"true");
    assert.ok(await form.getByLabel("Run if").isHidden());
    if(route==="false") await outcome.selectOption("false");
    await button(form,"Add task").click();
    await button(host,name).waitFor();
  }
  await button(host,"Long rides?").click();
  await form.getByLabel("SQL task").waitFor();
  assert.equal(await form.getByLabel("Operator").inputValue(),">");
  await shot("jobs-condition");
  for(const [i,miles] of ["30","25"].entries()){
    await page.click("#runNow");
    await dialog.getByText(/Only the matching branch/).waitFor();
    await dialog.locator(".wfRun input").fill(miles);
    await button(dialog,"Run job").click();
    await host.locator(".wfMatrix thead button").nth(i).waitFor();
    const latest=host.locator(".wfMatrix tbody tr td:last-child button");
    assert.deepEqual(await latest.evaluateAll(els=>els.map(el=>el.className)),
      ["succeeded","succeeded",i?"succeeded":"excluded",i?"excluded":"succeeded"]);
    assert.equal((await latest.nth(1).innerText()).trim(),i?"True":"False");
  }
  await host.locator(".wfMatrix tbody tr:nth-child(2) td:last-child button").click();
  await host.locator(".jobInspector").getByText("True",{exact:true}).waitFor();
  await shot("jobs-branches");

  // Reuse the saved query and the same offline workspace for the input review.
  // Only the second task needs a correction, so repair must explain both roles.
  const sql="SELECT weekday, count(*) AS rides FROM silver.rides\n"+
    "WHERE dv_status = 'accepted' AND dv_value > CAST(:miles AS INTEGER)\nGROUP BY weekday";
  await page.click("#newMenu");
  await page.click("#newQuery");
  await page.fill("#sql",sql.replaceAll("weekday","week_day"));
  await page.click("#saveQuery");
  await dialog.getByLabel("Name",{exact:true}).fill("Rides by day");
  await button(dialog,"Save").click();
  await page.click("#jobsNav");
  await button(host,"+ Create job").click();
  await dialog.getByLabel("Job name").fill("Ride summary");
  await dialog.getByLabel("Type",{exact:true}).selectOption("query");
  await dialog.getByLabel("Source",{exact:true}).selectOption({label:"Count long rides"});
  await button(dialog,"Create job").click();
  await button(host,"Count long rides").waitFor();
  await choose("Daily counts","query");
  await form.getByLabel("Source",{exact:true}).selectOption({label:"Rides by day"});
  await button(form,"Add task").click();
  await button(host,"Daily counts").waitFor();
  await page.click("#runNow");
  const input=dialog.getByLabel(":miles · text",{exact:true});
  await input.fill("25");
  const scope=dialog.locator(".wfInputScope");
  assert.equal(await scope.innerText(),"Shared by 2 tasks · Count long rides, Daily counts");
  await shot("jobs-shared",dialog);
  await button(dialog,"Run job").click();
  await host.locator(".wfMatrix tbody button.failed").click();
  await button(host,"Edit task").click();
  await button(form,"Open source").click();
  await page.fill("#sql",sql);
  await page.click("#saveQuery");
  await page.click("#jobsNav");
  await page.click("#runNow");
  await button(dialog,"Review tasks").click();
  await form.getByRole("checkbox",{name:/Use this revision/}).check();
  await button(form,"Save task").click();
  await button(host,"Runs").click();
  await button(host,"Repair run").click();
  assert.equal(await input.inputValue(),"");
  assert.equal(await scope.innerText(),"Rerun · Daily counts\nVerify for reuse · Count long rides");
  await input.fill("25");
  await shot("jobs-repair-input",dialog);
  await button(dialog,"Start repair").click();
  await host.locator(".wfMatrix thead button").nth(1).waitFor();
  const repaired=host.locator(".wfMatrix tbody tr td:last-child button");
  assert.match(await repaired.first().getAttribute("aria-label"),/Count long rides.*Reused/);
  assert.match(await repaired.last().getAttribute("aria-label"),/Daily counts.*Succeeded/);

  // Reuse the first query with a separate threshold, keeping the original pair shared.
  await button(host,"Tasks").click();
  await button(host,"Count long rides").click();
  await button(form,"Clone task").click();
  await dialog.getByLabel("Cloned task name").fill("Higher threshold");
  await button(dialog,"Clone").click();
  await button(host,"Higher threshold").waitFor();
  const name=form.getByLabel("Job input name for :miles");
  assert.equal(await name.inputValue(),"miles");
  await name.fill("30");
  await button(form,"Save task").click();
  assert.equal(await name.getAttribute("aria-invalid"),"true");
  await name.fill("high_cutoff");
  const source=form.getByLabel("Source",{exact:true});
  await source.selectOption({label:"Rides by day"});
  assert.equal(await name.inputValue(),"miles");
  await source.selectOption({label:"Count long rides"});
  assert.equal(await name.inputValue(),"high_cutoff");
  await button(form,"Save task").click();
  await button(form,"Clone task").and(page.locator(":enabled")).waitFor();
  await shot("jobs-binding");
  await page.click("#runNow");
  assert.deepEqual(await scope.allInnerTexts(),[
    "Shared by 2 tasks · Count long rides, Daily counts","Used by Higher threshold (:miles)"
  ]);
  await input.fill("25");
  await dialog.getByLabel(":high_cutoff · text",{exact:true}).fill("30");
  await shot("jobs-bound",dialog);
  await button(dialog,"Run job").click();
  await host.locator(".wfMatrix thead button").nth(2).waitFor();
  assert.deepEqual(await repaired.evaluateAll(els=>els.map(el=>el.className)),["succeeded","succeeded","succeeded"]);
}
module.exports={captureConditions};
