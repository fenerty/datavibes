const assert = require("node:assert/strict");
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
  const file = name=>path.join(learner,name);
  async function connect(project,starter) {
    await open();
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[type="file"]').setInputFiles(project);
    await command("Review project");
    for (const [i,name] of ["sales","refunds"].entries())
      await dialog.locator('input[accept=".csv"]').nth(i).setInputFiles(file("data/"+name+".csv"));
    if (starter) await shot("training-open",dialog);
    await command("Open and run");
    await dialog.waitFor({state:"hidden"});
    await page.locator("#tree .bronze").first().waitFor();
  }
  try {
    await run(["exercise",dir,"--example","high-street"]);
    await run(["pack",dir,"--out",learner]);
    await page.setContent(fs.readFileSync(file("START-HERE.html"),"utf8"));
    await shot("training-start");
    await connect(file("Starter.datavibes.json"),true);
    assert.deepEqual(readSubmission(file("Starter.datavibes.json")),[]);

    // Simulate finished work separately. Only photograph the save dialog.
    const {output} = await run(["build",dir]);
    const finished = path.join(root,"finished.json");
    const starter = JSON.parse(fs.readFileSync(file("Starter.datavibes.json")));
    fs.writeFileSync(finished,JSON.stringify({...starter,views:readSubmission(output)}));
    await connect(finished,false);
    await page.click("#saveProject");
    await dialog.getByLabel("Project name").fill("High Street · Month end");
    await dialog.getByLabel("Include").selectOption("recipe");
    await shot("training-save",dialog);
    const [download] = await Promise.all([page.waitForEvent("download"),command("Download project")]);
    const result = path.join(root,"return.datavibes.json");
    await download.saveAs(result);
    assert.deepEqual(readSubmission(result),readSubmission(output));
  } finally {
    fs.rmSync(root,{recursive:true,force:true});
  }
}

module.exports = {captureTraining};
