const test=require("node:test");
const {openHome,openCycling}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {testPage}=require("./helpers/browser.cjs");

async function workspace(t) {
  const errors=[];
  const page=await testPage(t,{acceptDownloads:true});
  page.setDefaultTimeout(15000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push("Unexpected network request");});
  t.after(()=>assert.deepEqual(errors,[]));
  await openCycling(page);
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const sql=page.locator('.nb-cell[data-type="sql"]');
  const editor=i=>sql.nth(i).locator("textarea");
  const result=(i,value)=>sql.nth(i).locator(".nb-result td").filter({hasText:new RegExp("^"+value+"$")}).waitFor();
  const cellAction=async (cell,name)=>{
    await cell.locator(".nb-more").click();
    await page.getByText(name,{exact:true}).filter({visible:true}).click();
  };
  const create=async name=>{
    // Import may still be preparing the first pipeline preview after the dialog closes.
    await page.locator("#newMenu:enabled").press("Enter");
    await page.keyboard.press("ArrowDown");
    await page.locator("#newNotebook:focus").waitFor();
    await page.keyboard.press("Enter");
    await page.locator("#notebookName:focus").waitFor();
    await page.locator("#notebookName").fill(name);
    await page.keyboard.press("Enter");
    await editor(0).and(page.locator(":focus")).waitFor();
  };
  return {page,dialog,command,sql,editor,result,create,cellAction};
}

test("a manual copy needs a new download after editing cell structure, not when selecting a cell",
  {timeout:60000},async t=>{
  const {page,command,create,editor,cellAction,sql}=await workspace(t);
  await page.click("#newMenu");
  await page.click("#newQuery");
  await page.fill("#sql","SELECT 42");
  const tabs=page.locator("#openTabs .item-select");
  const query=tabs.filter({hasText:"New query"});
  await create("Review");
  await editor(0).pressSequentially("SELECT 1");
  await cellAction(sql.first(),"Add title");
  const title=page.getByRole("textbox",{name:"Cell title"});
  // Chromium may send native Undo from a pristine title to the SQL editor.
  await title.press("Control+z");
  assert.equal(await editor(0).inputValue(),"SELECT 1");
  await title.pressSequentially("Distance");
  await title.press("Control+z");
  assert.equal(await title.inputValue(),"");
  await title.press("Escape");
  await page.click("#addSql");
  await editor(1).fill("SELECT 2");
  const status=page.locator("#queryStatus");
  async function check(edit,expected) {
    await page.click("#saveProject");
    await Promise.all([page.waitForEvent("download"),command("Download project")]);
    await edit();
    await query.click();
    assert.match(await status.innerText(),expected);
    await tabs.filter({hasText:"Review"}).click();
  }
  await check(()=>editor(0).focus(),/Download requested/);
  await check(async()=>{
    await cellAction(sql.first(),"Add title");
    await title.fill("First ride");
    await title.press("Enter");
  },/Download again/);
  const desktop=page.viewportSize();
  await page.setViewportSize({width:320,height:740});
  await sql.first().locator(".nb-title").click();
  await title.fill("");
  await editor(0).click();
  await title.waitFor({state:"hidden"});
  assert.ok(await editor(0).evaluate(el=>document.activeElement===el));
  await page.setViewportSize(desktop);
  await check(()=>cellAction(sql.first(),"Move down"),/Download again/);
  await check(()=>cellAction(sql.first(),"Delete cell"),/Download again/);
  await check(()=>page.click("#addSql"),/Download again/);
  await check(()=>sql.last().locator("select").selectOption("text"),/Download again/);
});

