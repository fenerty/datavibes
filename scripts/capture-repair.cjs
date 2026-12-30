const assert=require("node:assert/strict");

async function captureRepair({page,shot,open}) {
  await page.setViewportSize({width:1360,height:1020});
  await open();
  const panel=page.locator("#inspect");
  const dialog=page.locator("#dialog");
  const jobs=page.locator("#jobs");
  const runs=jobs.locator(".jobRuns tbody tr");
  const click=(name,host=dialog)=>host.getByRole("button",{name,exact:true}).click();
  const total=page.locator(".dashNumber").first();

  // Opening Cycling overview creates the view used by the expectation.
  await page.click("#dashboards");
  await total.waitFor();
  await page.click("#searchAll");
  await dialog.getByRole("searchbox").fill("gold.ride_log.miles");
  await dialog.locator("#matches button").click();
  await panel.getByRole("tab",{name:"Quality"}).click();
  await click("Add expectation",panel);
  await dialog.getByLabel("Column",{exact:true}).selectOption("ride_id");
  await dialog.getByLabel("Expectation",{exact:true}).selectOption("unique");
  await click("Add expectation");
  await click("Edit definition",panel);
  const sql=await page.inputValue("#sql");
  await page.fill("#sql",sql.replace("WHERE dv_status = 'accepted'\n",""));
  await page.click("#run");
  await page.locator("#results tbody tr").nth(5).waitFor();
  await page.click("#saveView");
  await click("Replace view");
  await dialog.waitFor({state:"hidden"});

  await page.click("#jobsNav");
  await page.click("#runNow");
  await runs.first().waitFor();
  assert.match(await runs.first().innerText(),/Failed/);
  await shot("repair-failed");
  await click("gold.ride_log",jobs.locator(".jobTasks"));
  await click("Edit task",jobs.locator(".jobInspector"));
  await dialog.locator("textarea").fill(sql);
  await click("Save task");
  await dialog.waitFor({state:"hidden"});
  await click("Repair run",jobs);
  await dialog.locator(".jobSummary").waitFor();
  await shot("repair-plan");

  // Separate the attempts in the capture runner's fixed clock.
  await page.clock.setFixedTime(new Date("2026-03-31T15:01:00Z"));
  await click("Repair run");
  await runs.nth(1).waitFor();
  assert.match(await runs.first().innerText(),/Partial/);
  await click("Compare runs",jobs);
  await dialog.waitFor();
  await click("Done");
  await page.clock.setFixedTime(new Date("2026-03-31T15:02:00Z"));
  await page.click("#runNow");
  await runs.nth(2).waitFor();
  assert.match(await runs.first().innerText(),/Succeeded/);
  await page.click("#dashboards");
  await total.waitFor();
  assert.equal(await total.textContent(),"91");
}

module.exports={captureRepair};
