const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {setTimeout:wait} = require("node:timers/promises");
const {chromium} = require("playwright");

const app = path.resolve(__dirname,"../dist/datavibes.html");
const url = "https://host.test/datavibes/app/";
const ledger = (name,marker)=>({
  name,mimeType:"text/csv",buffer:Buffer.from("id,amount,note\n001,22,"+marker+"\n")
});
const command = (page,name)=>page.locator("#dialog").getByRole("button",{name,exact:true}).click();
const settings = async page=>{
  await page.click("#project");
  await command(page,"Autosave and recovery");
};
const noSource = /PRIVATE_|ledger\.csv|replacement\.csv|"(?:results|rows|stats|plan|error)"\s*:/;

// Exercise the actual workspace and IndexedDB. Only the native file picker and
// its destination are simulated, including the staged write before close().
function addPicker() {
  const disk = window.disk = {text:"",writes:0,aborts:0,picks:0,prompts:0};
  const handle = {
    name:"Budget.datavibes.json",
    async queryPermission() { return disk.denied?"denied":"granted"; },
    async requestPermission() { disk.prompts++; return "granted"; },
    async getFile() { return new File([disk.text],handle.name,{lastModified:1+disk.writes}); },
    async createWritable() {
      let pending;
      return {
        async write(text) {
          pending=text;
          if (disk.hold) await new Promise(resolve=>{disk.release=resolve;});
        },
        async close() { disk.text=pending; disk.writes++; },
        async abort() { disk.aborts++; }
      };
    }
  };
  window.showSaveFilePicker=async()=>{disk.picks++;return handle;};
  window.showOpenFilePicker=async()=>{disk.picks++;return [handle];};
}

async function session(t) {
  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  const context = await browser.newContext({serviceWorkers:"block"});
  const unexpected = [];
  t.after(async()=>{await browser.close();assert.deepEqual(unexpected,[]);});
  await context.addInitScript(addPicker);
  await context.route(/^https?:/,route=>{
    if (route.request().url()===url) return route.fulfill({path:app,contentType:"text/html; charset=utf-8"});
    unexpected.push(route.request().url());
    return route.abort();
  });
  return async()=>{
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror",error=>unexpected.push(error.message));
    page.on("download",()=>unexpected.push("download"));
    await page.goto(url);
    await context.setOffline(true);
    await page.locator("#results td").first().waitFor();
    return page;
  };
}

async function importLedger(page) {
  await page.click("#import");
  await page.locator("#content input[type=file]").setInputFiles(ledger("ledger.csv","PRIVATE_JAN"));
  await command(page,"Import to Bronze");
  await page.locator("#results").getByText("PRIVATE_JAN",{exact:true}).waitFor();
}

async function start(page) {
  await importLedger(page);
  await settings(page);
  assert.equal(await page.locator("#saveStatus").isVisible(),false);
  assert.equal(await page.evaluate(()=>disk.picks),0);
  assert.deepEqual(await page.evaluate(async()=>[localStorage.length,sessionStorage.length,(await indexedDB.databases()).length]),[0,0,0]);
}

async function records(page) {
  const {origins} = await page.context().storageState({indexedDB:true});
  return origins.flatMap(o=>o.indexedDB.flatMap(db=>db.stores.flatMap(s=>s.records.map(r=>r.value))));
}

// Observe a committed write while still editing, before any pagehide handler.
async function committedCopy(page,draft) {
  for (let i=0;i<80;i++) {
    const stored=await records(page);
    const copy=stored.find(value=>typeof value==="string" && value.includes(draft));
    if (copy) {
      assert.equal(stored.length,2);
      assert.doesNotMatch(JSON.stringify(stored),noSource);
      return copy;
    }
    await wait(100);
  }
  assert.fail("Recovery did not commit the latest draft.");
}