test("source import stays inert, a failed cell in a long outline can resume without running earlier SQL",
  {timeout:120000},async t=>{
  const {page,dialog,command,cellAction}=await workspace(t);
  const entries=Array.from({length:50},(_,i)=>({cell_type:"code",source:"SELECT "+(i+1)+" AS n",
    outputs:[{data:"PRIVATE_OUTPUT"}]}));
  entries[0]={cell_type:"markdown",source:"# <img src=x>\n- First\n- Second"};
  entries[1]={cell_type:"markdown",source:"## Daily totals"};
  entries[29].source="SELECT missing_field FROM silver.rides";
  const menu=async id=>{await page.click("#nbFile");await page.click(id);};
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    window.statements=[];
    Worker.prototype.postMessage=function(message,...args) {
      if (message.op==="run") window.statements.push(message.sql);
      return send.call(this,message,...args);
    };
  });
  await page.click("#workspaceNav");
  await page.click("#createObject");
  await page.locator("#objectKinds").getByRole("button",{name:"Import notebook"}).click();
  const upload=async sql=>{
    await dialog.locator('input[type=file]').setInputFiles({name:"Review.sql",mimeType:"text/plain",
      buffer:Buffer.from("-- Databricks notebook source\n"+sql)});
    await command("Import");
  };
  await upload("-- MAGIC %run ./setup");
  await dialog.locator("#error").waitFor();
  assert.equal(await page.locator("#notebookPanel").isHidden(),true);
  await upload("SELECT 'one\n-- COMMAND ----------\ntwo' AS label");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await page.inputValue("#notebookName"),"Review");
  assert.equal(await page.locator(".nb-cell textarea").inputValue(),"SELECT 'one\n-- COMMAND ----------\ntwo' AS label");
  await menu("#nbImport");
  const importCells=async language=>{
    await dialog.locator("input").setInputFiles({name:"Review.ipynb",mimeType:"application/json",
      buffer:Buffer.from(JSON.stringify({nbformat:4,metadata:{language_info:{name:language}},cells:entries}))});
    await command("Import");
  };
  await importCells("scala");
  await dialog.locator("#error").waitFor();
  assert.equal(await page.locator(".nb-cell").count(),1);
  await importCells("sql");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await page.inputValue("#notebookName"),"Review 2");
  assert.equal(await page.locator(".nb-note h3").innerText(),"<img src=x>");
  assert.equal(await page.locator(".nb-note li").count(),2);
  assert.equal(await page.locator(".nb-note img").count(),0);
  assert.deepEqual(await page.evaluate(()=>window.statements),[]);
  const cells=page.locator(".nb-cell"),problem=cells.nth(29);
  const parent=cells.first(),nested=cells.nth(1);
  await nested.locator(".nb-fold").click();
  await parent.locator(".nb-fold").click();
  assert.equal(await cells.filter({visible:true}).count(),1);
  await parent.locator(".nb-fold-count").click();
  assert.equal(await cells.filter({visible:true}).count(),2);
  assert.equal(await nested.locator(".nb-fold").getAttribute("aria-expanded"),"false");
  await menu("#nbCollapse");
  assert.deepEqual(await page.evaluate(()=>window.statements),[]);
  await page.click("#runAll");
  await problem.locator(".nb-error").waitFor();
  const editor=problem.locator("textarea");
  await editor.and(page.locator(":focus")).waitFor();
  assert.match(await problem.locator(".nb-status").innerText(),/Line 1/);
  assert.equal(await editor.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),"missing_field");
  assert.equal(await page.evaluate(()=>window.statements.length),28);
  assert.equal(await cells.filter({visible:true}).count(),50);
  await parent.locator(".nb-fold").click();
  assert.match(await parent.locator(".nb-fold-count").innerText(),/failed/i);
  await page.click("#nbOutline");
  const jump=page.locator("#nbSteps [data-state=failed]");
  assert.equal(await jump.count(),1);
  await jump.press("Enter");
  assert.equal(await editor.evaluate(el=>el===document.activeElement),true);
  await editor.fill("SELECT 30 AS n");
  await page.locator("#nbFeedback").getByText("Run from here").click();
  await cells.last().locator("td").waitFor();
  const actual=await page.evaluate(()=>window.statements);
  assert.equal(actual.length,49);
  assert.equal(actual[28],"SELECT 30 AS n");
  await page.locator("#nbHideIndex").click();
  await cellAction(cells.nth(48),"Run All Below");
  await page.locator("#runAll:not(.stop)").waitFor();
  await cellAction(cells.last(),"Run All Below");
  await page.locator("#runAll:not(.stop)").waitFor();
  await cellAction(cells.nth(3),"Run All Above");
  await page.locator("#runAll:not(.stop)").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.statements.slice(49)),
    ["SELECT 49 AS n","SELECT 50 AS n","SELECT 50 AS n","SELECT 3 AS n"]);

  // Pick in reverse. Stop at 30, leave 31 untouched and retry only 30 and 32.
  const start=await page.evaluate(()=>window.statements.length);
  const sent=()=>page.evaluate(start=>window.statements.slice(start),start);
  await editor.fill(entries[29].source);
  for (const n of [32,30,28]) await cells.nth(n-1).getByRole("button",{name:"Select cell "+n,exact:true}).click();
  await cells.nth(27).and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Control+Enter");
  await problem.locator(".nb-error").waitFor();
  assert.deepEqual(await sent(),["SELECT 28 AS n",entries[29].source]);
  assert.equal(await cells.nth(30).getAttribute("data-state"),"done");
  assert.match(await cells.nth(31).locator(".nb-status").innerText(),/not run|skipped/i);
  await editor.fill("SELECT 30 AS n");
  await page.locator("#nbFeedback").getByRole("button",{name:"Retry selected"}).click();
  await page.locator("#runAll:not(.stop)").waitFor();
  assert.deepEqual(await sent(),["SELECT 28 AS n",entries[29].source,"SELECT 30 AS n","SELECT 32 AS n"]);
  await editor.press("Escape");
  assert.equal(await page.locator(".nb-cell.picked").count(),3);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".nb-cell.picked").count(),0);

  await menu("#nbExport");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download .ipynb")]);
  const text=fs.readFileSync(await download.path(),"utf8");
  assert.doesNotMatch(text,/PRIVATE_OUTPUT/);
  const doc=JSON.parse(text);
  assert.equal(doc.cells.length,50);
  assert.equal(doc.cells[29].source,"SELECT 30 AS n");
  assert.deepEqual(doc.cells[29].outputs,[]);
});

