const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

test("catalog edits, quality checks, exception rows, and value lineage survive an offline project round trip",
  {timeout:120000}, async t => {
  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(()=>browser.close());
  const page = await browser.newPage({offline:true,serviceWorkers:"block",acceptDownloads:true});
  const unexpected = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror",e=>unexpected.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) unexpected.push(r.url());});
  const dialog = page.locator("#dialog");
  const panel = page.locator("#inspect");
  const control = (scope,name)=>scope.getByRole("button",{name,exact:true});
  const command = name=>control(dialog,name).click();
  const click = name=>control(panel,name).click();
  const tab = name=>panel.getByRole("tab",{name,exact:true});
  const field = name=>dialog.getByLabel(name,{exact:true});
  const checkRows = panel.locator(".catalogQuality tbody tr");
  const save = async()=>{
    await page.click("#saveProject");
    const [download] = await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return JSON.parse(fs.readFileSync(await download.path(),"utf8"));
  };
  const load = async project=>{
    await page.click("#project");
    await command("Open project");
    await dialog.locator("input").setInputFiles({
      name:"practice.datavibes.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(project))
    });
    await command("Review project");
    await command("Open and run");
    await dialog.waitFor({state:"hidden"});
  };
  const fits = async(width)=>{
    await page.setViewportSize({width,height:840});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow at "+width);
    assert.ok(await panel.locator(".catalogGrid").evaluateAll(grids=>grids.every(g=>g.scrollWidth<=g.clientWidth)),
      "catalog grid overflow at "+width);
  };
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await page.locator("#tree .silver button").first().click();
  await click("Edit details");
  const description = "One row per <b>ride</b>, including repeats.";
  await field("Description").fill(description);
  await field("Tag").fill("training");
  await field("Tag").press("Enter");
  await field("Tag").fill("remove me");
  await command("Add");
  await command("Remove tag remove me");
  await command("Save changes");
  assert.equal(await panel.locator(".catalogDescription").textContent(),description);
  assert.equal(await panel.locator("b").count(),0);
  await click("Edit ride_id");
  await field("Description").fill("Identifier with leading zeros.");
  await field("Tag").fill("key");
  await command("Save changes");
  await panel.getByLabel("Filter columns").fill("leading");
  assert.equal(await panel.locator("tbody tr:visible").count(),1);
  await click("Edit ride_id");
  await field("Description").fill("Discard me");
  await command("Cancel");
  assert.match(await panel.innerText(),/leading zeros/);

  await tab("Overview").press("ArrowRight");
  await panel.locator("#sample tbody tr").first().waitFor();
  assert.equal(await page.locator(":focus").getAttribute("id"),"catalogTab-sample");
  await page.keyboard.press("End");
  assert.equal(await page.locator(":focus").getAttribute("id"),"catalogTab-lineage");
  await panel.getByLabel("Trace column").selectOption("dv_value");
  const links = panel.locator(".flow");
  await links.getByText("bronze.rides_a",{exact:true}).waitFor();
  assert.equal(await links.getByText("miles",{exact:true}).count(),2);
  assert.ok(await links.getByText("gold.weekly_miles",{exact:true}).count()>=1);
  await links.getByText("bronze.rides_b",{exact:true}).click();
  assert.equal(await panel.getByLabel("Trace column").inputValue(),"miles");
  await links.getByText("dv_value",{exact:true}).click();
  assert.equal(await panel.getByLabel("Trace column").inputValue(),"dv_value");

  await tab("Quality").click();
  await click("Add expectation");
  await field("Column").selectOption("ride_id");
  await field("Expectation").selectOption("unique");
  await command("Add expectation");
  await click("Add expectation");
  await field("Column").selectOption("dv_value");
  await field("Expectation").selectOption("range");
  await field("Minimum").fill("12.5");
  await field("Maximum").fill("10");
  await command("Add expectation");
  await dialog.locator("#error:visible").waitFor();
  await field("Minimum").fill("0");
  await field("Maximum").fill("30");
  await command("Add expectation");
  await click("Run checks");
  await checkRows.getByText("Failed",{exact:true}).waitFor();
  assert.equal(await checkRows.getByText("Passed",{exact:true}).count(),1);
  assert.equal(await checkRows.filter({hasText:"ride_id"}).locator("td").nth(2).textContent(),"2");
  // Inspect pending state in the same browser task, before the worker responds.
  const stale = await control(panel,"Run checks").evaluate(b=>{
    b.click();
    return document.querySelector(".catalogQuality").checkVisibility();
  });
  assert.equal(stale,false);
  await checkRows.getByText("Failed",{exact:true}).waitFor();

  const project = await save();
  assert.equal(project.version,6);
  assert.equal(project.workspace.panel,"quality");
  const entry = project.annotations.find(a=>a.table==="silver.rides" && !a.column);
  assert.deepEqual(entry.tags,["training"]);
  const id = project.annotations.find(a=>a.column==="ride_id");
  assert.deepEqual(id.expectations,[{type:"unique"}]);
  assert.deepEqual(id.tags,["key"]);
  assert.doesNotMatch(JSON.stringify(project.annotations),/failed|passed|total|Discard me/);
  await page.reload();
  await page.locator("#lesson").waitFor();
  await load(project);
  await checkRows.getByText("Failed",{exact:true}).waitFor();
  await click("View failed rows");
  await page.locator("#results tbody tr").nth(1).waitFor();
  assert.equal(await page.locator("#results tbody tr").count(),2);
  assert.match(await page.inputValue("#sql"),/QUALIFY/);

  await page.click('[data-panel="columns"]');
  await click("ride_id");
  assert.equal(await panel.getByLabel("Trace column").inputValue(),"ride_id");
  await page.click("#theme");
  for (const width of [320,390,768,1024]) await fits(width);
  await fits(320);
  assert.equal(await page.locator("#sidebar").isVisible(),false);
  await page.click("#browse");
  assert.equal(await page.locator("#sidebar").isVisible(),true);
  await page.locator("#tree .silver button").first().click();
  assert.equal(await page.locator("#sidebar").isVisible(),false);
  await tab("Overview").click();
  await fits(320);
  await tab("Quality").click();
  await fits(320);
  await click("Remove Unique on ride_id");
  await command("Remove");
  assert.equal(await checkRows.count(),1);
  const edited = await save();
  assert.equal(edited.annotations.find(a=>a.column==="ride_id").expectations,undefined);
  assert.deepEqual(unexpected,[]);
});
