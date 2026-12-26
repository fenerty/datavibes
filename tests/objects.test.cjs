const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");

async function fresh(t) {
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block",acceptDownloads:true});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push("Unexpected network request");});
  t.after(()=>assert.deepEqual(errors,[]));
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();

  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const sql=page.locator("#sql");
  const objects=page.locator("#objectBrowser");
  const find=page.locator("#objectFind");
  const tab=name=>page.locator("#openTabs").getByTitle(name,{exact:true}).click();
  const browse=async()=>{
    if (!await objects.isVisible()) await page.click("#workspaceNav");
    await find.fill("");
  };
  const nameObject=async(name,action)=>{
    await dialog.getByLabel("Name",{exact:true}).fill(name);
    await command(action);
  };
  const create=async(kind,name)=>{
    await browse();
    await page.click("#createObject");
    await objects.getByRole("button",{name:kind,exact:true}).click();
    if (name) await nameObject(name,"Create");
  };
  const row=name=>objects.locator(".object-row").filter({has:page.locator(".object-open").filter({hasText:name})});
  const open=async name=>{
    await browse();
    await find.fill(name);
    await row(name).locator(".object-open").click();
  };
  const action=async(name,label)=>{
    await browse();
    await find.fill(name);
    await row(name).locator(".object-more").click();
    await page.getByRole("button",{name:label,exact:true}).click();
  };
  const save=async()=>{
    await page.click("#saveProject");
    const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return fs.readFileSync(await download.path());
  };
  const reopen=async buffer=>{
    await page.reload();
    await page.locator("#lesson").waitFor();
    // A named query can exactly match the built-in lesson. Observe the real
    // worker so a hidden or discarded preview cannot pass as an idle reopen.
    await page.evaluate(()=>{
      const send=Worker.prototype.postMessage;
      window.runs=0;
      Worker.prototype.postMessage=function(message,...args) {
        if (message.op==="run" || message.op==="dashboard") window.runs++;
        return send.call(this,message,...args);
      };
    });
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[accept=".json"]').setInputFiles({name:"weekly.json",mimeType:"application/json",buffer});
    await command("Review project");
    await command("Open and run");
    await dialog.waitFor({state:"hidden"});
    assert.equal(await page.evaluate(()=>window.runs),0);
  };
  return {page,dialog,command,sql,tab,browse,create,nameObject,row,open,action,save,reopen};
}

test("first import keeps nested workspace folders and location without carrying example documents",
  {timeout:60000},async t=>{
  const {page,dialog,command,create,save,browse}=await fresh(t);
  await create("Folder","Field work");
  await create("Folder","February");
  await create("Query","Demo only");
  await create("Notebook");
  await page.fill("#notebookName","Old notes");
  await page.press("#notebookName","Enter");
  await create("Notebook");
  const choice=dialog.getByLabel("Keep workspace folders (2)");
  await page.click("#import");
  assert.ok(await choice.isChecked());
  await choice.uncheck();
  await command("Cancel");
  await page.click("#import");
  assert.ok(await choice.isChecked());
  await dialog.locator('input[type="file"]').setInputFiles({
    name:"trips.csv",mimeType:"text/csv",buffer:Buffer.from("id,miles\n001,22\n")
  });
  await command("Import to Bronze");
  await page.locator("#next:enabled").waitFor();
  await browse();
  assert.equal(await page.locator('#folderTree [aria-current="location"]').getAttribute("title"),
    "Workspace / Field work / February");
  await create("Query","Trips");
  const data=JSON.parse(await save());
  assert.deepEqual(data.inputs.map(f=>f.name),["trips"]);
  const {organizer,drafts,notebook}=data.workspace;
  assert.equal(organizer.folders.length,2);
  assert.equal(drafts.find(d=>d.title==="Trips").folder,organizer.current);
  assert.ok(!notebook && !organizer.notebooks?.length);
  assert.doesNotMatch(JSON.stringify(data),/Demo only|Old notes|weekly_miles/);
  await page.click("#import");
  assert.equal(await choice.count(),0);
});