test("Markdown section boundaries keep nested siblings and separate top-level headings",()=>{
  const {sectionTree}=require("../src/notebook-sections.js");
  const {noteHeading}=require("../src/notebook-notes.js");
  const notes=["Intro","Details\n# A","## Nested","SQL","###### Extra","## Sibling","SQL","# B","SQL"];
  const tree=sectionTree(notes.map(text=>noteHeading(text)?.level || 0));
  assert.deepEqual(noteHeading(notes[1]),{level:1,text:"A"});
  assert.deepEqual(tree.map(row=>row.parent?.index),[undefined,undefined,1,2,2,1,5,undefined,7]);
  assert.deepEqual(tree.filter(row=>row.level).map(row=>row.end),[7,5,5,7,9]);
  assert.equal(noteHeading("# Missing\n".repeat(201)),undefined);
});

test("Markdown retains source and inline charts retain only their settings", {timeout:90000},async t=>{
  const {page,dialog,command,create,editor,sql}=await workspace(t);
  await create("Distance");
  const query="SELECT ride_id, miles::INTEGER AS miles, 2 * miles::INTEGER AS adjusted FROM bronze.rides_a ORDER BY ride_id";
  await editor(0).fill(query);
  await page.click("#addText");
  const note=page.locator('.nb-cell[data-type="text"]');
  const source="# Weekly miles\n1. Inspect IDs\n2. Compare totals";
  await note.locator("textarea").fill(source);
  await page.click("#addSql");
  await editor(1).waitFor();
  await note.locator(".nb-note h3").waitFor();
  await note.getByRole("button",{name:"Edit text"}).click();
  assert.equal(await note.locator("textarea").inputValue(),source);
  await page.click("#runAll");
  const pane=sql.first().locator(".nb-result");
  const tab=name=>pane.getByRole("tab",{name,exact:true});
  const add=pane.getByRole("button",{name:"Add visualization"});
  const edit=pane.getByRole("button",{name:"Edit visualization"});
  const points=()=>pane.locator(".previewLine circle title").allTextContents();
  const items=[
    {name:"Actual",kind:"Bar",dimension:"ride_id",field:"miles"},
    {name:"Adjusted",kind:"Line",dimension:"ride_id",field:"adjusted"}
  ];
  for (const item of items) {
    await add.click();
    await dialog.getByLabel("Visualization name").fill(item.name);
    await dialog.getByLabel("Visualization type").selectOption(item.kind);
    await dialog.getByLabel("Chart measure").selectOption({label:item.field});
    await command("Add");
    assert.equal(await tab(item.name).getAttribute("aria-selected"),"true");
  }
  await pane.getByLabel("Search preview").fill("002");
  assert.deepEqual(await points(),["002 · 50"]);
  async function move(key,to) {
    await pane.getByRole("tab",{selected:true}).press(key);
    assert.equal(await tab(to).getAttribute("aria-selected"),"true");
    assert.ok(await tab(to).evaluate(el=>el===document.activeElement));
  }
  await move("ArrowLeft","Actual");
  assert.deepEqual(await pane.locator(".bars b").allTextContents(),["25"]);
  await move("Home","Table");
  assert.equal(await pane.locator("tbody tr").count(),1);
  await move("ArrowRight","Actual");
  await move("End","Adjusted");
  // Switching a stale preview to Table must not replace the saved tab.
  await editor(0).fill(query.replace("2 *","3 *"));
  assert.ok(await edit.isHidden() && await add.isHidden());
  await tab("Table").click();
  assert.equal(await pane.locator("tbody tr").count(),1);
  await page.click("#saveProject");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const buffer=fs.readFileSync(await download.path());
  const project=JSON.parse(buffer),cells=project.workspace.notebook.cells;
  assert.equal(project.version,28);
  assert.deepEqual(cells[0].viz,{items,active:1});
  assert.equal(cells[1].source,source);
  await openHome(page);
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input").setInputFiles({name:"miles.json",mimeType:"application/json",buffer});
  await command("Review project");
  await command("Open without preview");
  await dialog.waitFor({state:"hidden"});
  await note.locator(".nb-note h3").waitFor();
  assert.equal(await page.locator(".nb-result :is(.bars,.previewLine,td)").count(),0);
  // Track live observations, including detached strips that a DOM count misses.
  await page.evaluate(()=>{
    const watched=new Set(), proto=ResizeObserver.prototype;
    const {observe,unobserve}=proto;
    proto.observe=function(el,...rest){
      if (el.matches(".nb-chart-tabs")) watched.add(el);
      return observe.call(this,el,...rest);
    };
    proto.unobserve=function(el){
      watched.delete(el);
      return unobserve.call(this,el);
    };
    window.chartObservers=()=>watched.size;
  });
  await page.click("#runAll");
  await tab("Adjusted").waitFor();
  assert.equal(await page.evaluate(()=>window.chartObservers()),1);
  assert.deepEqual(await points(),["001 · 90","002 · 75","003 · 39"]);
  await tab("Actual").click();
  assert.deepEqual(await pane.locator(".bars b").allTextContents(),["30","25","13"]);

  // A different first column requires an explicit repair, even with the same measure.
  await editor(0).fill(query.replace("ride_id,","weekday,"));
  await editor(0).press("Control+Enter");
  await pane.getByText(/Showing the table.*ride_id/).waitFor();
  assert.equal(await pane.locator(".bars").count(),0);
  await edit.click();
  const measure=dialog.getByLabel("Chart measure");
  assert.equal(await measure.inputValue(),"");
  await measure.selectOption("1");
  await command("Save");
  await pane.locator(".bars").waitFor();
  assert.match(await pane.locator(".bars").innerText(),/Mon/);
  await editor(0).fill(query);
  await tab("Adjusted").click();
  assert.ok(await pane.getByText(/Showing the table.*ride_id/).isVisible());
  assert.ok(await edit.isHidden());
  assert.equal(await page.evaluate(()=>window.chartObservers()),1);
  await page.click("#newMenu");
  await page.click("#newNotebook");
  assert.equal(await page.evaluate(()=>window.chartObservers()),0);
  await page.locator("#openTabs .item-select").filter({hasText:"Distance"}).click();
  await tab("Adjusted").waitFor();
  assert.ok(await edit.isHidden() && await add.isHidden());
  assert.equal(await page.evaluate(()=>window.chartObservers()),1);
  await page.setViewportSize({width:320,height:740});
  assert.ok((await page.locator("#notebookName").boundingBox()).width>90);
  await page.click("#nbFile");
  const menu=await page.locator("#nbFileMenu").boundingBox();
  assert.ok(menu.x>=0 && menu.x+menu.width<=320);
  await page.keyboard.press("Escape");
  await page.click("#nbOutline");
  await page.click("#nbRunOptions");
  await page.click("#nbClearOutputs");
  assert.equal(await page.evaluate(()=>window.chartObservers()),0);
});

