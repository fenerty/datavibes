const {openHome,openCycling}=require("../scripts/capture-start.cjs");
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium}=require("playwright");
const {practiceFiles,folderPicker}=require("../scripts/capture-folder.cjs");

const file=(name,text=practiceFiles[name])=>({name,mimeType:"text/csv",buffer:Buffer.from(text)});
const january=file("rides-01.csv");
const february=file("rides-02.csv");
const corrected=file("rides-01.csv",practiceFiles["rides-01.csv"].replace("miles","distance"));

test("one rides project from overlapping files through failed quality, repair, fresh reopen and the next month",
  {timeout:150000},async t=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const errors=[];
  let page;
  const button=(el,name)=>el.getByRole("button",{name,exact:true});
  const dialog=()=>page.locator("#dialog");
  const command=name=>button(dialog(),name).click();
  const close=()=>dialog().waitFor({state:"hidden"});
  const click=id=>page.click("#"+id);
  const sql=()=>page.locator("#sql");
  const board=()=>page.locator("#dashboard:not([aria-busy])");
  const dash=name=>button(board(),name).click();
  const tab=name=>page.locator("#openTabs").getByTitle(name,{exact:true}).click();
  const cells=()=>page.locator('.nb-cell[data-type="sql"]');
  const jobs=()=>page.locator("#jobs");
  const runRows=()=>jobs().locator(".jobRuns tbody tr");
  async function fresh(start) {
    page=await browser.newPage({offline:true,serviceWorkers:"block",viewport:{width:1360,height:900}});
    page.setDefaultTimeout(15000);
    page.on("pageerror",error=>errors.push(error.message));
    page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push(r.url());});
    await start(page);
  }
  async function query(expected) {
    await click("run");
    // Previous rows remain visible while a changed parameter is running.
    await page.locator("#run:not(.stop)").waitFor();
    assert.ok(await page.locator("#previousRun").isHidden());
    const result=page.locator("#results tbody td");
    await result.first().waitFor();
    assert.deepEqual(await result.allTextContents(),[String(expected)]);
  }
  async function runNotebook(expected) {
    await click("runAll");
    await page.locator('.nb-cell[data-state="done"]').nth(2).waitFor();
    assert.deepEqual(await cells().locator("td").allTextContents(),expected.map(String));
  }
  async function checkGold(expected) {
    await click("newMenu");
    await click("newQuery");
    await sql().fill("SELECT total::INT FROM gold.weekly_miles");
    await query(expected);
  }
  async function save() {
    await click("saveProject");
    const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return fs.readFileSync(await download.path());
  }
  async function counters(...expected) {
    await board().locator(".dashNumber").first().waitFor();
    assert.deepEqual(await board().locator(".dashNumber").allTextContents(),expected.map(String));
  }

  await fresh(openCycling);
  await click("import");
  await dialog().locator("input[type=file]").setInputFiles([january,february]);
  await command("Import tables");
  const setting=name=>page.locator("#settings").getByLabel(name);
  const ready=()=>page.locator("#next:enabled").waitFor();
  await ready();
  await click("appendAll");
  await ready();
  await click("next");
  await ready();
  await page.getByLabel("Silver view name").fill("rides");
  await setting("Check repeats").check();
  await setting("Record key").selectOption("ride_id");
  await setting("Numeric measure").selectOption("miles");
  await click("run");
  await ready();
  await page.locator("#statuses").getByText("5 accepted",{exact:true}).waitFor();
  await click("next");
  await ready();
  await page.getByLabel("Gold view name").fill("weekly_miles");
  await click("next");
  await page.locator("#finish").waitFor();
  await page.locator("#answer",{hasText:"91 miles"}).waitFor();
  await checkGold(91);

  // Preserve an analytical notebook alongside the visual pipeline.
  await click("workspaceNav");
  await click("createObject");
  await button(page.locator("#objectBrowser"),"Folder").click();
  await dialog().getByLabel("Name",{exact:true}).fill("Cycling");
  await command("Create");
  await click("createObject");
  await button(page.locator("#objectBrowser"),"Notebook").click();
  await page.fill("#notebookName","Audit rides");
  await page.press("#notebookName","Enter");
  await page.locator(".nb-cell select").selectOption("text");
  await page.fill(".nb-cell textarea","Two rides are 13 miles. Count each ID once.");
  const total="SELECT sum(dv_value)::INT FROM silver.rides";
  const accepted=total+" WHERE dv_status = 'accepted'";
  for (const text of [total,total.replace("dv_value","DISTINCT dv_value"),accepted]) {
    await click("addSql");
    await cells().last().locator("textarea").fill(text);
  }
  await runNotebook([104,78,91]);
  await cells().nth(1).locator("textarea").fill("SELECT distance FROM silver.rides");
  await click("runAll");
  await cells().nth(1).locator(".nb-error").waitFor();
  assert.match(await cells().last().locator(".nb-status").innerText(),/Not run/);
  await cells().nth(1).locator("textarea").fill(total.replace("dv_value","DISTINCT dv_value"));
  await runNotebook([104,78,91]);

  await click("newMenu");
  await click("newQuery");
  const measure=accepted+" AND dv_value < :limit_miles";
  await sql().fill(measure);
  const parameter=()=>page.getByLabel("Value for limit_miles");
  await page.getByLabel("Type for limit_miles").selectOption("number");
  await parameter().fill("15");
  await click("saveQuery");
  await dialog().getByLabel("Name",{exact:true}).fill("Mileage threshold");
  await command("Save");
  await query(36);
  await tab("Audit rides");
  await tab("Mileage threshold");
  await parameter().fill("31");
  await query(91);
  await click("historyNav");
  await page.locator("#historyList .history-link").first().click();
  assert.equal(await page.locator("#historyDetail .history-sql").textContent(),measure);

  // A second Gold projection at ride grain supplies both the chart and its quality rule.
  const projection="SELECT ride_id, route, dv_value::INTEGER AS miles, "+
    "CASE WHEN dv_value < 15 THEN 'Under 15 mi' ELSE '15+ mi' END AS distance_band FROM silver.rides";
  const correct=projection+" WHERE dv_status = 'accepted'";
  await click("newMenu");
  await click("newQuery");
  await sql().fill(correct);
  await click("saveView");
  await dialog().getByLabel("Schema").selectOption("gold");
  await dialog().getByLabel("View name").fill("ride_log");
  await command("Save view");
  await close();
  await click("searchAll");
  await dialog().getByRole("searchbox").fill("gold.ride_log.miles");
  await dialog().locator("#matches button").click();
  const catalog=page.locator("#inspect");
  await catalog.getByRole("tab",{name:"Quality"}).click();
  await button(catalog,"Add expectation").click();
  await dialog().getByLabel("Column",{exact:true}).selectOption("ride_id");
  await dialog().getByLabel("Expectation",{exact:true}).selectOption("unique");
  await command("Add expectation");
  await button(catalog,"Run checks").click();
  await catalog.locator(".catalogStatus.pass").waitFor();
  await catalog.getByRole("tab",{name:"Lineage"}).click();
  await page.selectOption("#catalogTrace","miles");
  await catalog.getByText("silver.rides",{exact:true}).first().waitFor();

  await click("workspaceNav");
  await click("createObject");
  await button(page.locator("#objectBrowser"),"Dashboard").click();
  await dialog().getByLabel("Table or view").selectOption("gold.ride_log");
  await dialog().getByLabel("Dashboard name").fill("Mileage report");
  await dialog().getByLabel("Group by").selectOption("distance_band");
  await command("Create dashboard");
  await counters(91,2,18.2);
  await dash("Edit");
  await dash("Add page");
  await board().getByLabel("Page name").fill("Details");
  await page.keyboard.press("Enter");
  await board().getByRole("tab",{name:"Overview"}).click();
  await dash("Edit Ride log records");
  await page.locator("#dashInspector").getByLabel("Move to page").selectOption({label:"Details"});
  await board().getByRole("tab",{name:"Overview"}).click();
  await dash("Edit filter Distance band");
  await dialog().getByText("Only this page").first().click();
  await dialog().locator("label").filter({hasText:"by distance band"}).locator("input").uncheck();
  await command("Apply");
  await dash("Done");
  const short=()=>board().getByRole("button",{name:/^Under 15 mi/});
  await short().click();
  await counters(36,1,12);
  assert.equal(await board().locator(".plotPoint").count(),2);
  await dash("Reset filters");
  await counters(91,2,18.2);

  // A valid edit can still be wrong. Let Jobs catch the repeated ID
  // and verify that repair does not overwrite the original failed run.
  await click("newMenu");
  await click("newQuery");
  await sql().fill(projection);
  await click("saveView");
  await dialog().getByLabel("Schema").selectOption("gold");
  await dialog().getByLabel("View name").fill("ride_log");
  await command("Replace view");
  await close();
  await click("jobsNav");
  await click("runNow");
  await runRows().first().filter({hasText:"Failed"}).waitFor();
  await button(jobs(),"Graph").click();
  await button(jobs().locator(".jobGraph"),"gold.ride_log").click();
  await button(jobs(),"Edit task").click();
  await dialog().locator("textarea").fill(correct);
  await command("Check dependencies");
  await dialog().locator(".jobSources",{hasText:"silver.rides"}).waitFor();
  await command("Save task");
  await close();
  await button(jobs(),"Repair run").click();
  await dialog().locator(".jobSummary").waitFor();
  await command("Repair run");
  await runRows().nth(1).waitFor();
  await button(jobs(),"Compare runs").click();
  assert.match(await dialog().innerText(),/Reused/);
  await command("Done");
  await click("runNow");
  await runRows().nth(2).waitFor();
  assert.match(await runRows().first().innerText(),/Succeeded/);
  await click("dashboards");
  await counters(91,2,18.2);

  // January is archived separately. Its vendor renamed a field.
  await click("refresh");
  await dialog().getByLabel(/bronze\.rides_01/).setInputFiles(corrected);
  await command("Review files");
  await dialog().getByLabel(/File field for miles/).selectOption("distance");
  await command("Apply refresh");
  await close();
  await counters(91,2,18.2);
  const bytes=await save();
  const project=JSON.parse(bytes);
  assert.equal(project.version,45);
  const scan=project.jobs.runs[0].tasks.find(t=>t.kind==="sql" && t.output==="gold.ride_log");
  assert.ok(Number.isSafeInteger(scan.startedAt));
  assert.match(scan.revision,/^[a-f0-9]{64}$/);
  assert.deepEqual(scan.reads,["gold.ride_log"]);
  assert.deepEqual(project.inputs[0].renames,[["miles","distance"]]);
  assert.deepEqual(project.jobs.runs.slice(0,3).map(r=>r.status),["succeeded","succeeded","failed"]);
  assert.ok(project.workspace.pipeline);
  await page.close();

  await fresh(openHome);
  await click("project");
  await command("Open project");
  await dialog().locator('input[type=file]').setInputFiles({
    name:"Cycling.json",mimeType:"application/json",buffer:bytes
  });
  await command("Review project");
  await dialog().getByLabel(/bronze\.rides_01/).setInputFiles(corrected);
  await dialog().getByLabel(/bronze\.rides_02/).setInputFiles(february);
  await command("Open and run");
  await close();
  await counters(91,2,18.2);
  async function openItem(name) {
    await click("searchAll");
    await dialog().getByRole("searchbox").fill(name);
    await dialog().locator("#matches button").filter({hasText:name}).first().click();
  }
  await openItem("Audit rides");
  assert.equal(await cells().locator("td").count(),0);
  await runNotebook([104,78,91]);
  await openItem("Mileage threshold");
  assert.equal(await sql().inputValue(),measure);
  assert.equal(await parameter().inputValue(),"");
  await parameter().fill("31");
  await query(91);

  // Upgrade February to the recurring folder. March overlaps with
  // February, which in turn still overlaps with January in Silver.
  await checkGold(91);
  await openItem("Mileage report");
  await folderPicker(page,{"rides-02.csv":practiceFiles["rides-02.csv"]});
  await click("project");
  await command("Connect folder");
  await command("Choose folder");
  await dialog().getByRole("combobox",{name:"Destination",exact:true}).selectOption("rides_02");
  await dialog().getByLabel("Filename pattern").fill("rides-*.csv");
  await dialog().getByLabel("Combine rows").selectOption("key");
  await dialog().getByLabel("Match records by").selectOption("ride_id");
  await command("Review files");
  await command("Connect folder");
  await close();
  await counters(91,2,18.2);
  await page.evaluate(input=>Object.assign(window.guideFiles,input),{"rides-03.csv":practiceFiles["rides-03.csv"]});
  for (let i=0;i<2;i++) {
    await click("refresh");
    await dialog().locator(".folderReview").waitFor();
    await command("Apply refresh");
    await close();
    await counters(122,2,17.429);
  }
  await short().click();
  await counters(47,1,11.75);
  await board().getByRole("tab",{name:"Details"}).click();
  assert.equal(await board().locator("tbody tr").count(),7);
  await tab("Mileage threshold");
  assert.equal(await parameter().inputValue(),"31");
  await query(122);
  await tab("Audit rides");
  await runNotebook([135,109,122]);
  await checkGold(122);
  await click("jobsNav");
  await click("runNow");
  await runRows().nth(3).waitFor();
  assert.match(await runRows().first().innerText(),/Succeeded/);
  assert.deepEqual(errors,[]);
});
