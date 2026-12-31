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
}
module.exports={captureConditions};
