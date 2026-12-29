// Trace a value, a predicate, an uncharted dataset and a completed job in Cycling.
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

  await page.click("#workspaceNav");
  await page.click("#createObject");
  await button(page.locator("#objectBrowser"),"Dashboard").click();
  await dialog.getByLabel("Table or view").selectOption("gold.weekly_miles");
  await dialog.getByLabel("Dashboard name").fill("Weekly totals");
  await dialog.getByLabel("Start with").selectOption("empty");
  await button(dialog,"Create dashboard").click();
  const board=page.locator("#dashboard");
  const sql="SELECT by_ride_id AS miles FROM gold.weekly_miles";
  await button(board,"Data").click();
  await board.getByLabel("Dataset name").fill("ride_miles");
  await board.getByLabel("Dataset SQL").fill(sql);
  await button(board,"Run preview").click();
  assert.equal(await board.locator(".dvResult td").innerText(),"91");
  await button(board,"Create dataset").click();
  await page.locator("#dashboard:not([aria-busy]) .dashPageEmpty").waitFor();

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
  const dataset=links.filter({hasText:"ride_miles"});
  await panel.getByRole("heading",{name:/Dashboard datasets/}).waitFor();
  assert.match(await dataset.innerText(),/Value · gold\.weekly_miles\.by_ride_id/);
  await shot("catalog-uses");
  await button(panel,"1 dataset").click();
  await page.keyboard.press("Enter");
  assert.equal(await dialog.locator("#title").innerText(),"Dashboard dataset");
  assert.equal(await dialog.locator("pre").innerText(),sql);
  await button(dialog,"Open copy in editor").click();
  assert.equal(await page.inputValue("#sql"),sql);
  await page.click("#catalogReturn");
  assert.equal(await page.inputValue("#catalogTrace"),"dv_value");
}
module.exports={captureImpact};