test("connecting a directory honors the workspace folder choice, including when switching from file import",
  {timeout:60000},async t=>{
  const {folderPicker,practiceFiles}=require("../scripts/capture-folder.cjs");
  const {page,dialog,command,create,browse,save}=await fresh(t);
  await folderPicker(page,{"rides-01.csv":practiceFiles["rides-01.csv"]});
  const choice=dialog.getByLabel("Keep workspace folders (1)");
  for (const keep of [true,false]) {
    await create("Folder","My folder");
    if (keep) {
      await page.click("#project");
      await command("Connect folder");
    } else {
      await save();
      await page.click("#import");
      assert.equal(await choice.isChecked(),false);
      await choice.check();
      await command("Choose folder");
      assert.ok(await choice.isChecked());
      await choice.uncheck();
    }
    assert.equal(await choice.isChecked(),keep);
    await command("Choose folder");
    await command("Review files");
    await command("Connect folder");
    await page.locator("#next:enabled").waitFor();
    await browse();
    assert.equal(await page.locator('#folderTree [aria-current="location"]').innerText(),keep?"My folder":"Workspace");
    if (keep) {
      await page.click("#project");
      await command("Load cycling example");
      await command("Load example");
      await page.locator("#lesson").waitFor();
    }
  }
});

test("organize, duplicate and restore independent queries without losing unfinished edits or running on open",
  {timeout:90000},async t=>{
  const {page,dialog,command,sql,tab,create,nameObject,open,action,save,reopen}=await fresh(t);
  const original="Weekly totals", copy="Distance check";
  const lesson=await sql.inputValue();
  const baseline="SELECT by_distance FROM gold.weekly_miles";
  const draft=baseline+"\nWHERE ";
  await create("Folder","Cycling");
  await create("Query",original);
  assert.equal(await sql.inputValue(),"");
  await sql.fill(lesson);
  await page.click("#saveQuery");
  await action(original,"Duplicate");
  await nameObject("Working copy","Duplicate");
  await action("Working copy","Rename");
  await nameObject(original,"Rename");
  await dialog.locator("#error:visible").waitFor();
  await nameObject(copy,"Rename");
  await action(copy,"Delete");
  await page.keyboard.press("Escape");
  await open(copy);
  assert.equal(await sql.inputValue(),lesson);
  await sql.fill(baseline);
  await page.click("#saveQuery");
  await sql.fill(draft);
  await sql.evaluate(el=>el.setSelectionRange(7,18));
  await tab(original);
  assert.equal(await sql.inputValue(),lesson);
  await sql.fill("SELECT 1");
  await sql.evaluate(el=>el.setSelectionRange(3,3));
  await tab(copy);
  assert.equal(await sql.inputValue(),draft);
  assert.deepEqual(await sql.evaluate(el=>[el.selectionStart,el.selectionEnd]),[7,18]);
  await tab(original);
  assert.equal(await sql.inputValue(),"SELECT 1");
  assert.deepEqual(await sql.evaluate(el=>[el.selectionStart,el.selectionEnd]),[3,3]);
  await page.click("#compareQuery");
  assert.deepEqual(await dialog.locator(".sql-compare pre").allTextContents(),[lesson,"SELECT 1"]);
  await command("Restore saved SQL");
  assert.equal(await sql.inputValue(),lesson);

  await action(copy,"Move");
  await dialog.getByLabel("Destination").selectOption("0");
  await command("Move");
  await open(original);
  const buffer=await save();
  const {version,views,workspace}=JSON.parse(buffer);
  assert.equal(version,10);
  assert.deepEqual(views.map(v=>v.name),["rides","weekly_miles"]);
  const folder=workspace.organizer.folders.find(f=>f.name==="Cycling");
  const query=title=>workspace.drafts.find(d=>d.title===title);
  assert.equal(query(original).folder,folder.id);
  assert.equal(query(original).sql,lesson);
  assert.equal(query(copy).folder,0);
  assert.equal(query(copy).sql,draft);
  assert.equal(query(copy).original,baseline);
  await reopen(buffer);
  assert.equal(await sql.inputValue(),lesson);
  await open(copy);
  assert.equal(await sql.inputValue(),draft);
  await page.click("#compareQuery");
  await command("Restore saved SQL");
  assert.equal(await sql.inputValue(),baseline);
  await open(original);
  assert.equal(await page.evaluate(()=>window.runs),0);
  await page.click("#run");
  await page.locator("#results tbody td").first().waitFor();
  assert.deepEqual(await page.locator("#results tbody td:last-child").allTextContents(),["104","91","78"]);
});

