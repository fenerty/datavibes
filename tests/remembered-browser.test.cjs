const test=require("node:test");
const {startCycling}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {setTimeout:wait}=require("node:timers/promises");
const {chromium}=require("playwright");

const app=path.resolve(__dirname,"../dist/datavibes.html");
const url="https://datavibes.apf.fyi/app/";
const ledger="id,amount,note\n001,22,PRIVATE_JAN\n";
const command=(page,name)=>page.locator("#dialog").getByRole("button",{name,exact:true}).click();
const remembered=page=>page.locator("#saveStatus").filter({hasText:"Remembered"}).waitFor();
const reconnect=page=>page.getByRole("heading",{name:"Reconnect workspace",exact:true}).waitFor();

// Real, structured-cloneable handles in an isolated browser store. Substitute
// only the native pickers and permission responses, never the app database.
function pickers(address) {
  if (location.href!==address) return;
  const events=window.activity={picks:0,prompts:[],reads:[],queries:0};
  const getFile=FileSystemFileHandle.prototype.getFile;
  FileSystemFileHandle.prototype.getFile=function(){
    events.reads.push(this.name);
    return getFile.call(this);
  };
  FileSystemHandle.prototype.queryPermission=async()=>sessionStorage.testGrant || "granted";
  FileSystemHandle.prototype.requestPermission=async function(options){
    events.prompts.push([this.name,options.mode,navigator.userActivation.isActive]);
    return sessionStorage.testGrant=window.renewal || "granted";
  };
  window.showOpenFilePicker=async()=>{
    events.picks++;
    const root=await navigator.storage.getDirectory();
    return [await root.getFileHandle(window.pick || "ledger.csv")];
  };
  window.showDirectoryPicker=async({mode})=>{
    if (mode!=="read") throw Error("Unexpected write request");
    events.picks++;
    const root=await navigator.storage.getDirectory();
    return root.getDirectoryHandle("Exports");
  };
  const send=Worker.prototype.postMessage;
  Worker.prototype.postMessage=function(message,...args) {
    if (message.op==="run" || message.op==="dashboard") events.queries++;
    return send.call(this,message,...args);
  };
}

async function session(t,address=url) {
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  const context=await browser.newContext({serviceWorkers:"block"});
  const errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  await context.addInitScript(pickers,address);
  context.setDefaultTimeout(15000);
  context.on("page",tab=>tab.on("pageerror",error=>errors.push(error.message)));
  await context.route(/^https?:/,route=>{
    if (route.request().url()===address && route.request().method()==="GET")
      return route.fulfill({path:app,contentType:"text/html; charset=utf-8"});
    errors.push("Unexpected network request");
    return route.abort();
  });
  const page=await context.newPage();
  await page.goto(address);
  await context.setOffline(true);
  await startCycling(page);
  assert.deepEqual(await page.evaluate(()=>indexedDB.databases()),[]);
  return page;
}

async function write(page,files,folder=false) {
  await page.evaluate(async({files,folder})=>{
    const root=await navigator.storage.getDirectory();
    const dir=folder?await root.getDirectoryHandle("Exports",{create:true}):root;
    for (const [name,text] of Object.entries(files)) {
      const file=await dir.getFileHandle(name,{create:true});
      const stream=await file.createWritable();
      await stream.write(text);
      await stream.close();
    }
  },{files,folder});
}

async function importLedger(page) {
  await write(page,{"ledger.csv":ledger});
  await page.click("#import");
  // Use the file the picker will return, including its actual lastModified.
  await page.locator("#dialog input[type=file]").evaluate(async input=>{
    const directory=await navigator.storage.getDirectory();
    const handle=await directory.getFileHandle("ledger.csv");
    const transfer=new DataTransfer();
    transfer.items.add(await handle.getFile());
    input.files=transfer.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
  });
  await command(page,"Import tables");
  await page.locator("#results").getByText("PRIVATE_JAN",{exact:true}).waitFor();
}

