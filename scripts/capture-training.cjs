const assert = require("node:assert/strict");
const {openCatalogRelation}=require("./capture-catalog.cjs");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {run} = require("../cli/datavibes.cjs");
const {readSubmission} = require("../cli/grade.cjs");

async function captureTraining({page,shot,open}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"datavibes-training-"));
  const dir = path.join(root,"instructor");
  const learner = path.join(root,"handout");
  const dialog = page.locator("#dialog");
  const command = name=>dialog.getByRole("button",{name,exact:true}).click();
  async function connect(folder,project,starter=false) {
    const {inputs} = JSON.parse(fs.readFileSync(path.join(folder,"assignment.json")));
    await open("home");
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[type="file"]').setInputFiles(project);
    await command("Review project");
    for (const [i,input] of inputs.entries())
      await dialog.locator('input[accept=".csv"]').nth(i).setInputFiles(path.join(folder,input.file));
    if (starter) await shot("training-open",dialog);
    await command("Open and run");
    await dialog.waitFor({state:"hidden"});
    await page.locator("#tree .bronze").first().waitFor();
  }
  async function preview(example,table,sql,rows,image) {
    const key = path.join(root,example+"-key");
    const folder = path.join(root,example);
    await run(["exercise",key,"--example",example]);
    await run(["pack",key,"--out",folder]);
    await connect(folder,path.join(folder,"Starter.datavibes.json"));
    await openCatalogRelation(page,"bronze."+table);
    await page.click("#newMenu");
    await page.click("#newQuery");
    await page.fill("#sql",sql);
    await page.click("#run");
    await page.locator("#results tbody tr").nth(rows-1).waitFor();
    assert.equal(await page.locator("#results tbody tr").count(),rows);
    await shot(image);
  }
  const file = name=>path.join(learner,name);
  try {
    await run(["exercise",dir,"--example","high-street"]);
    await run(["pack",dir,"--out",learner]);
    await page.setContent(fs.readFileSync(file("START-HERE.html"),"utf8"));
    await shot("training-start");
    await connect(learner,file("Starter.datavibes.json"),true);
    assert.deepEqual(readSubmission(file("Starter.datavibes.json")),[]);

    // Simulate finished work separately. Only photograph the save dialog.
    const {output} = await run(["build",dir]);
    const finished = path.join(root,"finished.json");
    const starter = JSON.parse(fs.readFileSync(file("Starter.datavibes.json")));
    fs.writeFileSync(finished,JSON.stringify({...starter,views:readSubmission(output)}));
    await connect(learner,finished);
    await page.click("#saveProject");
    await dialog.getByLabel("Project name").fill("High Street · Month end");
    await dialog.getByLabel("Include").selectOption("recipe");
    await shot("training-save",dialog);
    const [download] = await Promise.all([page.waitForEvent("download"),command("Download project")]);
    const result = path.join(root,"return.datavibes.json");
    await download.saveAs(result);
    assert.deepEqual(readSubmission(result),readSubmission(output));

    // Inspect only the public raw inputs. Leave the scored views unanswered.
    await page.setViewportSize({width:1360,height:1000});
    await preview("parcel-run","scans",`SELECT scan_id, revision, scanned_at, received_at, action
FROM bronze.scans
WHERE scan_id IN ('A02', 'B02')
ORDER BY scan_id, received_at`,6,"training-parcel");
    await preview("daylight","readings",`SELECT meter_id, read_at, total_wh
FROM bronze.readings
WHERE meter_id = '001'
ORDER BY read_at
LIMIT 8`,8,"training-daylight");
  } finally {
    fs.rmSync(root,{recursive:true,force:true});
  }
}

module.exports = {captureTraining};