test("native undo follows a reopened query but cannot cross into its duplicate or a new blank draft",
  {timeout:60000},async t=>{
  const {page,sql,tab,row,nameObject,command}=await fresh(t);
  const source=row("Trip");
  await page.click("#newMenu");
  await page.click("#newQuery");
  await sql.pressSequentially("SELECT 42");
  await page.click("#saveQuery");
  await nameObject("Trip","Save");
  await sql.press("End");
  await sql.pressSequentially("0");
  await page.click("#workspaceNav");
  await source.locator(".object-open").click();
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),"SELECT 42");

  await sql.press("End");
  await sql.pressSequentially("0");
  await page.click("#workspaceNav");
  await source.locator(".object-more").click();
  await page.getByRole("button",{name:"Duplicate",exact:true}).click();
  await command("Duplicate");
  assert.equal(await sql.inputValue(),"SELECT 420");
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),"SELECT 420");

  await tab("Trip");
  await sql.press("Control+a");
  await sql.press("Backspace");
  await page.click("#newMenu");
  await page.click("#newQuery");
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),"");

  // Replacing text in the same editor must also retire the old deletion.
  // Chromium can otherwise concatenate deleted text onto restored SQL.
  await tab("Trip");
  await page.click("#compareQuery");
  await command("Restore saved SQL");
  assert.equal(await sql.inputValue(),"SELECT 42");
  await sql.press("Control+a");
  await sql.press("Backspace");
  await page.click("#compareQuery");
  await command("Restore saved SQL");
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),"SELECT 42");

  await page.click("#pipeline");
  await page.locator("#next:enabled").waitFor();
  const generated=await sql.inputValue();
  assert.match(generated,/bronze/);
  await sql.press("Control+a");
  await sql.press("Backspace");
  await page.click("#useControls");
  await page.locator("#next:enabled").waitFor();
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),generated);
  await sql.press("Control+a");
  await sql.press("Backspace");
  await page.click('[data-panel="editor"]');
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),"SELECT 42");
});

test("notebook tabs retain distinct cells and reopen by name without results",
  {timeout:60000},async t=>{
  const {page,tab,create,open,save,reopen}=await fresh(t);
  const cell=page.locator(".nb-cell textarea").first();
  async function notebook(name,source) {
    await create("Notebook");
    await page.locator("#notebookName").fill(name);
    await page.keyboard.press("Enter");
    await cell.fill(source);
  }
  await notebook("Mileage","SELECT 91");
  await cell.press("Control+Enter");
  await page.locator(".nb-result td").waitFor();
  await notebook("Exceptions","SELECT ride_id FROM");
  await tab("Mileage");
  assert.equal(await cell.inputValue(),"SELECT 91");
  await tab("Exceptions");
  assert.equal(await cell.inputValue(),"SELECT ride_id FROM");
  await reopen(await save());
  assert.equal(await cell.inputValue(),"SELECT ride_id FROM");
  await open("Mileage");
  assert.equal(await cell.inputValue(),"SELECT 91");
  assert.equal(await page.locator(".nb-result td").count(),0);
  assert.equal(await page.evaluate(()=>window.runs),0);
});

