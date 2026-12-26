const test=require("node:test");
const assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url");
const path=require("node:path");
const fs=require("node:fs");
const {chromium}=require("playwright");
const {compareValues,delimited}=require("../src/result-values.js");
const {objectIdentity}=require("../src/identity.js");
const {projectDocument,parseRecipe}=require("../src/project.js");

test("object identity follows a renamed notebook after changing tabs, malformed IDs fail closed",()=>{
  const book=name=>({name,cells:[{type:"sql",source:"select 1",viz:{kind:"Line",field:"a"}}],active:0});
  const w={drafts:[{title:"draft",sql:"",original:""}],notebook:book("Alpha"),
    organizer:{folders:[],current:0,notebooks:[book("Beta")]},selected:"",active:0,others:[],pipeline:null,chart:null,panel:"notebook"};
  const ids=objectIdentity();
  ids.enable();
  const before=ids.id(w.notebook);
  const {spec}=projectDocument({sources:[],views:[]},[],ids.stamp(w));
  assert.equal(spec.version,15);
  const next=spec.workspace;
  ids.reset(next);
  [next.notebook,next.organizer.notebooks[0]]=[next.organizer.notebooks[0],next.notebook];
  next.organizer.notebooks[0].name="Gamma";
  assert.equal(ids.stamp(next).identity[2],before);
  assert.equal(next.notebook.cells[0].viz.kind,"Line");
  next.identity[1]=before;
  assert.throws(()=>parseRecipe(JSON.stringify(spec)),/workspace/);
});

test("numeric preview sorting and spreadsheet safety preserve the displayed digits",()=>{
  assert.equal(compareValues("9007199254740992","9007199254740993","BIGINT"),-1);
  assert.equal(compareValues("-9007199254740992.2","-9007199254740992.3","DECIMAL(19,1)"),1);
  assert.equal(delimited([[null,'a,"b',' =cmd','-3.14','+456']]),`NULL,"a,""b",' =cmd,-3.14,'+456`);
});

test("editor preserves earlier results after a failed statement, reuses a view and exports scoped preview", {timeout:90000},async t=>{
  const browser=await chromium.launch({chromiumSandbox:true,headless:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  const editor=page.locator("#sql"), pane=page.locator("#results");
  const run=async sql=>{
    await editor.fill(sql);
    await page.click("#run");
    await page.locator("#run:not(.stop)").waitFor();
  };
  await run("SELECT 'a;b';\nSELECT 91 AS miles;\nSELECT bad FROM silver.rides; SELECT 0");
  assert.equal(await page.locator("#statementTabs button").count(),3,await page.locator("#editor").innerText()+errors);
  assert.match(await pane.innerText(),/LINE 3.*bad/i);
  assert.equal(await page.innerText("#run"),"Run");
  await page.getByRole("button",{name:"Result 2",exact:true}).click();
  assert.equal(await pane.locator("td").innerText(),"91");
  await page.click("#nameResult");
  await page.locator("#dialog").getByRole("button",{name:"Create view"}).click();
  await page.locator("#dialog").waitFor({state:"hidden"});
  await run("SELECT miles FROM session.my_result");
  assert.equal(await pane.locator("td").innerText(),"91");
  await run("SELECT ride_id, dv_value AS miles FROM silver.rides WHERE dv_status='accepted'");
  await pane.locator("th button").last().click();
  const values=await pane.locator("tbody td:last-child").allTextContents();
  assert.deepEqual(values.map(Number),values.map(Number).sort((a,b)=>a-b));
  await pane.getByRole("button",{name:"Line",exact:true}).click();
  await pane.locator(".previewLine svg").waitFor();
  await pane.getByRole("button",{name:"Table",exact:true}).click();
  await pane.locator("td").first().click();
  await page.keyboard.press("Shift+ArrowRight");
  assert.equal(await pane.locator(".picked").count(),2);
  await pane.getByLabel("Filter column").selectOption("0");
  await pane.getByLabel("Search preview").fill("003");
  assert.equal(await pane.locator("tbody tr").count(),1);
  const [file]=await Promise.all([page.waitForEvent("download"),pane.getByRole("button",{name:"CSV"}).click()]);
  assert.match(fs.readFileSync(await file.path(),"utf8"),/^ride_id,miles\r\n003,13(\.0+)?$/);
  await run("SELECT 1; DROP TABLE invalid");
  assert.equal(await pane.locator("td").count(),0);
  assert.equal(await page.locator("#statementTabs button").count(),0);
  assert.deepEqual(errors,[]);
});
