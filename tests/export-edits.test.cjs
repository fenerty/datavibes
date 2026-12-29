const test = require("node:test");
const {openCycling}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {chromium} = require("playwright");

test("saved exports keep their own filters and follow the intended visualizations through edits",
  {timeout:120000}, async t => {
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true, serviceWorkers:"block", acceptDownloads:true});
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type()==="error" || m.text().includes("PRIVATE_")) errors.push(m.text()); });
  const board = page.locator("#dashboard");
  const dialog = page.locator("#dialog");
  const inspector = page.locator("#dashInspector");
  const command = name => dialog.getByRole("button",{name,exact:true}).click();
  const ready = () => page.locator("#dashboard:not([aria-busy])").waitFor();
  const settings = doc => doc.workspace.boards.items[0].exportSettings;
  async function download(name) {
    const [file] = await Promise.all([page.waitForEvent("download"),command(name)]);
    await dialog.waitFor({state:"hidden"});
    return fs.readFileSync(await file.path(),"utf8");
  }
  async function save() {
    await page.keyboard.press("Control+s");
    return JSON.parse(await download("Download project"));
  }
  async function snapshot() {
    const html = await download("Download HTML");
    assert.doesNotMatch(html,/PRIVATE_|gold\.ride_log|distance_band|exportSettings/);
    return JSON.parse(html.match(/<script id="snapshot" type="application\/json">([^<]+)<\/script>/)[1]);
  }

  await openCycling(page);
  await page.locator("#dashboards").click();
  await board.locator(".plotPoint").first().waitFor();
  const distance = board.locator("#dashFilters select").nth(1);
  await distance.selectOption({label:"Under 15 mi"});
  await ready();
  await page.click("#dashExport");
  await dialog.getByLabel("Dashboard title").fill("Short rides");
  await dialog.getByLabel("Shared title for Total miles").fill("Distance");
  for (const title of ["Miles per ride","Rides by distance"])
    await dialog.getByLabel("Include "+title,{exact:true}).uncheck();
  await dialog.locator("#shareDriver").selectOption({label:"Miles by riding day"});
  await dialog.getByLabel("6 Sat").check();
  await command("Review export");
  await command("Save settings");
  const first = await snapshot();
  assert.deepEqual(first.views.map(view=>view[0].rows),[[[36]],[[10]]]);
  const project = await save();
  assert.equal(project.version,5);
  assert.deepEqual(settings(project),{
    title:"Short rides",widgets:[{index:0,title:"Distance"},{index:1,title:"Rides"},{index:3,title:"Miles by riding day"}],
    driver:3,groups:["6 Sat"],filters:[{source:"gold.ride_log",column:"distance_band",value:"Under 15 mi"}]
  });

  // Regenerating must neither widen the report nor change the private selection.
  await board.getByRole("button",{name:"Reset filters"}).click();
  await ready();
  await page.click("#dashExport");
  await dialog.getByRole("button",{name:"Download HTML"}).waitFor();
  assert.match(await dialog.locator(".shareScope.different").innerText(),/Under 15 mi/);
  const next = await snapshot();
  assert.deepEqual(next,{...first,created:next.created});
  assert.equal(await distance.inputValue(),"");
  assert.equal(await board.locator(".dashNumber").first().innerText(),"91");
  await page.click("#dashExport");
  await command("New export");
  await command("Review export");
  const once = await snapshot();
  assert.equal(once.filtered,false);
  assert.deepEqual(once.views[0][0].rows,[[91]]);
  assert.deepEqual(settings(await save()),settings(project));

  // A clone follows the private filter scope, never the original's sharing approval.
  await page.click("#dashEdit");
  const editScope=()=>board.getByRole("button",{name:"Edit filter Distance band"}).click();
  await editScope();
  await dialog.locator(".scopeGroup label").filter({has:page.getByText("Rides",{exact:true})}).locator("input").uncheck();
  await command("Apply");
  await ready();
  await board.locator(".tileEdit").first().click();
  await inspector.getByLabel("Widget title").fill("PRIVATE_RENAMED");
  await inspector.getByRole("button",{name:"Clone",exact:true}).click();
  assert.deepEqual(await board.locator(".dashNumber").allTextContents(),["91","91","5","18.2"]);
  await inspector.getByRole("button",{name:/Earlier/}).click();
  await page.click("#dashUndo");
  await page.click("#dashUndo");
  assert.equal(await board.locator(".tileEdit:focus").getAttribute("aria-label"),"Edit PRIVATE_RENAMED");
  await page.click("#dashRedo");
  await page.keyboard.press("Control+Shift+z");
  const cloned=(await save()).workspace.boards.items[0];
  assert.deepEqual(cloned.widgets.slice(0,3).map(w=>w.title),["PRIVATE_RENAMED copy","PRIVATE_RENAMED","Rides"]);
  assert.deepEqual(cloned.filters[1].targets,[0,1,3,4,5,6]);
  assert.deepEqual(cloned.exportSettings,{...settings(project),driver:4,
    widgets:[{index:1,title:"Distance"},{index:2,title:"Rides"},{index:4,title:"Miles by riding day"}]});

  // Restore the board's original scope and reorder before regenerating the saved report.
  await editScope();
  await dialog.getByLabel("Apply to").selectOption("all");
  await command("Apply");
  await ready();
  const original=board.getByRole("button",{name:"Edit PRIVATE_RENAMED",exact:true});
  await original.click();
  await inspector.getByRole("button",{name:/Later/}).click();
  await board.getByRole("button",{name:/Add visualization$/}).click();
  await dialog.getByLabel("Visualization").selectOption("counter");
  await command("Add visualization");
  await ready();
  await inspector.getByLabel("Widget title").fill("PRIVATE_ADDED");
  await page.click("#dashEdit");
  await page.click("#dashExport");
  const moved = await snapshot();
  assert.deepEqual(moved.views,first.views.map(([miles,rides,chart])=>[rides,miles,chart]));
  await page.click("#dashExport");
  await command("Edit settings");
  assert.equal(await dialog.getByLabel("Include PRIVATE_ADDED").isChecked(),false);
  assert.equal(await dialog.getByLabel("Include PRIVATE_RENAMED copy",{exact:true}).isChecked(),false);
  assert.equal(await dialog.getByLabel("Shared title for PRIVATE_RENAMED",{exact:true}).inputValue(),"Distance");
  assert.equal(await dialog.getByLabel("6 Sat").isChecked(),true);
  await dialog.getByLabel("Dashboard title").fill("Weekend report");
  await command("Review export");
  await command("Replace settings");
  await command("Save project");
  const replaced = settings(JSON.parse(await download("Download project")));
  assert.deepEqual(replaced,{...settings(project),title:"Weekend report",driver:4,
    widgets:[{index:1,title:"Rides"},{index:2,title:"Distance"},{index:4,title:"Miles by riding day"}]});

  // Escape restores both the inspector and the binding. Confirming a change
  // removes just that counter. Removing the final related widget drops links.
  await page.click("#dashEdit");
  await original.click();
  const calculation = inspector.getByLabel("Calculation");
  await calculation.selectOption("avg");
  assert.match(await dialog.innerText(),/Distance/);
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await calculation.inputValue(),"sum");
  await calculation.selectOption("avg");
  await command("Apply change");
  await ready();
  assert.equal(await calculation.inputValue(),"avg");
  await board.getByRole("button",{name:"Edit Rides",exact:true}).click();
  await inspector.getByRole("button",{name:"Remove visualization"}).click();
  assert.match(await dialog.innerText(),/all linked views/);
  await command("Remove");
  await ready();
  await page.click("#dashEdit");
  const remaining = settings(await save());
  assert.deepEqual(remaining,{...replaced,widgets:[{index:3,title:"Miles by riding day"}],
    driver:null,groups:[]});
  await page.click("#dashExport");
  await command("Edit settings");
  await command("Remove settings");
  await command("Remove settings");
  const removed = await save();
  assert.equal(removed.version,4);
  assert.equal(settings(removed),undefined);
  assert.deepEqual(errors,[]);
});
