const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {testPage}=require("./helpers/browser.cjs");
const {captureObjects}=require("../scripts/capture-objects.cjs");
const {versionItems,readArchive,changedSpan,describeSource}=require("../src/version-source.js");
const {objectIdentity}=require("../src/identity.js");

test("source versions use saved SQL, typed definitions and validated document fields only",()=>{
  const param={name:"period",type:"number",value:"PRIVATE"};
  const w={
    drafts:[{title:"Miles",folder:1,sql:"PRIVATE",original:"SELECT :period",originalParameters:[param],
      viz:{kind:"Bar",field:"PRIVATE"}},{title:"PRIVATE",sql:"PRIVATE",original:"PRIVATE"}],
    organizer:{folders:[{id:1,name:"Rides",parent:0}]},
    notebook:{name:"Notebook",active:0,cells:[{type:"sql",source:"SELECT :period",result:"PRIVATE"}],parameters:[param]},
    boards:{items:[{name:"Dashboard",source:"gold.rides",widgets:[],filters:[],rows:["PRIVATE"]}]},
    connections:["PRIVATE"]
  };
  const items=versionItems(w,objectIdentity());
  const file=JSON.stringify({format:"datavibes-source-v1",items});
  assert.doesNotMatch(file,/PRIVATE/);
  assert.deepEqual(readArchive(file),items);
  assert.equal(items.length,3);
  assert.equal(items.find(i=>i.type==="Query").folder,"Rides");
  const first=items[0];
  const read=(...items)=>readArchive(JSON.stringify({format:"datavibes-source-v1",items}));
  assert.throws(()=>read(first,first));
  assert.throws(()=>read({...first,id:"-".repeat(36)}));
  assert.throws(()=>read({...first,type:"Python"}));
  assert.throws(()=>read({...first,type:"Notebook",source:{name:"A",active:0,cells:[{type:"scala",source:"1"}]}}));
  assert.deepEqual(changedSpan("x\ny\nz","x\nz"),[[["x"],["y"],["z"]],[["x"],[],["z"]]]);
});

test("source versions preserve the chart and show when the saved query opens on Table",()=>{
  const sql="SELECT ride_id, miles FROM gold.rides";
  const viz={kind:"Line",field:"miles"};
  const query={title:"Distances",folder:0,sql,original:sql,viz};
  const identity=objectIdentity();
  const snapshot=()=>versionItems({drafts:[query]},identity)[0];
  const before=snapshot();
  assert.deepEqual(before.source.viz,viz);
  query.viz={...viz,table:true};
  const item=snapshot();
  const archive=()=>readArchive(JSON.stringify({format:"datavibes-source-v1",items:[item]}));
  const [after]=archive();
  assert.deepEqual(after.source.viz,query.viz);
  const changes=changedSpan(describeSource(before),describeSource(after));
  assert.match(changes[1][1].join("\n"),/\bTable\b/);
  for(const table of [null,1,"true",{}]){
    item.source.viz.table=table;
    assert.throws(archive,/Invalid workspace/);
  }
});

test("source history tracks Python edits by cell identity without restoring runtime state",()=>{
  const book={name:"Rides",active:2,cells:[{type:"text",source:"## Totals"},
    {type:"sql",source:"SELECT 91 AS miles"},{type:"python",source:"miles = sql_rows[0]['miles']"}]};
  const w={drafts:[],notebook:book},identity=objectIdentity();
  const before=versionItems(w,identity)[0];
  const cell=book.cells[2];
  cell.source+="\nmiles / 7";
  Object.assign(cell,{trusted:true,session:"PRIVATE_ID",table:["PRIVATE_ROW"],output:"PRIVATE_RESULT"});
  const after=versionItems(w,identity)[0];
  assert.deepEqual(after.cellIds,before.cellIds);
  assert.equal(after.source.active,0);
  assert.equal(after.source.cells[2].source,cell.source);
  assert.match(describeSource(after),/Cell 3 · PYTHON\nmiles =/);
  assert.deepEqual(changedSpan(describeSource(before),describeSource(after))[1][1],["miles / 7"]);
  assert.doesNotMatch(JSON.stringify(after),/PRIVATE|trusted/);
  const archive=item=>readArchive(JSON.stringify({format:"datavibes-source-v1",items:[item]}));
  const raw=structuredClone(after);
  Object.assign(raw.source.cells[2],{runOnOpen:true,token:"PRIVATE_KEY",output:"PRIVATE_ROWS"});
  assert.deepEqual(archive(raw),[after]);
  assert.throws(()=>archive({...raw,cellIds:[...raw.cellIds.slice(0,2),raw.id]}),/cell ID/);
  raw.source.cells[2].type="shell";
  assert.throws(()=>archive(raw),/workspace/);
});

