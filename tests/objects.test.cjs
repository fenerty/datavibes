const test=require("node:test");
const {openHome,openCycling}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const {openCatalogRelation}=require("../scripts/capture-catalog.cjs");
const fs=require("node:fs");
const {testPage}=require("./helpers/browser.cjs");

async function fresh(t) {
  const page=await testPage(t,{acceptDownloads:true});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push("Unexpected network request");});
  t.after(()=>assert.deepEqual(errors,[]));
  await openCycling(page);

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
  // Observe the real worker so a hidden or discarded preview cannot pass
  // as an idle tab switch or project reopen. Reset without wrapping twice.
  const watchRuns=()=>page.evaluate(()=>{
    if (window.runs===undefined) {
      const send=Worker.prototype.postMessage;
      Worker.prototype.postMessage=function(message,...args) {
        if (message.op==="run" || message.op==="dashboard") window.runs++;
        return send.call(this,message,...args);
      };
    }
    window.runs=0;
  });
  const reopen=async buffer=>{
    await openHome(page);
    await watchRuns();
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[accept=".json"]').setInputFiles({name:"weekly.json",mimeType:"application/json",buffer});
    await command("Review project");
    await command("Open and run");
    await dialog.waitFor({state:"hidden"});
    assert.equal(await page.evaluate(()=>window.runs),0);
  };
  return {page,dialog,command,sql,tab,browse,create,nameObject,row,open,action,save,reopen,watchRuns};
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
  await command("Import tables");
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

test("creating a query with Enter leaves the new editor clean",async t=>{
  const {page,dialog,browse,sql}=await fresh(t);
  await browse();
  await page.click("#createObject");
  await page.locator("#objectBrowser").getByRole("button",{name:"Query",exact:true}).click();
  const name=dialog.getByLabel("Name",{exact:true});
  await name.fill("Untouched");
  await name.press("Enter");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await sql.inputValue(),"");
  assert.ok(await page.isDisabled("#saveQuery"));
  assert.match(await page.innerText("#context"),/Saved SQL/);
});