async function settings(page) {
  await page.click("#project");
  await command(page,"Remember workspace");
  await page.fill("#recentName","Monthly review");
  assert.ok(!await page.isChecked("#rememberConnections"));
}

async function link(page,folder=false) {
  await settings(page);
  await page.check("#resumeStartup");
  await page.check("#rememberConnections");
  if (!folder) {
    await command(page,"Link file");
    await page.getByRole("button",{name:"Linked",exact:true}).waitFor();
  }
  await command(page,"Remember");
  await remembered(page);
}

// Read committed app records inside the page, keeping the handles in their origin.
async function entries(page) {
  return page.evaluate(async()=>{
    const read=request=>new Promise((resolve,reject)=>{
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    const db=await read(indexedDB.open("datavibes-recent"));
    try {
      const items=await read(db.transaction("projects").objectStore("projects").getAll());
      return items.map(({json,session,connections})=>({json,session,
        files:connections?.files.map(f=>f.handle.name)??[],
        folder:connections?.folder?.name??null}));
    } finally {db.close();}
  });
}

async function committed(page,check) {
  for (let i=0;i<80;i++) {
    const [entry]=await entries(page);
    if (entry && check(entry)) return entry;
    await wait(100);
  }
  assert.fail("The remembered workspace did not commit the expected changes");
}

test("remembering a workspace restores open documents, working SQL and carets without running cells or drafts",
  {timeout:90000},async t=>{
  const page=await session(t);
  await importLedger(page);
  await page.click("#notebook");
  await page.fill("#notebookName","Ledger checks");
  await page.keyboard.press("Enter");
  const cell=page.locator(".nb-cell textarea");
  await cell.fill("SELECT amount FROM bronze.ledger");
  await cell.press("Control+Enter");
  await page.locator(".nb-result td").waitFor();
  await cell.evaluate(el=>el.setSelectionRange(7,13));
  await page.click("#newMenu");
  await page.click("#newQuery");
  const editor=page.locator("#sql");
  await editor.fill("SELECT id FROM bronze.ledger");
  await page.click("#saveQuery");
  await page.locator("#dialog").getByLabel("Name",{exact:true}).fill("Ledger query");
  await command(page,"Save");
  const tabs=()=>page.locator("#openTabs .item-select").evaluateAll(items=>items.map(i=>i.title));
  const before=await tabs();
  await link(page);
  const draft="SELECT id FROM bronze.ledger WHERE";
  // Observe the status in the input event itself, before the debounce delay.
  await editor.evaluate(el=>el.addEventListener("input",()=>{
    window.editStatus=document.querySelector("#localStatus").textContent;
    window.queryStatusText=document.querySelector("#queryStatus").innerText;
  },{once:true}));
  await editor.fill(draft);
  assert.match(await page.evaluate(()=>window.editStatus),/Workspace saving…/);
  assert.match(await page.evaluate(()=>window.queryStatusText),/Browser saving…/);
  await editor.evaluate(el=>el.setSelectionRange(7,9));
  const stored=await committed(page,entry=>entry.json.includes(draft) &&
    JSON.parse(entry.session).queries.some(q=>q[1]===7 && q[2]===9));
  assert.deepEqual(stored.files,["ledger.csv"]);
  await page.locator("#localStatus",{hasText:"Workspace saved"}).waitFor();
  assert.match(await page.innerText("#queryStatus"),/Browser saved/);
  assert.doesNotMatch(stored.json+stored.session,/PRIVATE_JAN|ledger\.csv|"(?:rows|results|handle)"/);
  await page.reload();
  await remembered(page);
  assert.equal(await editor.inputValue(),draft);
  assert.deepEqual(await tabs(),before);
  assert.deepEqual(await editor.evaluate(el=>[el.selectionStart,el.selectionEnd]),[7,9]);
  await page.locator("#openTabs").getByTitle("Ledger checks").click();
  assert.deepEqual(await cell.evaluate(el=>[el.selectionStart,el.selectionEnd]),[7,13]);
  assert.equal(await page.locator(".nb-result td,#results td").count(),0);
  assert.deepEqual(await page.evaluate(()=>activity),{picks:0,prompts:[],reads:["ledger.csv"],queries:0});
  await page.click("#saveProject");
  const [download]=await Promise.all([page.waitForEvent("download"),command(page,"Download project")]);
  const project=fs.readFileSync(await download.path(),"utf8");
  assert.doesNotMatch(project,/PRIVATE_JAN|ledger\.csv|"(?:session|connections|selectionStart|tabs|handle)"\s*:/);
  await cell.press("Control+Enter");
  assert.equal(await page.locator(".nb-result td").innerText(),"22");
});

test("a shared hosting origin remembers only definitions and asks for files on each open",
  {timeout:60000},async t=>{
  const page=await session(t,"https://apf.fyi/datavibes/app/");
  await importLedger(page);
  await settings(page);
  assert.ok(await page.isDisabled("#rememberConnections"));
  await page.uncheck("#resumeStartup");
  await command(page,"Remember");
  await remembered(page);
  assert.deepEqual((await entries(page))[0].files,[]);
  await page.reload();
  await page.click(".recent-row .recent-open");
  await reconnect(page);
  assert.deepEqual(await page.evaluate(()=>activity.reads),[]);
  await page.locator('#dialog input[accept=".csv"]').setInputFiles({
    name:"ledger.csv",mimeType:"text/csv",buffer:Buffer.from(ledger)
  });
  await command(page,"Open workspace");
  await remembered(page);
  assert.equal(await page.evaluate(()=>activity.picks),0);
  await page.click("#home");
  await page.click(".forget-workspace");
  await command(page,"Forget");
  await page.locator("#recentList").getByText(/Choose Project .* Remember workspace/).waitFor();
  assert.deepEqual(await entries(page),[]);
  await page.reload();
  await page.locator("#homePanel").waitFor();
  assert.ok(await page.isHidden("#saveStatus"));
});

test("a remembered connection needs explicit header review before saving its new mapping",
  {timeout:60000},async t=>{
  const page=await session(t);
  await importLedger(page);
  await link(page);
  await write(page,{"ledger.csv":"id,value,note\n002,34,PRIVATE_NEXT\n"});
  await page.reload();
  await reconnect(page);
  await command(page,"Open workspace");
  const field=page.getByLabel(/File field for amount/);
  await field.waitFor();
  assert.equal(await field.inputValue(),"");
  assert.ok(!JSON.parse((await entries(page))[0].json).inputs[0].renames);
  await field.selectOption("value");
  await command(page,"Open workspace");
  await remembered(page);
  const saved=await committed(page,e=>JSON.parse(e.json).inputs[0].renames);
  assert.deepEqual(JSON.parse(saved.json).inputs[0].renames,[["amount","value"]]);
  assert.doesNotMatch(saved.json,/PRIVATE_NEXT/);
  await page.reload();
  await remembered(page);
  assert.equal(await page.locator("#dialog:visible").count(),0);
});

test("a stale tab keeps its edits locally and can reopen the newer draft from Home",
  {timeout:90000},async t=>{
  const first=await session(t);
  await importLedger(first);
  await first.click("#newMenu");
  await first.click("#newQuery");
  const initial="SELECT id FROM bronze.ledger";
  await first.fill("#sql",initial);
  await link(first);
  const second=await first.context().newPage();
  await second.goto(url);
  await remembered(second);
  assert.equal(await second.inputValue("#sql"),initial);

  const latest="SELECT amount FROM bronze.ledger";
  await first.fill("#sql",latest);
  const saved=await committed(first,entry=>entry.json.includes(latest));
  const local="SELECT note FROM bronze.ledger";
  await second.fill("#sql",local);
  await second.locator("#saveStatus").filter({hasText:"Save paused"}).waitFor();
  assert.equal(await second.inputValue("#sql"),local);
  assert.deepEqual(await entries(second),[saved]);
  await second.click("#saveStatus");
  await second.locator("#error").filter({hasText:/another tab.*Download your edits/}).waitFor();
  await command(second,"Cancel");

  await second.click("#home");
  const row=second.locator(".recent-open").filter({hasText:"Monthly review"});
  await row.waitFor();
  assert.equal(await row.getByText("Open",{exact:true}).count(),0);
  await row.click();
  assert.equal(await second.inputValue("#sql"),local);
  await command(second,"Open workspace");
  await remembered(second);
  assert.equal(await second.inputValue("#sql"),latest);
  assert.equal(await second.evaluate(()=>activity.queries),0);
  const next=latest+" WHERE id IS NOT NULL";
  await second.fill("#sql",next);
  await committed(second,entry=>entry.json.includes(next));
});

test("a duplicate name cannot replace another remembered workspace",
  {timeout:60000},async t=>{
  const page=await session(t);
  await importLedger(page);
  await settings(page);
  await command(page,"Remember");
  await remembered(page);
  const original=await entries(page);
  await page.reload();
  await startCycling(page);
  await page.click("#project");
  await command(page,"Remember workspace");
  await page.fill("#recentName","MONTHLY REVIEW");
  await command(page,"Remember");
  await page.locator("#error").filter({hasText:/already has this name/}).waitFor();
  assert.deepEqual(await entries(page),original);
  await page.fill("#recentName","Cycling review");
  await command(page,"Remember");
  await remembered(page);
  await page.click("#home");
  await page.locator(".recent-open").filter({hasText:"Cycling review"}).waitFor();
  const names=await page.locator(".recent-open strong").allTextContents();
  assert.deepEqual(names.sort(),["Cycling review","Monthly review"]);
});

test("linking requires the imported file and disabling connections and tabs drops handles and positions",
  {timeout:60000},async t=>{
  const page=await session(t);
  await importLedger(page);
  await write(page,{"other.csv":ledger});
  await settings(page);
  assert.ok(!await page.isChecked("#resumeStartup"));
  await page.check("#rememberConnections");
  await page.evaluate(()=>window.pick="other.csv");
  await command(page,"Link file");
  await page.locator("#error").filter({hasText:/unmodified file/}).waitFor();
  await command(page,"Remember");
  await page.locator("#error").filter({hasText:"Link the file for bronze.ledger"}).waitFor();
  await command(page,"Cancel");
  assert.deepEqual(await page.evaluate(()=>indexedDB.databases()),[]);

  await page.evaluate(()=>window.pick="ledger.csv");
  await link(page);
  await page.click("#saveStatus");
  assert.ok(await page.isChecked("#rememberConnections"));
  await page.uncheck("#rememberConnections");
  await page.uncheck("#rememberTabs");
  await command(page,"Save preferences");
  await page.locator("#dialog").waitFor({state:"hidden"});
  const [saved]=await entries(page);
  assert.deepEqual(saved.files,[]);
  assert.deepEqual(JSON.parse(saved.session),{});
  await page.reload();
  await reconnect(page);
  assert.deepEqual(await page.evaluate(()=>activity),{picks:0,prompts:[],reads:[],queries:0});
});

test("a remembered file requires user action after revoked access, replacement or deletion",
  {timeout:90000},async t=>{
  const page=await session(t);
  await importLedger(page);
  await link(page);
  await page.evaluate(()=>sessionStorage.testGrant="prompt");
  await page.reload();
  await reconnect(page);
  assert.deepEqual(await page.evaluate(()=>activity),{picks:0,prompts:[],reads:[],queries:0});
  await page.evaluate(()=>window.renewal="denied");
  await command(page,"Allow access");
  await page.locator("#error:visible").waitFor();
  assert.deepEqual(await page.evaluate(()=>activity.reads),[]);
  await page.evaluate(()=>window.renewal="granted");
  await command(page,"Allow access");
  await page.locator(".repair-connections").getByText(/ledger\.csv/).waitFor();
  assert.deepEqual(await page.evaluate(()=>activity.prompts),[["ledger.csv","read",true],["ledger.csv","read",true]]);
  await command(page,"Open workspace");
  await remembered(page);

  await write(page,{"ledger.csv":"id,amount,note\n002,123,PRIVATE_FEB\n"});
  await page.reload();
  await reconnect(page);
  assert.match(await page.locator(".repair-connections").innerText(),/File changed/);
  await command(page,"Open workspace");
  await remembered(page);
  await page.click("#run");
  await page.locator("#results").getByText("PRIVATE_FEB",{exact:true}).waitFor();

  await page.evaluate(async()=>{await (await navigator.storage.getDirectory()).removeEntry("ledger.csv");});
  await write(page,{"replacement.csv":"id,amount,note\n003,55,PRIVATE_MAR\n"});
  await page.reload();
  await reconnect(page);
  await page.evaluate(()=>window.pick="replacement.csv");
  await command(page,"Choose file");
  await page.locator(".repair-connections").getByText(/replacement\.csv/).waitFor();
  await command(page,"Open workspace");
  await remembered(page);
  const repaired=await committed(page,entry=>entry.files.includes("replacement.csv"));
  assert.deepEqual(repaired.files,["replacement.csv"]);
  await page.click("#run");
  await page.locator("#results").getByText("PRIVATE_MAR",{exact:true}).waitFor();
});

test("reconnecting cannot open a previous file during a slow replacement or after an invalid pick",
  {timeout:60000},async t=>{
  const page=await session(t);
  await importLedger(page);
  await link(page);
  await write(page,{
    "ledger.csv":"id,amount,note\n002,123,PRIVATE_FEB\n",
    "replacement.csv":"id,amount,note\n003,55,PRIVATE_MAR\n",
    "empty.csv":""
  });
  await page.reload();
  await reconnect(page);
  const input=page.locator("#input-ledger");
  assert.match(await input.innerText(),/File changed.*ledger\.csv/);
  // Delay just the next file read, leaving the native handle and IDB intact.
  await page.evaluate(()=>{
    window.pick="replacement.csv";
    const getFile=FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile=async function(){
      FileSystemFileHandle.prototype.getFile=getFile;
      await new Promise(resolve=>{window.releaseRead=resolve;});
      return getFile.call(this);
    };
  });
  await command(page,"Choose file");
  await page.waitForFunction(()=>typeof window.releaseRead==="function");
  await command(page,"Open workspace");
  await page.locator("#error").filter({hasText:"Wait for the file to finish loading."}).waitFor();
  await page.evaluate(()=>window.releaseRead());
  await input.filter({hasText:"replacement.csv"}).waitFor();

  await page.evaluate(()=>window.pick="empty.csv");
  await command(page,"Choose file");
  await page.locator("#error").filter({hasText:"nonempty CSV"}).waitFor();
  assert.doesNotMatch(await input.innerText(),/\.csv/i);
  await command(page,"Open workspace");
  await page.locator("#error").filter({hasText:"Reconnect bronze.ledger"}).waitFor();
  assert.deepEqual((await entries(page))[0].files,["ledger.csv"]);
  await page.evaluate(()=>window.pick="replacement.csv");
  await command(page,"Choose file");
  await input.filter({hasText:"replacement.csv"}).waitFor();
  await command(page,"Open workspace");
  await remembered(page);
  await page.click("#run");
  await page.locator("#results").getByText("PRIVATE_MAR",{exact:true}).waitFor();
});

test("a linked folder opens quietly when unchanged and reviews new matching files before applying",
  {timeout:90000},async t=>{
  const page=await session(t);
  await write(page,{
    "rides-01.csv":"ride_id,miles\n001,30\n002,25\n003,13\n",
    "rides-02.csv":"ride_id,miles\n003,13\n004,10\n005,13\n"
  },true);
  await page.click("#project");
  await command(page,"Connect folder");
  await command(page,"Choose folder");
  await command(page,"Review files");
  await page.locator(".folderReview").getByText("5 kept",{exact:true}).waitFor();
  await command(page,"Connect folder");
  await page.locator("#dialog").waitFor({state:"hidden"});
  await link(page,true);
  assert.equal((await entries(page))[0].folder,"Exports");
  await page.reload();
  await remembered(page);
  assert.equal(await page.evaluate(()=>activity.prompts.length+activity.picks),0);
  assert.equal(await page.locator("#results td").count(),0);

  await write(page,{"rides-03.csv":"ride_id,miles\n005,13\n006,20\n007,11\n"},true);
  await page.reload();
  await page.locator(".folderReview").getByText("7 kept",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>activity.prompts.length+activity.picks),0);
  // Before accepting the new manifest, simulate an expired browser grant.
  await page.evaluate(()=>sessionStorage.testGrant="prompt");
  await page.reload();
  await reconnect(page);
  assert.deepEqual(await page.evaluate(()=>activity),{picks:0,prompts:[],reads:[],queries:0});
  await page.evaluate(()=>window.renewal="denied");
  await command(page,"Allow folder access");
  await page.locator("#error:visible").waitFor();
  assert.deepEqual(await page.evaluate(()=>activity.reads),[]);
  await page.evaluate(()=>window.renewal="granted");
  await command(page,"Allow folder access");
  await page.locator(".repair-connections").getByText(/Selected folder/).waitFor();
  assert.deepEqual(await page.evaluate(()=>activity.prompts),[["Exports","read",true],["Exports","read",true]]);
  await command(page,"Open workspace");
  await page.locator(".folderReview").getByText("7 kept",{exact:true}).waitFor();
  await command(page,"Open workspace");
  await remembered(page);
  await page.click("#run");
  await page.locator("#results tbody tr").first().waitFor();
  assert.equal(await page.locator("#results tbody tr").count(),7);
});

test("reconnect and refresh bind same-named orders to their own files and release only the replaced link",
  {timeout:90000},async t=>{
  const page=await session(t);
  const dialog=page.locator("#dialog");
  const layers=["bronze","sales"];
  const sql="SELECT a.amount,b.amount,(SELECT count(*) FROM silver.orders) FROM bronze.orders a CROSS JOIN sales.orders b";
  const project={
    version:47,name:"Orders",sample:false,schemas:[...layers,"silver","gold"],
    annotations:[{table:"bronze.orders",column:"id",expectations:[{type:"not_null",blockRefresh:true}]}],
    inputs:layers.map(layer=>({layer,name:"orders",format:"csv",columns:[["id","VARCHAR"],["amount","VARCHAR"]]})),
    views:[],workspace:{drafts:[{title:"Check both",sql,original:sql}],
      active:0,selected:"sales.orders",panel:"editor",pipeline:null,others:[],chart:null}
  };
  project.inputs.push({...project.inputs[0],layer:"silver",fileCount:2});
  const parts=["first.csv","second.csv"].map(name=>({name,mimeType:"text/csv",buffer:Buffer.from("id,amount\nPRIVATE,42\n")}));
  await write(page,{"bronze.csv":"id,amount\n001,10\n","sales.csv":"id,net\n001,20\n"});
  await page.click("#project");
  await command(page,"Open project");
  await dialog.locator("input[type=file]").setInputFiles({
    name:"orders.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(project))});
  await command(page,"Review project");
  for (const layer of layers) {
    await dialog.getByLabel(layer+".orders · CSV").evaluate(async (input,layer)=>{
      const directory=await navigator.storage.getDirectory();
      const handle=await directory.getFileHandle(layer+".csv");
      const transfer=new DataTransfer();
      transfer.items.add(await handle.getFile());
      input.files=transfer.files;
      input.dispatchEvent(new Event("change",{bubbles:true}));
    },layer);
  }
  await dialog.getByLabel("silver.orders · CSV").setInputFiles(parts);
  await command(page,"Open without preview");
  await dialog.getByRole("group",{name:"sales.orders"}).getByLabel(/File field for amount/).selectOption("net");
  assert.equal(await dialog.getByLabel("bronze.orders · CSV").getAttribute("aria-invalid"),null);
  await command(page,"Open without preview");
  await dialog.waitFor({state:"hidden"});
  await settings(page);
  await page.check("#resumeStartup");
  await page.check("#rememberConnections");
  for (const layer of layers) {
    await page.evaluate(layer=>window.pick=layer+".csv",layer);
    const row=dialog.locator(".link-source").filter({hasText:layer+".orders"});
    await row.getByRole("button",{name:"Link file"}).click();
    await row.getByRole("button",{name:"Linked"}).waitFor();
  }
  await command(page,"Remember");
  await remembered(page);
  const [mixed]=await entries(page);
  assert.deepEqual(mixed.files,["bronze.csv","sales.csv"]);
  assert.doesNotMatch(mixed.json,/first\.csv|second\.csv|PRIVATE/);
  await page.reload();
  await reconnect(page);
  const batch=dialog.locator(".repair-connections input[multiple]");
  await batch.setInputFiles(parts[0]);
  assert.match(await page.locator("#error").innerText(),/Choose all 2 files/);
  await command(page,"Open workspace");
  assert.ok(await batch.evaluate(el=>el===document.activeElement));
  await batch.setInputFiles(parts);
  await command(page,"Open workspace");
  await remembered(page);
  assert.deepEqual(await page.evaluate(()=>activity.reads),["bronze.csv","sales.csv"]);
  await page.click("#saveStatus");
  assert.equal(await dialog.getByRole("button",{name:"Linked",exact:true}).count(),2);
  await command(page,"Cancel");
  // A new export overwrote a linked file after open. The current workspace
  // must still read the accepted rows, including the table without a rule.
  await write(page,{"sales.csv":"id,net\n001,99\n002,10\n"});
  await page.click("#run");
  await page.locator("#results tbody tr").first().waitFor();
  assert.deepEqual(await page.locator("#results td").allTextContents(),["10","20","2"]);

  await page.click("#project");
  await command(page,"Refresh files");
  const replacement=(layer,rows)=>dialog.locator(".replacement-list:visible").getByLabel(layer+".orders").setInputFiles(rows?{
    name:layer+".csv",mimeType:"text/csv",buffer:Buffer.from(rows)}:[]);
  await replacement("bronze","id,cost\n002,5\n");
  await replacement("sales","id,amount\n002,30\n003,40\n");
  await command(page,"Review files");
  const region=name=>dialog.getByRole("region",{name});
  await region("bronze.orders").getByLabel(/File field for amount/).selectOption("cost");
  assert.equal(await region("bronze.orders").locator("strong").innerText(),"1 row · 2 columns");
  assert.match(await region("sales.orders").innerText(),/2 rows[\s\S]*Original headers restored/);
  await command(page,"Back");
  await replacement("bronze",null);
  await command(page,"Review files");
  await command(page,"Apply refresh");
  await dialog.waitFor({state:"hidden"});
  const saved=await committed(page,entry=>entry.files.length===1);
  assert.deepEqual(saved.files,["bronze.csv"]);
  assert.deepEqual(JSON.parse(saved.json).inputs.map(s=>s.renames),[undefined,undefined,undefined]);
  await page.reload();
  await reconnect(page);
  assert.deepEqual(await page.evaluate(()=>activity.reads),["bronze.csv"]);
  assert.ok(await batch.isVisible());
  assert.match(await dialog.locator(".link-source").filter({hasText:"sales.orders"}).innerText(),/Choose a CSV/);
});