async function setup(t){
  const page=await testPage(t,{acceptDownloads:true});
  const errors=[];
  page.setDefaultTimeout(18000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("Unexpected network request");});
  t.after(()=>assert.deepEqual(errors,[]));
  const open=async()=>{
    await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
    await page.locator("#lesson").waitFor();
  };
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const download=async name=>{
    const [file]=await Promise.all([page.waitForEvent("download"),command(name)]);
    return fs.readFileSync(await file.path());
  };
  const history=()=>page.click("#versionHistory");
  const close=()=>page.click("#close");
  const browse=()=>page.click("#workspaceNav");
  const select=name=>page.locator("#objectRows .object-open").filter({hasText:name}).first().click();
  return {page,dialog,open,command,close,download,history,browse,select};
}

test("compare two versions, copy one, preserve working tabs and explicitly reconnect after a project reopen",
  {timeout:120000},async t=>{
  const {page,dialog,open,command,close,download,history,browse,select}=await setup(t);
  await captureObjects({page,open,shot:async()=>{}});
  const source=dialog.getByLabel("Source version"),target=dialog.getByLabel("Compare with");
  await target.selectOption("0");
  await command("Download object");
  await command("Back");
  assert.equal(await target.inputValue(),"0");
  assert.equal(await source.inputValue(),"1");
  await command("Download object");
  const archive=readArchive((await download("Download version")).toString());
  assert.deepEqual(archive.map(i=>i.name),["Short rides"]);
  assert.doesNotMatch(archive[0].source.sql,/dv_value </);
  await select("Short rides");
  const draft="SELECT 1 AS n, 2 AS DRAFT_ONLY UNION ALL SELECT 3, 4";
  await page.fill("#sql",draft);
  await page.click("#run");
  await page.locator("#results").getByRole("button",{name:"Bar",exact:true}).click();
  await page.click("#compareQuery");
  await command("Restore saved SQL");
  await browse();
  await history();
  await command("Save version");
  await dialog.getByLabel("Version name").fill("Without a draft");
  await command("Save version");
  await command("Download version");
  assert.doesNotMatch((await download("Download version")).toString(),/DRAFT_ONLY/);
  await select("Short rides");
  await page.fill("#sql",draft);
  await browse();
  await history();
  await source.selectOption("2");
  await command("Changes");
  await command("Restore as copy");
  await command("Restore as copy");
  await select("Short rides copy");
  assert.doesNotMatch(await page.inputValue("#sql"),/dv_value </);
  const tab=name=>page.locator("#openTabs").getByTitle(name,{exact:true}).click();
  await tab("Short rides");
  assert.equal(await page.inputValue("#sql"),draft);
  await tab("Weekly miles");
  assert.match(await page.inputValue("#sql"),/accepted/);
  await browse();
  await page.click("#saveProject");
  const buffer=await download("Download project");
  const spec=JSON.parse(buffer);
  assert.ok(spec.workspace.identity.length>4);
  assert.doesNotMatch(buffer.toString(),/Without a draft|All accepted rides/);
  await page.reload();
  await page.locator("#lesson").waitFor();
  await page.click("#project");
  await command("Open project");
  await dialog.locator('input[accept=".json"]').setInputFiles({name:"weekly.json",mimeType:"application/json",buffer});
  await command("Review project");
  await command("Open and run");
  await dialog.waitFor({state:"hidden"});
  await history();
  assert.match(await dialog.innerText(),/Trash are off/);
  await command("Open history");
  await dialog.locator(".versionList button").first().click();
  await command("Reconnect");
  await command("Reconnect");
  await command("Manage");
  await command("Delete history");
  await command("Delete history");
  await command("Open history");
  await dialog.getByText("No versions saved in this browser.").waitFor();
  await close();
});