test("query moves and deletions invalidate a workspace download, navigation does not", {timeout:60000},async t=>{
  const {page,create,browse,open,action,dialog,command,save}=await fresh(t);
  const status=page.locator("#queryStatus");
  await create("Folder","Cycling");
  await create("Query","Keep");
  await create("Query","Move me");
  await save();
  await browse();
  await page.locator("#objectPath").getByRole("button",{name:"Workspace",exact:true}).click();
  await open("Keep");
  assert.equal(await status.innerText(),"Download requested");
  await action("Move me","Move");
  await dialog.getByLabel("Destination").selectOption("0");
  await command("Move");
  await open("Keep");
  assert.equal(await status.innerText(),"Download again");
  await save();
  await action("Move me","Delete");
  await page.keyboard.press("Escape");
  await open("Keep");
  assert.equal(await status.innerText(),"Download requested");
  await action("Move me","Delete");
  await command("Delete");
  await open("Keep");
  assert.equal(await status.innerText(),"Download again");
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

test("a schema-only edit can be saved, compared, duplicated and discarded independently",
  {timeout:90000},async t=>{
  const {page,sql,dialog,command,action,nameObject,open,create,save,reopen}=await fresh(t);
  const scope=page.getByRole("combobox",{name:"Query schema",exact:true});
  const apply=page.locator("#saveQuery");
  // The generated Cycling preview would otherwise run on Open and run.
  await scope.selectOption("gold");
  const scoped=await save();
  await reopen(scoped);
  assert.equal(await scope.inputValue(),"gold");
  const saved=JSON.parse(scoped);
  saved.workspace.drafts[saved.workspace.active].originalQuerySchema="gold";
  await reopen(Buffer.from(JSON.stringify(saved)));
  assert.equal(await scope.inputValue(),"gold");
  await create("Query","Week");
  await sql.fill("SELECT * FROM rides");
  await scope.selectOption("silver");
  await apply.click();
  assert.ok(await apply.isDisabled());
  await scope.selectOption("gold");
  assert.ok(await apply.isEnabled());
  await page.click("#compareQuery");
  assert.deepEqual(await dialog.locator(".sql-compare p").allTextContents(),["Query schema · silver","Query schema · gold"]);
  await command("Restore saved SQL");
  assert.equal(await scope.inputValue(),"silver");
  assert.ok(await apply.isDisabled());
  await scope.selectOption("bronze");
  await action("Week","Duplicate");
  await nameObject("Copy","Duplicate");
  assert.equal(await scope.inputValue(),"bronze");
  assert.ok(await apply.isDisabled());
  const buffer=await save();
  const draft=(payload,title)=>JSON.parse(payload).workspace.drafts.find(d=>d.title===title);
  assert.equal(draft(buffer,"Week").originalQuerySchema,"silver");
  assert.equal(draft(buffer,"Week").querySchema,"bronze");
  assert.equal(draft(buffer,"Copy").originalQuerySchema,"bronze");
  await reopen(buffer);
  await open("Week");
  assert.equal(await scope.inputValue(),"bronze");
  await apply.click();
  assert.equal(draft(await save(),"Week").originalQuerySchema,"bronze");
  await scope.selectOption("");
  await apply.click();
  const reset=draft(await save(),"Week");
  assert.equal(reset.originalQuerySchema,undefined);
  assert.equal(reset.querySchema,undefined);
});

test("a saved query retains its chart behind Table through reopen and independent duplication",
  {timeout:90000},async t=>{
  const {page,sql,tab,create,action,nameObject,save,reopen}=await fresh(t);
  const pane=page.locator("#results");
  const button=name=>pane.getByRole("button",{name,exact:true});
  const measure=pane.getByLabel("Chart measure");
  const runTable=async()=>{
    await page.click("#run");
    await pane.locator("tbody td").first().waitFor();
    assert.equal(await button("Table").getAttribute("aria-pressed"),"true");
  };
  const viz=(file,title)=>JSON.parse(file).workspace.drafts.find(d=>d.title===title).viz;
  const expected={kind:"Line",field:"miles",table:true};
  await create("Query","Distance");
  await sql.fill("SELECT ride_id, dv_value * 2 AS doubled, dv_value AS miles FROM silver.rides WHERE dv_status='accepted'");
  await page.click("#saveQuery");
  await runTable();
  await button("Line").click();
  await measure.selectOption({label:"miles"});
  await button("Table").click();
  const project=await save();
  assert.deepEqual(viz(project,"Distance"),expected);
  await reopen(project);
  await runTable();
  assert.match(await button("Line").getAttribute("aria-description"),/miles/);
  await button("Line").click();
  assert.match(await pane.locator(".previewLine svg").getAttribute("aria-label"),/^miles by ride_id/);
  await button("Table").click();

  await action("Distance","Duplicate");
  await nameObject("Comparison","Duplicate");
  assert.deepEqual(viz(await save(),"Comparison"),expected);
  await runTable();
  await button("Line").click();
  assert.equal(await measure.locator("option:checked").innerText(),"miles");
  await button("Remove chart").press("Enter");
  assert.equal(await button("Table").evaluate(el=>el===document.activeElement),true);
  assert.equal(await button("Table").getAttribute("aria-pressed"),"true");

  // Working SQL can use a temporary chart without changing the saved view.
  await tab("Distance");
  await sql.fill("SELECT ride_id, dv_value AS other FROM silver.rides");
  await runTable();
  await button("Bar").click();
  const final=await save();
  assert.equal(viz(final,"Comparison"),undefined);
  assert.deepEqual(viz(final,"Distance"),expected);

  // A renamed measure must not silently chart the first remaining number.
  const changed=JSON.parse(project);
  const draft=changed.workspace.drafts.find(d=>d.title==="Distance");
  draft.original=draft.sql=draft.sql.replace("AS miles","AS distance");
  delete draft.viz.table;
  await reopen(Buffer.from(JSON.stringify(changed)));
  await runTable();
  assert.match(await pane.locator(".chartNotice").innerText(),/miles/);
  assert.deepEqual(viz(await save(),"Distance"),{kind:"Line",field:"miles"});
  await button("Remove chart").click();
  assert.equal(viz(await save(),"Distance"),undefined);
});

test("query undo and redo follow each tab and never cross a close, restore or document boundary",
  {timeout:60000},async t=>{
  const {page,sql,tab,row,nameObject,command,watchRuns}=await fresh(t);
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

  await watchRuns();
  await sql.press("End");
  await sql.pressSequentially("12");
  // Chromium can target the previous editor when Find has no edits.
  await sql.press("Control+f");
  await page.locator("#sqlTerm").press("Control+z");
  assert.equal(await sql.inputValue(),"SELECT 42012");
  await page.keyboard.press("Escape");
  await tab("Trip");
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),"SELECT 42");
  await tab("Trip copy");
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),"SELECT 420");
  await tab("Trip");
  await sql.press("Control+Shift+z");
  assert.equal(await sql.inputValue(),"SELECT 420");
  await sql.press("Control+z");
  await sql.pressSequentially("7");
  await sql.press("Control+y");
  assert.equal(await sql.inputValue(),"SELECT 427");
  await tab("Trip copy");
  await sql.press("Control+y");
  assert.equal(await sql.inputValue(),"SELECT 42012");
  await page.getByRole("button",{name:"Close Trip copy",exact:true}).click();
  await page.click("#workspaceNav");
  await row("Trip copy").locator(".object-open").click();
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),"SELECT 42012");
  assert.equal(await page.evaluate(()=>window.runs),0);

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