test("Run all stops at an error, marks skipped results and reopens only the source offline",
  {timeout:90000},async t=>{
  const {page,dialog,command,sql,editor,result,create,cellAction}=await workspace(t);
  const file=(name,rows)=>({name,mimeType:"text/csv",buffer:Buffer.from("ride_id,miles,route\n"+rows)});
  const rides=[
    file("rides-01.csv","001,30,Road\n002,25,Trail\n003,13,Road\n"),
    file("rides-02.csv","003,13,Road\n004,10,Trail\n005,13,Road\n")
  ];
  await page.click("#import");
  await dialog.locator('input[type=file]').setInputFiles(rides);
  await command("Import tables");
  await dialog.waitFor({state:"hidden"});
  const name="What counts as a ride?";
  const note="Compare 13-mile rides. <img> is literal text.";
  const source="WITH rides AS (SELECT * FROM bronze.rides_01 UNION ALL SELECT * FROM bronze.rides_02)\n";
  const queries=[
    source+"SELECT SUM(miles::INTEGER) AS miles FROM rides",
    source+"SELECT SUM(DISTINCT miles::INTEGER) AS miles FROM rides",
    source+"SELECT SUM(miles::INTEGER) AS miles FROM (SELECT DISTINCT ride_id, miles FROM rides)"
  ];
  await create(name);
  await editor(0).fill(queries[0]);
  await page.click("#addText");
  const text=page.locator('.nb-cell[data-type="text"]');
  await text.locator("textarea").fill(note);
  // The SQL-only action is hidden here. Keyboard navigation must skip it both ways.
  await text.locator(".nb-more").press("Enter");
  const choices=text.locator(".popList button:enabled:visible");
  await choices.first().and(page.locator(":focus")).waitFor();
  await page.keyboard.press("ArrowUp");
  await choices.last().and(page.locator(":focus")).waitFor();
  await page.keyboard.press("ArrowDown");
  await choices.first().and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Escape");
  await text.locator(".nb-more:focus").waitFor();
  await cellAction(text,"Move up");
  for (const i of [1,2]) {
    await page.click("#addSql");
    await editor(i).fill(queries[i]);
  }
  const runAll=page.locator("#runAll");
  await runAll.click();
  await result(2,91);
  await result(0,104);
  await result(1,78);
  const title="<img src=x> Count each ride once";
  const titled=sql.nth(2),field=titled.getByRole("textbox",{name:"Cell title"});
  await cellAction(titled,"Add title");
  await field.fill(title);
  await field.press("Enter");
  await titled.locator(".nb-title").click();
  await field.fill("Discard me");
  await field.press("Escape");
  assert.equal(await titled.locator(".nb-title").innerText(),title);
  assert.equal(await titled.getAttribute("data-state"),"done");
  await result(2,91);
  await page.click("#nbOutline");
  assert.equal(await page.locator("#nbSteps button").last().locator("span").last().innerText(),title);
  await page.click("#nbHideIndex");
  assert.equal(await page.locator(".nb-cell img").count(),0);

  await editor(1).fill("SELECT 10; SELECT 20");
  assert.match(await sql.nth(1).locator(".nb-status").innerText(),/stale/i);
  await runAll.click();
  await sql.nth(1).locator(".nb-error").waitFor();
  await editor(1).and(page.locator(":focus")).waitFor();
  assert.match(await sql.nth(1).locator(".nb-error").innerText(),/one read-only SELECT/i);
  const skipped=await sql.nth(2).locator(".nb-status").innerText();
  assert.match(skipped,/not run|skipped/i);
  assert.match(skipped,/stale|previous|out of date/i);
  await editor(1).fill(queries[1]);
  await runAll.click();
  await page.locator('.nb-cell[data-state="done"]').nth(2).waitFor();
  await result(1,78);
  await result(2,91);
  assert.equal(await page.locator(".nb-error:visible").count(),0);
  assert.doesNotMatch(await sql.nth(2).locator(".nb-status").innerText(),/not run|skipped|stale|previous/i);

  await editor(1).focus();
  await page.keyboard.press("Control+s");
  assert.match(await dialog.locator(".projectInfo").innerText(),/4 notebook cells/);
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const buffer=fs.readFileSync(await download.path());
  const spec=JSON.parse(buffer.toString());
  assert.equal(spec.workspace.panel,"notebook");
  assert.deepEqual(spec.views,[]);
  const cells=queries.map(source=>({type:"sql",source}));
  cells[2].title=title;
  assert.equal(spec.version,48);
  cells.unshift({type:"text",source:note});
  assert.deepEqual(spec.workspace.notebook,{name,cells,active:2});
  assert.doesNotMatch(buffer.toString(),/Trail|Road/);

  await openHome(page);
  // Observe the real worker. A blank result area alone cannot prove that no cells ran.
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    window.cellRuns=0;
    Worker.prototype.postMessage=function(message,...args) {
      if (message.op==="run" && message.sql.includes("bronze.rides_01")) window.cellRuns++;
      return send.call(this,message,...args);
    };
  });
  await page.click("#project");
  await command("Open project");
  await dialog.locator('input[accept=".json"]').setInputFiles({name:"rides.json",mimeType:"application/json",buffer});
  await command("Review project");
  for (const [i,ride] of rides.entries()) await dialog.locator('input[accept=".csv"]').nth(i).setInputFiles(ride);
  await command("Open and run");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await page.locator("#notebookName").inputValue(),name);
  await editor(1).and(page.locator(":focus")).waitFor();
  assert.deepEqual(await page.locator(".nb-cell textarea").evaluateAll(nodes=>nodes.map(n=>n.value)),cells.map(c=>c.source));
  assert.equal(await titled.locator(".nb-title").innerText(),title);
  await cellAction(titled,"Edit title");
  await field.fill("");
  await field.press("Enter");
  assert.ok(await titled.locator(".nb-title").isHidden());
  assert.equal(await page.locator(".nb-result td, .nb-cell img").count(),0);
  assert.equal(await page.evaluate(()=>window.cellRuns),0);
  await runAll.click();
  await result(2,91);
  assert.equal(await page.evaluate(()=>window.cellRuns),3);
});