test("two source files compare offline without creating a history or changing the workspace",async t=>{
  const {page,dialog,open,command,close,history,browse}=await setup(t);
  const file=n=>{
    const source={title:"Distance",original:"SELECT "+n,sql:"SELECT "+n};
    const items=[{type:"Query",id:"98e5ce0a-5559-49b0-b20d-43b80fead011",folder:"",source}];
    const buffer=Buffer.from(JSON.stringify({format:"datavibes-source-v1",items}));
    return {name:n+".version.json",buffer,mimeType:"application/json"};
  };
  await open();
  await browse();
  await history();
  await command("Import version");
  await dialog.locator('input[type="file"]').setInputFiles([file(91),file(36)]);
  await command("Review version");
  await command("Changes");
  const lines=dialog.locator(".versionPair mark");
  assert.deepEqual(await lines.allTextContents(),["− SELECT 91\n","+ SELECT 36\n"]);
  await dialog.getByLabel("Compare with").selectOption("0");
  await dialog.getByLabel("Source version").selectOption("1");
  assert.deepEqual(await lines.allTextContents(),["− SELECT 36\n","+ SELECT 91\n"]);
  await close();
  assert.ok(!(await page.evaluate(async()=>(await indexedDB.databases()).some(db=>db.name==="datavibes-versions"))));
  assert.equal(await page.locator("#objectRows .object-open").filter({hasText:"Distance"}).count(),0);
});

test("near capacity the newest deletion stays in Trash and Back keeps the selected source",
  {timeout:120000},async t=>{
  const {page,dialog,open,command,close,history,browse}=await setup(t);
  await open();
  await browse();
  const databases=()=>page.evaluate(async()=>(await indexedDB.databases()).map(x=>x.name));
  await history();
  assert.ok(!(await databases()).includes("datavibes-versions"));
  await command("Turn on history");
  await command("Turn on");
  const save=async i=>{
    await command("Save version");
    await dialog.getByLabel("Version name").fill("Checkpoint "+i);
    await command("Save version");
    await dialog.getByRole("button",{name:"Manage"}).waitFor();
  };
  await save(1);
  await command("Manage");
  await command("Disconnect");

  // Fill the middle of the history through the real store in this offline
  // origin. Reconnect to the resulting revision before the last UI save.
  const script=require("esbuild").buildSync({
    entryPoints:[path.resolve(__dirname,"../src/version-store.js")],
    bundle:true,write:false,format:"iife",globalName:"historyStore"
  }).outputFiles[0].text;
  await page.evaluate(script);
  const counts=through=>page.evaluate(async n=>{
    const [entry]=await historyStore.listHistories();
    let record=await historyStore.getHistory(entry.key);
    for(let i=2;i<=n;i++){
      record=await historyStore.saveVersion(record,{
        label:"Checkpoint "+i,pinned:true,items:record.versions[0].items
      });
    }
    const {versions}=await historyStore.getHistory(entry.key);
    return [versions.length,versions.filter(v=>v.pinned).length,versions[0].label];
  },through);
  assert.deepEqual(await counts(23),[24,23,"Checkpoint 23"]);
  await command("Open history");
  await dialog.locator(".versionList button").first().click();
  await command("Reconnect");
  await command("Reconnect");
  await save(24);
  assert.deepEqual(await counts(0),[25,24,"Checkpoint 24"]);
  await close();
  await page.click("#createObject");
  await page.locator("#objectBrowser").getByRole("button",{name:"Query",exact:true}).click();
  await dialog.getByLabel("Name",{exact:true}).fill("Keep me");
  await command("Create");
  await page.fill("#sql","SELECT 17");
  await page.click("#saveQuery");
  await browse();
  await page.getByRole("button",{name:"Actions for Keep me"}).click();
  await page.locator("#objectBrowser").getByRole("button",{name:"Delete",exact:true}).click();
  await command("Delete");
  await history();
  await command("Trash");
  assert.equal(await dialog.getByRole("button",{name:"Remove version"}).count(),0);
  assert.equal(await dialog.getByRole("button",{name:"Download version"}).count(),0);
  await command("Restore as copy");
  await command("Back");
  assert.equal(await dialog.getByRole("button",{name:"Trash"}).getAttribute("aria-pressed"),"true");
  assert.match(await dialog.locator(".versionPair").innerText(),/SELECT 17/);
});