test("notebook tabs retain results until cleared, closed or reopened from a project",
  {timeout:60000},async t=>{
  const {page,tab,create,open,save,reopen,watchRuns}=await fresh(t);
  const inputs=page.locator(".nb-cell textarea"),cell=inputs.first();
  const result=page.locator(".nb-result td"),error=page.locator(".nb-error").first();
  const status=page.locator(".nb-status").first(),stamp=page.locator(".nb-status time");
  async function notebook(name,source) {
    await create("Notebook");
    await page.locator("#notebookName").fill(name);
    await page.keyboard.press("Enter");
    await cell.fill(source);
  }
  await notebook("Mileage","SELECT 91");
  await cell.press("Control+Enter");
  await result.waitFor();
  const completed=await stamp.getAttribute("datetime");
  assert.ok(completed);
  await notebook("Exceptions","SELECT ride_id FROM");
  await cell.press("Control+Enter");
  await error.waitFor();
  const diagnostic=await error.innerText();
  assert.ok(diagnostic);
  await page.click("#addSql");
  await inputs.nth(1).fill("SELECT 7");
  await inputs.nth(1).press("Control+Enter");
  await result.waitFor();
  await inputs.nth(1).fill("SELECT 8");
  await watchRuns();
  await tab("Mileage");
  assert.equal(await cell.inputValue(),"SELECT 91");
  assert.deepEqual(await result.allTextContents(),["91"]);
  assert.equal(await stamp.getAttribute("datetime"),completed);
  await tab("Exceptions");
  assert.equal(await cell.inputValue(),"SELECT ride_id FROM");
  assert.ok(await error.isVisible());
  assert.equal(await error.innerText(),diagnostic);
  assert.match(await status.innerText(),/failed/i);
  assert.match(await page.locator(".nb-status").nth(1).innerText(),/stale/i);
  assert.deepEqual(await result.allTextContents(),["7"]);
  await page.click("#nbRunOptions");
  await page.click("#nbClearOutputs");
  assert.equal(await result.count(),0);
  assert.equal(await stamp.count(),0);
  assert.equal(await error.textContent(),"");
  assert.equal(await page.locator(".nb-error:visible,.nb-cell.stale").count(),0);
  assert.equal(await cell.inputValue(),"SELECT ride_id FROM");
  assert.equal(await inputs.nth(1).inputValue(),"SELECT 8");
  await tab("Mileage");
  assert.deepEqual(await result.allTextContents(),["91"]);
  await page.getByRole("button",{name:"Close Mileage",exact:true}).click();
  await open("Mileage");
  assert.equal(await cell.inputValue(),"SELECT 91");
  assert.equal(await result.count(),0);
  assert.equal(await stamp.count(),0);
  assert.equal(await page.evaluate(()=>window.runs),0);
  await cell.press("Control+Enter");
  await result.waitFor();
  await tab("Exceptions");
  assert.equal(await result.count(),0);
  assert.equal(await error.textContent(),"");
  await reopen(await save());
  assert.equal(await cell.inputValue(),"SELECT ride_id FROM");
  await open("Mileage");
  assert.equal(await cell.inputValue(),"SELECT 91");
  assert.equal(await result.count(),0);
  assert.equal(await stamp.count(),0);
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
  await openCatalogRelation(page,"gold.ride_log");
  await page.locator("#inspect").getByRole("button",{name:"Create dashboard"}).click();
  const destination=dialog.getByLabel("Destination");
  const selected=()=>destination.locator("option:checked").textContent();
  const title=dialog.getByLabel("Dashboard name");
  assert.equal(await dialog.getByLabel("Table or view").inputValue(),"gold.ride_log");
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
  await dialog.getByLabel("Table or view").selectOption("gold.weekly_miles");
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
  assert.match(await dialog.innerText(), /Live view/);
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

test("Files follows the active tab while favorites and recents follow documents across moves and reopens",
  {timeout:90000},async t=>{
  const {page,dialog,command,sql,tab,create,nameObject,browse,row,action,save,reopen}=await fresh(t);
  const files=page.locator("#fileTree");
  const current=()=>files.locator("[aria-current]").innerText();
  const scope=name=>page.locator("#objectScope").getByRole("button",{name,exact:true}).click();
  const names=()=>page.locator("#objectRows .object-open span").allTextContents();
  await create("Folder","Monthly");
  await create("Query","Trip count");
  await sql.fill("SELECT 7");
  await page.click("#saveQuery");
  await sql.fill("SELECT 7 +");
  await create("Notebook");
  await page.fill("#notebookName","Plans");
  await page.press("#notebookName","Enter");
  await page.click("#toggleFiles");
  assert.equal(await current(),"Plans");
  await files.getByTitle("Query · Workspace / Monthly / Trip count").click();
  assert.equal(await current(),"Trip count");
  assert.equal(await sql.inputValue(),"SELECT 7 +");
  await tab("Plans");
  assert.equal(await current(),"Plans");
  await page.click("#toggleFiles");
  assert.ok(await page.locator("#tree").isVisible());
  await browse();
  await scope("Recents");
  assert.deepEqual(await names(),["Plans","Trip count"]);
  const before=JSON.parse(await save()).workspace;
  assert.equal(before.identity,undefined);
  assert.equal(before.bookmarks,undefined);
  await row("Trip count").locator(".object-star").click();
  await row("Plans").locator(".object-star").click();
  await scope("All");
  await action("Trip count","Rename");
  await nameObject("Trips","Rename");
  await action("Trips","Move");
  await dialog.getByLabel("Destination").selectOption("0");
  await command("Move");
  const buffer=await save();
  const {identity,bookmarks}=JSON.parse(buffer).workspace;
  assert.deepEqual(bookmarks,{favorites:identity.slice(1,3),recent:[identity[2],identity[1]]});
  await reopen(buffer);
  await browse();
  await page.setViewportSize({width:375,height:800});
  await scope("Favorites");
  assert.deepEqual(await names(),["Trips","Plans"]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await row("Trips").locator(".object-star").click();
  assert.deepEqual(await names(),["Plans"]);
  await scope("Recents");
  await row("Trips").locator(".object-open").click();
  assert.equal(await sql.inputValue(),"SELECT 7 +");
  await page.click("#browse");
  await page.click("#toggleFiles");
  assert.equal(await current(),"Trips");
  assert.equal(await page.locator("#browse").innerText(),"Files · Trips");
  await browse();
  await scope("Recents");
  assert.deepEqual(await names(),["Trips","Plans"]);
  await row("Plans").locator(".object-more").click();
  await page.getByRole("button",{name:"Delete",exact:true}).click();
  await command("Delete");
  const after=JSON.parse(await save()).workspace;
  assert.deepEqual(after.bookmarks,{favorites:[],recent:[identity[1]]});
});

test("a source version restores only the reviewed item to this folder without running or overwriting it",
  {timeout:90000},async t=>{
  const {page,dialog,command,sql,create,browse,row,save}=await fresh(t);
  await create("Folder","Lab");
  await create("Query","Miles");
  await sql.fill("SELECT 91");
  await page.click("#saveQuery");
  await sql.fill("SELECT 91 +");
  await browse();
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    window.runs=0;
    Worker.prototype.postMessage=function(message,...args) {
      if (message.op==="run" || message.op==="dashboard") window.runs++;
      return send.call(this,message,...args);
    };
  });
  const version=async(type,source)=>{
    const item={type,source,folder:"Different project",id:"98e5ce0a-5559-49b0-b20d-43b80fead011"};
    const buffer=Buffer.from(JSON.stringify({format:"datavibes-source-v1",items:[item]}));
    await page.click("#versionHistory");
    await command("Import version");
    await dialog.locator('input[type="file"]').setInputFiles({name:"example.version.json",mimeType:"application/json",buffer});
    await command("Review version");
    await dialog.locator(".versionList button").filter({hasText:source.title || source.name}).first().click();
    await command("Restore as copy");
    assert.match(await dialog.innerText(),/Destination · Workspace \/ Lab/);
  };
  const restore=async name=>{
    await command("Restore as copy");
    await dialog.waitFor({state:"hidden"});
    assert.equal(await row(name).locator(".object-open:focus").count(),1);
  };
  await version("Query",{title:"Miles",original:"SELECT 12",sql:"SELECT 13"});
  const input=dialog.getByLabel("New name");
  assert.equal(await input.inputValue(),"Miles copy");
  await input.fill("MILES");
  await command("Restore as copy");
  assert.match(await dialog.innerText(),/already exists/);
  await input.fill("Earlier distance");
  await restore("Earlier distance");
  const cells=[{type:"sql",source:"SELECT 91"},{type:"text",source:"# Notes"}];
  await version("Notebook",{name:"Totals",cells,active:1});
  await restore("Totals copy");
  const board={name:"Rides",source:"gold.weekly_miles",widgets:[],filters:[]};
  await version("Dashboard",{...board,source:"gold.missing"});
  assert.match(await dialog.innerText(),/gold.missing/);
  assert.equal(await dialog.getByRole("button",{name:"Restore as copy",exact:true}).count(),0);
  await page.click("#close");
  await version("Dashboard",board);
  await restore("Rides copy");
  const {workspace:w}=JSON.parse(await save());
  const query=title=>w.drafts.find(item=>item.title===title);
  assert.equal(query("Miles").sql,"SELECT 91 +");
  assert.equal(query("Miles").original,"SELECT 91");
  assert.equal(query("Earlier distance").sql,"SELECT 12");
  assert.equal(query("Earlier distance").folder,w.organizer.current);
  assert.deepEqual(w.notebook,{name:"Totals copy",cells,active:0,folder:w.organizer.current});
  assert.deepEqual(w.boards.items,[{...board,name:"Rides copy",folder:w.organizer.current}]);
  assert.equal(await page.evaluate(()=>window.runs),0);
  assert.equal(w.identity,undefined);
});

test("monthly folder refresh preserves the dashboard ID, favorite and recent entry",
  {timeout:90000},async t=>{
  const {page,dialog,command,browse,row,save}=await fresh(t);
  const {folderPicker,practiceFiles}=require("../scripts/capture-folder.cjs");
  await folderPicker(page,{"rides-01.csv":practiceFiles["rides-01.csv"]});
  await page.click("#project");
  await command("Connect folder");
  await command("Choose folder");
  await dialog.getByLabel("Filename pattern").fill("rides-*.csv");
  await command("Review files");
  await command("Connect folder");
  await page.click("#next:enabled");
  await page.getByLabel("Silver view name").fill("clean_rides");
  await page.click("#next:enabled");
  await page.getByLabel("Gold view name").fill("monthly");
  await page.click("#next:enabled");
  await page.locator("#finish").getByRole("button",{name:"Create dashboard"}).click();
  await dialog.getByLabel("Dashboard name").fill("Trips");
  await command("Create dashboard");
  await page.locator("#dashboard:not([aria-busy]) .dashNumber").first().waitFor();
  await browse();
  await row("Trips").locator(".object-star").click();
  const before=JSON.parse(await save()).workspace;
  assert.deepEqual(before.bookmarks,{favorites:[before.identity.at(-1)],recent:[before.identity.at(-1)]});
  await page.evaluate(files=>{window.guideFiles=files;},practiceFiles);
  await page.click("#refresh");
  await command("Apply refresh");
  await dialog.waitFor({state:"hidden"});
  await browse();
  await page.locator("#objectScope").getByText("Favorites").click();
  assert.ok(await row("Trips").isVisible());
  const after=JSON.parse(await save()).workspace;
  assert.deepEqual(after.identity,before.identity);
  assert.deepEqual(after.bookmarks,before.bookmarks);
});

test("a 100-cell notebook survives rename, move, an interrupted restore and recovering its copy from Trash",
  {timeout:90000},async t=>{
  const {page,dialog,command,create,browse,action,nameObject,save}=await fresh(t);
  await create("Notebook");
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    window.runs=0;
    Worker.prototype.postMessage=function(message,...args) {
      if (["run","statements","dashboard"].includes(message.op)) window.runs++;
      return send.call(this,message,...args);
    };
  });
  const cells=Array.from({length:100},(_,i)=>i%2?
    {type:"sql",source:"SELECT "+(i+1)+" AS miles"}:{type:"text",source:"# Ride "+(i+1)});
  const source={nbformat:4,metadata:{language_info:{name:"sql"}},
    cells:cells.map(({type,source})=>({cell_type:type==="sql"?"code":"markdown",source}))};
  await page.click("#nbFile");
  await page.click("#nbImport");
  await dialog.locator('input[type="file"]').setInputFiles({name:"Winter.ipynb",mimeType:"application/json",
    buffer:Buffer.from(JSON.stringify(source))});
  await command("Import");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await page.locator(".nb-cell").count(),100);
  await create("Folder","Field notes");
  await page.click("#versionHistory");
  await command("Turn on history");
  await command("Turn on");
  await dialog.locator(".versionPanel").waitFor();
  await page.click("#close");
  const baseline=JSON.parse(await save()).workspace;
  await action("Winter","Rename");
  await nameObject("January","Rename");
  await action("January","Move");
  await dialog.getByLabel("Destination").selectOption({label:"Workspace / Field notes"});
  await command("Move");
  await page.click("#versionHistory");
  const version=dialog.getByLabel("Source version");
  const first=await version.locator("option").last().getAttribute("value");
  await version.selectOption(first);
  await command("Changes");
  assert.equal(await dialog.locator(".versionList button").count(),1);
  assert.match(await dialog.locator(".versionPair").innerText(),/Field notes \/ January/);
  await command("Restore as copy");
  await dialog.getByLabel("New name").fill("Interrupted");
  await command("Back");
  assert.equal(await version.inputValue(),first);
  await command("Restore as copy");
  assert.equal(await dialog.getByLabel("New name").inputValue(),"Winter copy");
  await command("Restore as copy");
  await dialog.waitFor({state:"hidden"});

  // Document positions in the flat ID list shift when a notebook is added.
  // Match the original book and every cell, independent of the saved order.
  const {versionedObjects}=await import("../src/workspace.js");
  function bookIds(workspace,book) {
    const index=versionedObjects(workspace);
    return [book,...book.cells].map(item=>workspace.identity[index.indexOf(item)+1]);
  }
  const originalIds=bookIds(baseline,baseline.notebook);
  async function checkCopy(name) {
    const w=JSON.parse(await save()).workspace;
    const copy=w.organizer.notebooks.find(book=>book.name===name);
    assert.equal(w.organizer.notebooks.length,baseline.organizer.notebooks.length+1);
    assert.equal(w.notebook.name,"January");
    assert.equal(w.notebook.folder,w.organizer.current);
    assert.deepEqual(w.notebook.cells,cells);
    assert.deepEqual(bookIds(w,w.notebook),originalIds);
    assert.equal(copy.folder,w.notebook.folder);
    assert.deepEqual(copy.cells,cells);
    assert.equal(new Set([...originalIds,...bookIds(w,copy)]).size,202);
    assert.equal(await page.evaluate(()=>window.runs),0);
  }
  await checkCopy("Winter copy");
  await action("Winter copy","Delete");
  await command("Delete");
  await dialog.waitFor({state:"hidden"});
  await browse();
  await page.click("#versionHistory");
  await command("Trash");
  assert.match(await dialog.locator(".versionList").innerText(),/Winter copy/);
  await command("Restore as copy");
  await dialog.getByLabel("New name").fill("Recovered");
  await command("Restore as copy");
  await dialog.waitFor({state:"hidden"});
  await checkCopy("Recovered");
});