test("notebook keyboard execution, cancellation and retry stay in the current document",
  {timeout:60000},async t=>{
  const {page,sql,editor,result,create,cellAction,dialog,command}=await workspace(t);
  await create("Checks");
  await editor(0).fill("SELECT 42");
  await page.click("#addSql");
  await editor(1).fill("SELECT 32");
  await editor(0).press("Control+Enter");
  await result(0,42);
  assert.ok(await editor(0).evaluate(el=>document.activeElement===el));
  assert.equal(await sql.nth(1).locator(".nb-result td").count(),0);
  await editor(0).fill("SELECT 43");
  await editor(0).press("Shift+Enter");
  await result(0,43);
  await editor(1).and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Control+Enter");
  await result(1,32);

  // Stop before the worker replies, without a timer or an expensive query.
  const label=await page.locator("#runAll").evaluate(button=>{
    button.click();
    const stop=document.getElementById("runAll");
    const label=stop.textContent;
    stop.click();
    return label;
  });
  assert.match(label,/Stop/);
  await sql.nth(0).locator(".nb-status").filter({hasText:/stopped|cancelled/i}).waitFor();
  assert.match(await sql.nth(1).locator(".nb-status").innerText(),/not run|skipped/i);
  await editor(0).fill("SELECT 44");
  await sql.nth(0).locator(".nb-run").click();
  await result(0,44);
  await page.click('[data-panel="editor"]');
  await page.click("#notebook");
  assert.equal(await editor(0).inputValue(),"SELECT 44");
  await result(0,44);
  await editor(0).press("Escape");
  await page.keyboard.press("Shift+ArrowDown");
  assert.equal(await page.locator(".nb-cell.picked").count(),2);
  await cellAction(sql.nth(1),"Delete cell");
  assert.equal(await sql.count(),1);
  assert.equal(await page.locator(".nb-cell.picked").count(),0);
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  assert.equal(await editor(1).inputValue(),"SELECT 32");

  await cellAction(sql.nth(0),"Save as view");
  assert.equal(await dialog.locator(".readout").textContent(),"SELECT 44");
  await dialog.getByLabel("View name").fill("answer");
  await command("Save view");
  await dialog.waitFor({state:"hidden"});
  await page.locator("#tree").getByText("answer",{exact:true}).waitFor();
  assert.equal(await editor(0).inputValue(),"SELECT 44");
  assert.match(await sql.nth(0).locator(".nb-status").innerText(),/stale/i);

  // Shift+Enter at the end creates a fresh cell and leaves long results bounded.
  await editor(1).fill("SELECT i FROM range(201) t(i)");
  await editor(1).press("Shift+Enter");
  await editor(2).and(page.locator(":focus")).waitFor();
  assert.equal(await editor(2).inputValue(),"");
  assert.equal(await sql.nth(1).locator(".nb-result tbody tr").count(),200);
  assert.match(await sql.nth(1).locator(".nb-status").innerText(),/first 200/i);

  await editor(2).press("Alt+Shift+ArrowDown");
  assert.match(await page.locator("#nbFeedback").innerText(),/No code to run/);
  // Run both ranges from the middle. A one-cell range must not move the next command.
  for (const i of [0,1,2]) await editor(i).fill("SELECT "+(311+i));
  await editor(1).press("Alt+Shift+ArrowUp");
  await result(0,311);
  assert.ok(await editor(1).evaluate(el=>document.activeElement===el));
  assert.equal(await sql.nth(1).locator(".nb-result td").filter({hasText:/^312$/}).count(),0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+Shift+ArrowDown");
  await result(1,312);
  await result(2,313);
  assert.ok(await sql.nth(1).evaluate(el=>document.activeElement===el));
  await page.keyboard.press("Control+Alt+ArrowDown");
  assert.equal(await editor(2).inputValue(),"SELECT 312");
  await editor(2).press("Control+Alt+ArrowUp");
  assert.equal(await editor(1).inputValue(),"SELECT 312");
  await editor(0).fill("SELECT 21");
  await editor(2).fill("SELECT 23");
  await editor(1).press("Alt+Shift+Enter");
  await result(0,21);
  await result(2,23);
  assert.equal(await sql.count(),3);
  await editor(0).fill("SELECT FROM");
  await editor(0).press("Control+Enter");
  await page.locator("#nbFeedback [data-retry]").waitFor();
  await sql.first().locator(".nb-strip select").selectOption("text");
  assert.equal(await page.locator("#nbFeedback").textContent(),"");
});

test("replacing a view from a notebook invalidates the SQL editor preview and its export",
  {timeout:60000},async t=>{
  const {page,sql,editor,create,cellAction,dialog,command}=await workspace(t);
  const totals=()=>page.locator("#results tbody td:last-child").allTextContents();
  const download=page.locator("#download");
  assert.deepEqual(await totals(),["104","91","78"]);
  assert.ok(await download.isVisible());
  await create("Revising weekly miles");
  await editor(0).fill("SELECT 1 AS all_rows, 2 AS by_ride_id, 3 AS by_distance");
  await page.click("#addText");
  assert.deepEqual(await page.locator(".nb-cell textarea").evaluateAll(inputs=>inputs.map(el=>el.spellcheck)),
    [false,false]);
  await cellAction(sql.first(),"Save as view");
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await sql.first().locator(".nb-more:focus").waitFor();

  await cellAction(sql.first(),"Save as view");
  await dialog.getByLabel("Schema").selectOption("gold");
  await dialog.getByLabel("View name").fill("weekly_miles");
  await command("Replace view");
  await dialog.waitFor({state:"hidden"});
  await page.click('[data-panel="editor"]');
  assert.deepEqual(await totals(),[]);
  assert.ok(await download.isHidden());
  assert.ok(await page.locator("#lesson").isHidden());
  await page.click("#run");
  await download.waitFor();
  assert.deepEqual(await totals(),["3","2","1"]);
});