test("notebook tabs keep long cell positions and respond to one click after a conflicting name",
  {timeout:60000},async t=>{
  const {page,tab,create}=await fresh(t);
  const name=page.locator("#notebookName"),cells=page.locator(".nb-cell textarea");
  const position=()=>cells.nth(1).evaluate(el=>[el.selectionStart,el.selectionEnd,el.selectionDirection,
    el.scrollTop,el.scrollLeft,document.getElementById("nbBody").scrollTop]);
  await create("Notebook");
  await name.fill("Mileage");
  await name.press("Enter");
  const source=("-- "+"long ".repeat(60)+"\n").repeat(35)+"SELECT 91";
  for (let i=0;i<3;i++) {
    if (i) await page.click("#addSql");
    await cells.nth(i).fill(source);
  }
  await cells.nth(1).focus();
  await cells.nth(1).evaluate(el=>{
    el.setSelectionRange(6430,6438,"backward");
    el.scrollTop=295;
    el.scrollLeft=125;
    document.getElementById("nbBody").scrollTop=290;
  });
  const before=await position();
  assert.ok(before.slice(3).every(n=>n>0));
  await create("Notebook");
  await name.fill("Exceptions");
  await name.press("Enter");
  // The intermediate prefix must not become the saved name on dismissal.
  await name.fill("Milea");
  await name.pressSequentially("ge");
  await name.press("Enter");
  assert.equal(await name.getAttribute("aria-invalid"),"true");
  assert.ok(await name.evaluate(el=>el===document.activeElement));
  assert.match(await page.innerText("#nbFeedback"),/already exists/);
  await tab("Mileage");
  assert.equal(await name.inputValue(),"Mileage");
  assert.deepEqual(await position(),before);
  await tab("Exceptions");
  assert.equal(await name.inputValue(),"Exceptions");
  await name.fill("mileage");
  await name.press("Escape");
  assert.equal(await name.inputValue(),"Exceptions");
  assert.equal(await page.innerText("#nbFeedback"),"");
});

test("Catalog and New dashboard use the current workspace folder and allow a one-off destination",
  {timeout:90000},async t=>{
  const {page,dialog,command,create,save,reopen,browse,row}=await fresh(t);
  await page.click("#dashboards");
  const ready=()=>page.locator("#dashboard:not([aria-busy]) .dashNumber").first().waitFor();
  await ready();
  await create("Folder","Cycling");
  await create("Folder","Reports");
  await create("Query","Miles");
  await page.locator("#tree").getByText("ride_log",{exact:true}).click();
  await page.locator("#inspect").getByRole("button",{name:"Create dashboard"}).click();
  const destination=dialog.getByLabel("Destination");
  const selected=()=>destination.locator("option:checked").textContent();
  const title=dialog.getByLabel("Dashboard name");
  assert.equal(await dialog.getByLabel("Gold table").inputValue(),"gold.ride_log");
  assert.equal(await selected(),"Workspace / Cycling / Reports");
  await title.fill("Ride summary");
  await command("Create dashboard");
  await ready();

  await page.getByRole("button",{name:"New dashboard",exact:true}).click();
  assert.equal(await selected(),"Workspace / Cycling / Reports");
  await destination.selectOption({label:"Workspace"});
  await title.fill("Ride summary");
  await command("Create dashboard");
  assert.match(await dialog.innerText(),/different dashboard name/);
  assert.equal(await selected(),"Workspace");
  await title.fill("Public summary");
  await command("Create dashboard");
  await ready();
  await browse();
  const project=await save();
  const {organizer,boards}=JSON.parse(project).workspace;
  assert.equal(boards.items.find(b=>b.name==="Ride summary").folder,organizer.current);
  assert.equal(boards.items.find(b=>b.name==="Public summary").folder,undefined);
  await reopen(project);
  await browse();
  assert.ok(await row("Ride summary").isVisible());
  assert.equal(await row("Public summary").count(),0);
});