test("crash recovery before a first save restores an unfinished Silver step after reconnect", {timeout:90000}, async t=>{
  const fresh = await session(t);
  let page = await fresh();
  await start(page);
  await command(page,"Turn on recovery");
  await command(page,"Done");
  await page.locator("#saveStatus").waitFor();
  await page.click("#next");
  await page.getByLabel("Silver view name").fill("payments");
  const draft = "SELECT id, amount FROM bronze.ledger WHERE";
  await page.fill("#sql",draft);
  const project = JSON.parse(await committedCopy(page,draft));
  assert.equal(project.workspace.pipeline.steps[1].customSql,draft);
  assert.equal(await page.evaluate(()=>disk.picks),0);
  await page.close({runBeforeUnload:false});

  page = await fresh();
  assert.notEqual(await page.inputValue("#sql"),draft);
  await page.locator("#recoveryOffer").getByRole("button",{name:"Review copies"}).click();
  await command(page,"Review");
  await page.getByRole("heading",{name:"Review project",exact:true}).waitFor();
  const resume = page.getByRole("checkbox",{name:/crash recovery/i});
  assert.equal(await resume.isChecked(),false);
  await resume.check();
  const source = page.locator("#dialog input[type=file]");
  assert.equal(await source.inputValue(),"");
  await command(page,"Open without preview");
  await page.locator("#error").waitFor();
  await source.setInputFiles(ledger("replacement.csv","PRIVATE_FEB"));
  await command(page,"Open without preview");
  await page.locator("#dialog").waitFor({state:"hidden"});
  assert.equal(await page.inputValue("#sql"),draft);
  assert.equal(await page.getByLabel("Silver view name").inputValue(),"payments");
  assert.equal(await page.locator("#results td").count(),0);
  await settings(page);
  await command(page,"Turn off recovery");
  await command(page,"Manage copies");
  await command(page,"Delete");
  await command(page,"Delete copy");
  await page.getByText("No recovery copies in this browser.").waitFor();
  assert.deepEqual(await records(page),[]);
  await page.reload();
  await page.locator("#results td").first().waitFor();
  assert.equal(await page.locator("#saveStatus, #recoveryOffer").filter({visible:true}).count(),0);
  assert.deepEqual(await records(page),[]);
});

test("both saving destinations preserve notebook edits across an abrupt close without results", {timeout:90000}, async t=>{
  const fresh=await session(t);
  let page=await fresh();
  await start(page);
  await command(page,"Turn on recovery");
  await command(page,"Choose new file");
  await command(page,"Done");

  await page.click("#newMenu");
  await page.click("#newNotebook");
  const name="Ledger review";
  await page.fill("#notebookName",name);
  await page.press("#notebookName","Enter");
  const cells=[
    {type:"sql",source:"SELECT note FROM bronze.ledger"},
    {type:"sql",source:"SELECT amount FROM bronze.ledger WHERE"},
    {type:"text",source:"Check the new month before finishing this filter."}
  ];
  const first=page.getByLabel("SQL cell 1",{exact:true});
  await first.fill(cells[0].source);
  await first.press("Control+Enter");
  await page.locator(".nb-result").getByText("PRIVATE_JAN",{exact:true}).waitFor();
  await page.click("#addSql");
  await page.getByLabel("SQL cell 2",{exact:true}).fill(cells[1].source);
  await page.click("#addText");
  await page.getByLabel("Text cell 3",{exact:true}).fill(cells[2].source);

  // Observe both writes before closing, with no download or explicit Save action.
  await page.waitForFunction(text=>disk.text.includes(text),cells[2].source);
  const file=await page.evaluate(()=>disk.text);
  const copy=await committedCopy(page,cells[2].source);
  for (const json of [file,copy]) {
    assert.doesNotMatch(json,noSource);
    const spec=JSON.parse(json);
    assert.equal(spec.version,9);
    assert.equal(spec.workspace.panel,"notebook");
    assert.deepEqual(spec.workspace.notebook,{name,cells,active:2});
  }
  await page.close({runBeforeUnload:false});

  page=await fresh();
  await page.locator("#recoveryOffer").getByRole("button",{name:"Review copies"}).click();
  await command(page,"Review");
  await page.locator("#dialog input[type=file]").setInputFiles(ledger("replacement.csv","PRIVATE_FEB"));
  await command(page,"Open without preview");
  await page.locator("#dialog").waitFor({state:"hidden"});
  assert.equal(await page.inputValue("#notebookName"),name);
  assert.deepEqual(await page.locator(".nb-cell textarea").evaluateAll(inputs=>inputs.map(el=>el.value)),cells.map(cell=>cell.source));
  assert.equal(await page.locator(".nb-result td, .nb-error:visible, #saveStatus:visible").count(),0);
  await page.getByLabel("SQL cell 1",{exact:true}).press("Control+Enter");
  await page.locator(".nb-result").getByText("PRIVATE_FEB",{exact:true}).waitFor();
});

