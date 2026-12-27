// Trace a projected value, a predicate and a job with a completed run in Cycling.
const assert=require("node:assert/strict");

async function captureImpact({page,shot,open}) {
  await page.setViewportSize({width:1440,height:990});
  await open();
  const button=(host,name)=>host.getByRole("button",{name,exact:true});
  const dialog=page.locator("#dialog");
  await page.click("#workspaceNav");
  await page.click("#createObject");
  await button(page.locator("#objectBrowser"),"Query").click();
  await dialog.getByLabel("Name",{exact:true}).fill("Accepted miles");
  await button(dialog,"Create").click();
  await page.fill("#sql","SELECT sum(dv_value) AS miles FROM silver.rides WHERE dv_status = 'accepted'");
  await page.click("#saveQuery");

  await page.click("#newMenu");
  await page.click("#newNotebook");
  await page.fill("#notebookName","Long rides");
  await page.press("#notebookName","Enter");
  await page.locator(".nb-cell textarea").fill("SELECT ride_id FROM silver.rides WHERE dv_value >= 20");

  const jobs=page.locator("#jobsBody");
  await page.click("#jobsNav");
  await button(jobs,"+ Create job").click();
  const form=dialog.locator(".wfForm");
  await form.getByLabel("Job name").fill("Weekly report");
  await form.getByLabel("Type",{exact:true}).selectOption("query");
  await form.getByLabel("Source",{exact:true}).selectOption({label:"Accepted miles"});
  await form.getByLabel("Task name").fill("Total distance");
  await button(form,"Create job").click();
  await button(jobs,"Total distance").waitFor();
  await page.click("#runNow");
  await button(dialog,"Run job").click();
  await jobs.locator(".wfMatrix tbody button.succeeded").waitFor();

  await page.click("#searchAll");
  await dialog.getByRole("searchbox").fill("silver.rides.dv_value");
  await dialog.locator("#matches button").first().click();
  const panel=page.locator("#inspect");
  await panel.getByRole("tab",{name:"Lineage"}).click();
  await button(panel,"Find workspace uses").click();
  await button(panel,"1 job task").waitFor();
  await button(panel,"1 run reference").click();
  await panel.locator(".impactDetail .impactLink").waitFor();
  const links=panel.locator(".impactLink");
  assert.match(await links.filter({hasText:"Accepted miles"}).first().innerText(),/Value/);
  assert.match(await links.filter({hasText:"Long rides"}).innerText(),/Filter/);
  await shot("catalog-uses");
}
module.exports={captureImpact};