test("a dashboard survives tab close and folder reopen, and prevents deleting a nonempty folder",
  {timeout:90000},async t=>{
  const {page,dialog,command,browse,create,row,action,save,reopen}=await fresh(t);
  const name="Cycling summary";
  await create("Folder","Reviews");
  await create("Dashboard");
  await dialog.getByLabel("Gold table").selectOption("gold.weekly_miles");
  await dialog.getByLabel("Dashboard name").fill(name);
  await dialog.getByLabel("Main metric").selectOption("by_ride_id");
  await command("Create dashboard");
  const number=page.locator("#dashboard:not([aria-busy]) .dashNumber");
  assert.equal(await number.innerText(),"91");
  assert.equal(await page.locator("#dashHead .dashName:focus").count(),1);
  await page.getByRole("button",{name:"Close "+name,exact:true}).click();
  assert.equal(await page.locator("#openTabs").getByTitle(name,{exact:true}).count(),0);
  await browse();
  const more=row(name).locator(".object-more");
  await more.press("Enter");
  const focused=row(name).locator(".popList button:focus");
  assert.equal(await focused.innerText(),"Rename");
  await page.keyboard.press("ArrowUp");
  assert.equal(await focused.innerText(),"Delete");
  await page.keyboard.press("Escape");
  assert.ok(await more.evaluate(el=>el===document.activeElement));

  const buffer=await save();
  const {workspace}=JSON.parse(buffer);
  assert.equal(workspace.boards.items[0].folder,workspace.organizer.folders[0].id);
  await reopen(buffer);
  assert.ok(await row(name).isVisible());
  await page.keyboard.press("Control+k");
  await dialog.getByRole("searchbox").fill(name);
  assert.match(await dialog.locator("#matches button").innerText(),/Dashboard.*Workspace.*Reviews/);
  await page.keyboard.press("Enter");
  assert.equal(await number.innerText(),"91");
  assert.equal(await page.locator("#dashHead .dashName:focus").count(),1);

  await action("Reviews","Delete");
  assert.match(await dialog.innerText(),/folder is not empty/i);
  assert.equal(await dialog.getByRole("button",{name:"Delete",exact:true}).count(),0);
  await page.keyboard.press("Escape");
  await action(name,"Delete");
  await command("Delete");
  await action("Reviews","Delete");
  await command("Delete");
  const after=JSON.parse(await save());
  assert.equal(after.workspace.boards,undefined);
  assert.deepEqual(after.workspace.organizer.folders,[]);
  assert.deepEqual(after.views.map(v=>v.name),["rides","weekly_miles"]);
});

test("opening a dashboard from Workspace keeps Stop, Retry and the loaded dashboard in keyboard reach",
  {timeout:60000},async t=>{
  const {page,browse,row,dialog,command}=await fresh(t);
  await page.click("#dashboards");
  const total=page.locator("#dashboard:not([aria-busy]) .dashNumber").first();
  assert.equal(await total.innerText(),"91");
  await browse();
  // Hold only the first query so a fast worker cannot beat the Stop key.
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(message,...args) {
      if (message.op!=="dashboard") return send.call(this,message,...args);
      Worker.prototype.postMessage=send;
    };
  });
  await row("Cycling overview").locator(".object-open").press("Enter");
  assert.equal(await page.locator("#dashStatus:focus").count(),1);
  await page.keyboard.press("Tab");
  const action=page.locator("#dashStatus button:focus");
  assert.equal(await action.innerText(),"Stop");
  await page.keyboard.press("Enter");
  assert.equal(await action.innerText(),"Retry");
  await page.keyboard.press("Enter");
  assert.equal(await total.innerText(),"91");
  assert.equal(await page.locator("#dashHead .dashName:focus").count(),1);
  await page.locator("#dashboard .dashInspect").first().click();
  assert.match(await dialog.innerText(), /Live Gold view/);
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"New dashboard",exact:true}).press("Enter");
  await dialog.getByLabel("Start with").selectOption("empty");
  await command("Create dashboard");
  await page.locator("#dashboard:not([aria-busy]) .dashPageEmpty").waitFor();
  assert.equal(await page.locator("#dashHead button:focus").innerText(),"Add visualization");
});