test("named edits survive in recovery even when a file write is denied", {timeout:90000}, async t=>{
  const fresh=await session(t);
  let page=await fresh();
  await page.click("#newMenu");
  await page.click("#newQuery");
  const status=page.locator("#queryStatus");
  await page.fill("#sql","SELECT 1");
  assert.match(await status.innerText(),/Draft.*This tab only/s);
  await page.click("#saveQuery");
  await page.locator("#dialog").getByLabel("Name",{exact:true}).fill("Totals");
  await command(page,"Save");
  assert.match(await page.innerText("#context"),/Saved SQL/);
  assert.equal(await status.innerText(),"This tab only");
  await status.click();
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(async()=>[...(await indexedDB.databases())].length),0);
  await page.reload();
  await page.locator("#results td").first().waitFor();
  assert.equal(await page.locator("#examples option",{hasText:"Totals"}).count(),0);

  await page.click("#newMenu");
  await page.click("#newQuery");
  await page.fill("#sql","SELECT 10");
  await page.click("#saveQuery");
  await page.locator("#dialog").getByLabel("Name",{exact:true}).fill("Totals");
  await command(page,"Save");
  await settings(page);
  await command(page,"Turn on recovery");
  await page.locator(".browserState",{hasText:"Saved"}).waitFor();
  await command(page,"Done");
  assert.equal(await status.innerText(),"Recovery saved");
  await status.click();
  await command(page,"Choose new file");
  await page.locator(".fileState",{hasText:"Saved"}).waitFor();
  await command(page,"Done");
  const original=await page.evaluate(()=>{disk.denied=true;return disk.text;});
  await page.fill("#sql","SELECT 20");
  assert.match(await page.innerText("#context"),/Working edits/);
  assert.match(await status.innerText(),/File saving…/);
  await status.click();
  await command(page,"Save now");
  await page.locator(".fileState",{hasText:"Paused"}).waitFor();
  await command(page,"Done");
  await page.locator("#queryStatus",{hasText:"File paused · Recovery saved"}).waitFor();
  assert.equal(await page.evaluate(()=>disk.text),original);
  assert.equal(await page.evaluate(()=>disk.prompts),0);
  await page.close({runBeforeUnload:false});

  page=await fresh();
  await page.click("#reviewCopies");
  await command(page,"Review");
  await command(page,"Open without preview");
  await page.locator("#dialog").waitFor({state:"hidden"});
  assert.equal(await page.inputValue("#sql"),"SELECT 20");
  assert.equal(await page.innerText("#queryStatus"),"This tab only");
  await page.click("#compareQuery");
  assert.deepEqual(await page.locator(".sql-compare pre").allTextContents(),["SELECT 10","SELECT 20"]);
});

test("autosave is separate, requires review for replacement and stops on external edits", {timeout:90000}, async t=>{
  const fresh = await session(t);
  const page = await fresh();
  await start(page);
  await command(page,"Choose new file");
  await command(page,"Done");
  await page.locator("#saveStatus").waitFor();
  const draft = "SELECT amount FROM bronze.ledger WHERE amount > 10";
  await page.fill("#sql",draft);
  await page.waitForFunction(text=>disk.text.includes(text),draft);
  const saved = await page.evaluate(()=>disk.text);
  assert.doesNotMatch(saved,noSource);
  assert.equal(JSON.parse(saved).workspace.pipeline.steps[0].customSql,draft);
  assert.deepEqual(await records(page),[]);
  await settings(page);
  await command(page,"Turn off autosave");
  await command(page,"Done");
  await page.locator("#saveStatus").waitFor({state:"hidden"});
  const changed = draft+"0";
  await page.fill("#sql",changed);
  await settings(page);
  await command(page,"Use existing project");
  await page.getByRole("heading",{name:"Replace project file?"}).waitFor();
  assert.equal(await page.evaluate(()=>disk.text),saved);
  assert.equal(await page.evaluate(()=>disk.prompts),0);
  await command(page,"Replace and autosave");
  await command(page,"Done");
  await page.waitForFunction(text=>disk.text.includes(text),changed);
  assert.equal(await page.evaluate(()=>disk.prompts),1);

  await page.evaluate(()=>{disk.hold=true;});
  await page.fill("#sql",changed+"0");
  await page.click("#saveStatus");
  await command(page,"Save now");
  await page.waitForFunction(()=>disk.release!==undefined);
  await page.evaluate(()=>{disk.text="External edit";disk.release();});
  await page.waitForFunction(()=>disk.aborts===1);
  await page.getByText(/file changed outside this tab/i).waitFor();
  assert.equal(await page.locator("#dialog").getByRole("button",{name:"Save now",disabled:false}).count(),0);
  await command(page,"Done");
  await page.locator("#saveStatus",{hasText:"Save paused"}).waitFor();
  assert.equal(await page.evaluate(()=>disk.text),"External edit");
  assert.equal(await page.evaluate(()=>disk.prompts),1);
  assert.deepEqual(await records(page),[]);
});

