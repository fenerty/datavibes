const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {pathToFileURL}=require("node:url");
const path=require("node:path");
const {launch}=require("../cli/runner.cjs");
const {projectDocument,examples}=require("../src/project.js");
const {objectIdentity}=require("../src/identity.js");
const {versionItems}=require("../src/version-source.js");
const {workflowSources}=require("../src/workflow-model.js");

async function demo(){
  const project=examples();
  const catalog=project.sources.map(s=>({layer:"bronze",name:s.name,
    columns:["ride_id","weekday","miles"].map(c=>[c,"VARCHAR"])}));
  const workspace={panel:"lineage",selected:"silver.rides",chart:null,pipeline:null,others:[],
    drafts:[{folder:0,title:"Saved rides",original:"SELECT sum(dv_value) FROM rides",originalQuerySchema:"silver",
      sql:"SELECT 'UNSAVED'",querySchema:"bronze"}],active:0,
    notebook:{name:"Rides",active:0,cells:[{type:"sql",source:"SELECT dv_value FROM silver.rides"},{type:"python",source:"print(42)"}]},
    organizer:{current:0,folders:[],notebooks:[]}};
  const identity=objectIdentity();
  identity.enable();
  const [source]=await workflowSources({project,catalog,items:versionItems(workspace,identity)});
  const task={name:"Count rides",kind:"query",target:source.target,revision:source.revision,id:crypto.randomUUID()};
  const job={name:"Distance check",tasks:[task],id:crypto.randomUUID()};
  const previous={name:"Monthly trips",kind:"sql",status:"succeeded",startedAt:1700000000000,
    durationMs:16,id:crypto.randomUUID(),trigger:"Workspace",
    tasks:[{name:"Last month",kind:"query",status:"succeeded",durationMs:16,reads:["silver.rides"],revision:"a".repeat(64)}]};
  project.jobs={checks:[{name:"Nonnegative",sql:"SELECT min(dv_value)>=0 FROM silver.rides"}],runs:[previous],workflows:[job]};
  return projectDocument(project,catalog,identity.stamp(workspace)).json;
}

test("lineage separates current SQL impact from recorded task references, preserving the original draft", {timeout:90000},async t=>{
  const browser=await launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("Network");});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  const dialog=page.locator("#dialog");
  const cmd=name=>dialog.getByRole("button",{name,exact:true}).click();
  await page.locator("#lesson").waitFor();
  await page.click("#project");
  await cmd("Open project");
  await dialog.locator('input[accept=".json"]').setInputFiles({name:"rides.json",mimeType:"application/json",buffer:Buffer.from(await demo())});
  await cmd("Review project");
  await cmd("Open and run");
  await dialog.waitFor({state:"hidden"});
  await page.locator("#catalogTrace").selectOption("dv_value");
  await page.evaluate(()=>{
    window.calls=[];
    const send=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(message,...args){window.calls.push(message.op);return send.call(this,message,...args);};
  });
  const section=page.locator("#catalogContent");
  const tap=name=>section.getByRole("button",{name,exact:true}).press("Enter");
  await tap("Find workspace uses");
  await tap("1 query");
  assert.deepEqual(await page.evaluate(()=>window.calls),["impact"]);
  assert.match(await section.innerText(),/1 Python cell cannot be traced/);
  for(const label of ["Rides · Cell 1","Nonnegative","Distance check / Count rides"])
    assert.equal(await section.locator(".impactLink",{hasText:label}).count(),1);
  await page.keyboard.press("Enter");
  assert.equal(await dialog.locator("pre").innerText(),"SELECT sum(dv_value) FROM rides");
  assert.match(await dialog.innerText(),/Query schema · silver/);
  await cmd("Open copy in editor");
  assert.equal(await page.inputValue("#querySchema"),"silver");
  assert.doesNotMatch(await page.inputValue("#sql"),/UNSAVED/);
  await page.click("#catalogReturn");
  await tap("Find workspace uses");
  await tap("1 query");
  await page.keyboard.press("Enter");
  await cmd("Open copy in editor");
  await page.fill("#sql","SELECT 123");
  await page.click("#saveProject");
  const [file]=await Promise.all([page.waitForEvent("download"),cmd("Download project")]);
  const {workspace}=JSON.parse(fs.readFileSync(await file.path(),"utf8"));
  assert.deepEqual(workspace.drafts.map(d=>d.sql),["SELECT 'UNSAVED'","SELECT sum(dv_value) FROM rides","SELECT 123"]);
  assert.deepEqual(workspace.drafts.map(d=>d.querySchema),["bronze","silver","silver"]);
  await page.click("#catalogReturn");
  await tap("1 run reference");
  const past=section.locator(".impactLink",{hasText:"Last month"});
  assert.match(await past.innerText(),/Revision a{10}/);
  await past.click();
  await page.locator("#jobs").waitFor();
  assert.match(await page.locator("#jobs").innerText(),/Last month/);
  await page.click("#catalogReturn");
  await page.locator(".catalogFlow button",{hasText:"bronze.rides_a"}).first().click();
  assert.match(await page.locator(".lineageTrail").innerText(),/silver\.rides\.dv_value/);
  await page.locator(".lineageTrail button").first().click();
  assert.equal(await page.locator("#catalogTrace").inputValue(),"dv_value");
  await page.setViewportSize({width:375,height:740});
  await page.emulateMedia({colorScheme:"dark"});
  await tap("Find workspace uses");
  await tap("1 job task");
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.keyboard.press("Enter");
  await page.locator("#jobs").waitFor();
  assert.match(await page.locator("#jobs").innerText(),/Count rides/);
  assert.equal(await page.locator("#jobs .wfSource .jobHint").textContent(),"Query schema · silver");
  assert.deepEqual(errors,[]);
});