test("saving an editor draft promotes it once and deleting the named query removes both SQL texts",
  {timeout:60000},async t=>{
  const {page,command,sql,action,nameObject,save}=await fresh(t);
  await page.click("#newMenu");
  await page.click("#newQuery");
  await sql.fill("SELECT 91 AS saved_marker");
  await page.click("#saveQuery");
  await nameObject("Ride count","Save");
  await sql.fill("SELECT 78 AS edit_marker");
  const [file]=await Promise.all([page.waitForEvent("download"),action("Ride count","Download saved SQL")]);
  assert.equal(fs.readFileSync(await file.path(),"utf8"),"SELECT 91 AS saved_marker");
  await action("Ride count","Delete");
  await command("Delete");
  const buffer=await save();
  assert.ok(!/saved_marker|edit_marker/.test(buffer.toString()),"Deleted SQL was retained in the download");
});

test("global search finds the exact table and open drafts without exposing SQL or running them",
  {timeout:60000},async t=>{
  const {page,dialog,sql,create}=await fresh(t);
  const input=dialog.getByRole("searchbox");
  const results=dialog.locator("#matches button");
  await create("Notebook");
  await page.locator("#notebookName").fill("Audit rides");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+k");
  await input.fill("  RIDES  ");
  assert.match(await results.first().innerText(),/^silver\.rides/);
  await input.press("Enter");
  await page.locator("#inspect:visible").waitFor();
  await page.click("#newMenu");
  await page.click("#newQuery");
  const name=await page.locator("#examples option:checked").innerText();
  await sql.fill("SELECT 47 AS private_marker");
  await page.click("#workspaceNav");
  await page.keyboard.press("Control+k");
  assert.doesNotMatch(await dialog.innerText(),/private_marker/);
  await input.fill("private_marker");
  await input.press("Enter");
  assert.match(await dialog.locator("#matches [role=status]").innerText(),/No matches/);
  await input.fill(name);
  assert.match(await results.first().innerText(),/Open tab/);
  await input.press("Enter");
  assert.equal(await sql.inputValue(),"SELECT 47 AS private_marker");
  assert.equal(await page.locator("#results td").count(),0);
  await page.click("#run");
  await page.locator("#results td").waitFor();
  await page.keyboard.press("Control+k");
  await input.fill(name);
  await input.press("Enter");
  assert.equal(await page.locator("#results td").innerText(),"47");
});

test("same-name queries stay distinct across folders, keyboard search and narrow tabs",
  {timeout:60000},async t=>{
  const {page,dialog,sql,browse,create}=await fresh(t);
  await create("Folder","Cycling");
  await create("Query","Distance");
  await sql.fill("SELECT 91");
  await page.click("#saveQuery");
  await browse();
  await page.locator("#objectPath").getByRole("button",{name:"Workspace",exact:true}).click();
  await create("Query","Distance");
  await sql.fill("SELECT 36");
  await page.click("#saveQuery");
  await page.click("#run");
  await page.locator("#results td").first().waitFor();
  const tabs=page.locator("#openTabs");
  const root=tabs.getByTitle("Query · Workspace / Distance",{exact:true});
  const child=tabs.getByTitle("Query · Workspace / Cycling / Distance",{exact:true});
  await root.click();
  assert.equal(await page.locator("#results td").first().innerText(),"36");
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>{
    const bar=document.getElementById("openTabs");
    const bounds=bar.getBoundingClientRect();
    const active=bar.querySelector('[aria-pressed=true]').getBoundingClientRect();
    return active.left>=bounds.left-1 && active.right<=bounds.right+1;
  });
  await child.click();
  assert.equal(await sql.inputValue(),"SELECT 91");
  await page.keyboard.press("Control+k");
  await dialog.getByRole("searchbox").fill("Distance");
  const matches=dialog.locator("#matches button");
  // Workspace is at the root, even though the child tab was selected last.
  assert.match(await matches.first().innerText(),/Query · Workspace$/);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.ok(await matches.nth(1).evaluate(el=>el===document.activeElement));
  await page.keyboard.press("ArrowUp");
  assert.ok(await matches.first().evaluate(el=>el===document.activeElement));
  await page.keyboard.press("Escape");
  await root.click();
  assert.equal(await sql.inputValue(),"SELECT 36");
});