test("recovery follows the first import and Clear workspace cancels a staged file write", {timeout:90000}, async t=>{
  const fresh = await session(t);
  const page = await fresh();
  await settings(page);
  await command(page,"Turn on recovery");
  await page.locator(".browserState",{hasText:"Saved"}).waitFor();
  await command(page,"Done");
  await importLedger(page);
  await page.locator("#saveStatus",{hasText:"Recovery on"}).click();
  await page.locator(".browserState",{hasText:"Saved"}).waitFor();
  const stored = await records(page);
  const projects = stored.filter(value=>typeof value==="string").map(value=>JSON.parse(value));
  assert.ok(projects.some(project=>project.sample));
  assert.ok(projects.some(project=>project.inputs[0]?.name==="ledger"));
  assert.doesNotMatch(JSON.stringify(stored),noSource);
  await page.evaluate(()=>{disk.hold=true;});
  await command(page,"Choose new file");
  await page.waitForFunction(()=>disk.release!==undefined);
  await command(page,"Done");
  await page.click("#project");
  await command(page,"Clear workspace");
  await command(page,"Clear workspace");
  assert.equal(await page.locator("#saveStatus").isVisible(),false);
  assert.equal(await page.inputValue("#sql"),"");
  await page.evaluate(()=>disk.release());
  await page.waitForFunction(()=>disk.aborts===1);
  assert.equal(await page.evaluate(()=>disk.writes),0);
  assert.deepEqual(await records(page),stored);
});

test("a remembered workspace keeps its name and can be forgotten independently of recovery and disk autosave",
  {timeout:90000},async t=>{
  const fresh=await session(t);
  const page=await fresh();
  await importLedger(page);
  await page.click("#project");
  await command(page,"Remember workspace");
  await page.fill("#recentName","On this device");
  await command(page,"Remember");
  await page.locator("#saveStatus",{hasText:"Remembered"}).waitFor();
  await page.click("#saveProject");
  await page.getByLabel("Project name",{exact:true}).fill("Budget");
  await command(page,"Autosave and recovery");
  await command(page,"Turn on recovery");
  await command(page,"Choose new file");
  await command(page,"Done");
  const draft="SELECT amount FROM bronze.ledger WHERE";
  await page.fill("#sql",draft);
  await page.waitForFunction(text=>disk.text.includes(text),draft);
  await page.click("#home");
  await page.locator(".recent-open strong",{hasText:"On this device"}).waitFor();
  const stored=await records(page);
  assert.doesNotMatch(JSON.stringify(stored),noSource);
  const project=JSON.parse(stored.find(item=>item.json).json);
  assert.equal(project.name,"On this device");
  assert.ok(JSON.stringify(project).includes(draft));
  assert.equal(JSON.parse(await page.evaluate(()=>disk.text)).name,"Budget");
  await command(page,"Forget On this device");
  await command(page,"Forget");
  await page.locator(".recent-list p").waitFor();
  await command(page,"Back to workspace");
  const next=draft+" id = '002'";
  await page.fill("#sql",next);
  await page.waitForFunction(text=>disk.text.includes(text),next);
  assert.equal(JSON.parse(await committedCopy(page,next)).name,"Budget");
});

test("recovery and local autosave preserve an organized workspace and both query versions",
  {timeout:90000},async t=>{
  const fresh=await session(t);
  let page=await fresh();
  await start(page);
  await command(page,"Turn on recovery");
  await command(page,"Choose new file");
  await command(page,"Done");
  await page.click("#workspaceNav");
  for (const [type,name] of [["Folder","December"],["Query","Balance"]]) {
    await page.click("#createObject");
    await page.locator("#objectKinds").getByRole("button",{name:type,exact:true}).click();
    await page.locator("#dialog").getByLabel("Name",{exact:true}).fill(name);
    await command(page,"Create");
  }
  const original="SELECT note FROM bronze.ledger", draft=original+" WHERE amount >";
  await page.fill("#sql",original);
  await page.click("#saveQuery");
  await page.fill("#sql",draft);
  await page.waitForFunction(text=>disk.text.includes(text),draft);
  for (const json of [await page.evaluate(()=>disk.text),await committedCopy(page,draft)]) {
    assert.doesNotMatch(json,noSource);
    const {version,workspace}=JSON.parse(json);
    assert.equal(version,10);
    assert.equal(workspace.organizer.folders[0].name,"December");
    assert.deepEqual(workspace.drafts[workspace.active],{
      title:"Balance",sql:draft,original,folder:workspace.organizer.current
    });
  }
  await page.close({runBeforeUnload:false});
  page=await fresh();
  await page.locator("#recoveryOffer").getByRole("button",{name:"Review copies"}).click();
  await command(page,"Review");
  await page.locator("#dialog input[type=file]").setInputFiles(ledger("replacement.csv","PRIVATE_FEB"));
  await command(page,"Open without preview");
  await page.locator("#dialog").waitFor({state:"hidden"});
  assert.equal(await page.inputValue("#sql"),draft);
  await page.click("#compareQuery");
  await command(page,"Restore saved SQL");
  assert.equal(await page.inputValue("#sql"),original);
  assert.equal(await page.locator("#results td").count(),0);
  await page.click("#run");
  await page.locator("#results").getByText("PRIVATE_FEB",{exact:true}).waitFor();
});
