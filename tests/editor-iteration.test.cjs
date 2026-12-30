const test=require("node:test");
const {openCycling}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {testPage}=require("./helpers/browser.cjs");

async function workspace(t){
  const page=await testPage(t),errors=[];
  t.after(()=>assert.deepEqual(errors,[]));
  page.setDefaultTimeout(15000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("External request");});
  await openCycling(page);
  const editor=page.locator("#sql"),pane=page.locator("#results"),dialog=page.locator("#dialog");
  const previous=page.locator("#previousRun");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  async function run(){
    await page.click("#run");
    await page.locator("#run:not(.stop)").waitFor();
  }
  async function save(){
    await page.click("#saveProject");
    const [file]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return fs.readFileSync(await file.path(),"utf8");
  }
  return {page,editor,pane,previous,dialog,command,run,save};
}

async function notebook(page){
  await page.click("#newMenu");
  await page.click("#newNotebook");
  await page.locator("#notebookName").press("Enter");
  return page.locator('.nb-cell[data-type="sql"]');
}

test("edits and failed reruns keep the last grid and chart tied to the executed SQL",async t=>{
  const {page,editor,pane,previous,dialog,run,save}=await workspace(t);
  const sql="SELECT 'West' AS region, 7 AS miles UNION ALL SELECT 'East', 12";
  await editor.fill(sql);
  await run();
  const search=pane.getByLabel("Search preview");
  await search.fill("West");
  await pane.locator("td").first().click();
  await page.keyboard.press("Shift+ArrowRight");
  const checkGrid=async()=>{
    assert.ok(await previous.isVisible());
    assert.match(await previous.innerText(),/Previous run/);
    assert.equal(await search.inputValue(),"West");
    assert.deepEqual(await pane.locator(".picked").allTextContents(),["West","7"]);
  };
  await editor.fill("SELECT missing_column FROM gold.weekly_miles");
  await checkGrid();
  await run();
  await page.locator("#notice:visible",{hasText:/missing_column/}).waitFor();
  await checkGrid();
  for(const id of ["download","queryPlan","nameResult"]) assert.ok(await page.locator("#"+id).isHidden(),id);
  await page.click("#details");
  assert.equal(await dialog.locator(".readout").textContent(),sql);
  await page.keyboard.press("Escape");
  await pane.getByRole("button",{name:"Bar",exact:true}).click();
  await editor.fill("SELECT broken_again");
  await run();
  assert.ok(await previous.isVisible());
  assert.equal(await pane.locator(".bars .bar").count(),1);
  assert.ok(await pane.getByRole("button",{name:"Add to dashboard"}).isHidden());
  assert.equal(await search.inputValue(),"West");
  const {workspace:w}=JSON.parse(await save());
  assert.equal(w.drafts[w.active].sql,"SELECT broken_again");
  assert.equal(w.drafts[w.active].viz,undefined);
  await editor.fill("SELECT 42");
  await run();
  assert.equal(await pane.locator("td").innerText(),"42");
  assert.ok(await previous.isHidden());
  assert.ok(await page.locator("#download").isVisible());
});

test("a changed binding keeps the prior result read-only until rerun and closing releases it",async t=>{
  const {page,editor,pane,previous,dialog,command,run,save}=await workspace(t);
  await editor.fill("SELECT :token AS marker");
  await page.click("#saveQuery");
  await dialog.getByLabel("Name",{exact:true}).fill("Bound query");
  await command("Save");
  const value=page.getByLabel("Value for token");
  await value.fill("PRIVATE_FIRST");
  await run();
  assert.equal(await pane.locator("td").innerText(),"PRIVATE_FIRST");
  await value.fill("PRIVATE_NEXT");
  assert.equal(await pane.locator("td").innerText(),"PRIVATE_FIRST");
  assert.match(await previous.innerText(),/Parameter changed/);
  assert.ok(await page.locator("#queryPlan").isHidden());
  assert.ok(await page.locator("#download").isHidden());
  assert.equal(await pane.locator(".previewExport:visible").count(),0);
  assert.doesNotMatch(await save(),/PRIVATE_FIRST|PRIVATE_NEXT/);
  await run();
  assert.ok(await previous.isHidden());
  assert.doesNotMatch(await pane.textContent(),/PRIVATE_FIRST/);
  await editor.fill("SELECT 1");
  assert.ok(await previous.isVisible());
  assert.equal(await pane.locator("td").innerText(),"PRIVATE_NEXT");
  assert.doesNotMatch(await save(),/PRIVATE_FIRST|PRIVATE_NEXT/);
  await page.getByRole("button",{name:"Close Bound query"}).click();
  await page.click('[data-panel="editor"]');
  assert.doesNotMatch(await pane.textContent(),/PRIVATE_NEXT/);
});

test("formatting SQL is one native undo step and runs nothing in the editor or notebook",async t=>{
  const {page,editor}=await workspace(t);
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    window.executions=[];
    Worker.prototype.postMessage=function(message,...args){
      if(["run","notebook","statements"].includes(message.op)) window.executions.push(message.op);
      return send.call(this,message,...args);
    };
  });
  const sql="select 'two  words,from' as phrase, :threshold as n from gold.weekly_miles where by_ride_id > 0";
  async function format(input,click){
    await input.fill(sql);
    await input.press("Control+Shift+f");
    const formatted=await input.inputValue();
    assert.match(formatted,/\n\s*from\b/i);
    assert.match(formatted,/'two  words,from'/);
    assert.match(formatted,/:threshold\b/);
    await input.press("Control+z");
    assert.equal(await input.inputValue(),sql);
    await click();
    assert.equal(await input.inputValue(),formatted);
    await input.press("Control+z");
    assert.equal(await input.inputValue(),sql);

    const prefix="WITH t AS (",suffix=")  select  * from t";
    await input.fill(prefix+sql+suffix);
    await input.evaluate((el,[a,b])=>el.setSelectionRange(a,b,"backward"),[prefix.length,prefix.length+sql.length]);
    await input.press("Control+Shift+f");
    assert.equal(await input.inputValue(),prefix+formatted+suffix);
    assert.equal(await input.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),formatted);
    await input.press("Control+z");
    assert.equal(await input.inputValue(),prefix+sql+suffix);
  }
  await format(editor,()=>page.click("#formatSQL"));
  const cell=(await notebook(page)).first();
  await format(cell.locator("textarea"),async()=>{
    await cell.getByRole("button",{name:"Cell actions"}).click();
    await cell.getByRole("button",{name:"Format SQL"}).click();
  });
  assert.deepEqual(await page.evaluate(()=>window.executions),[]);
});

test("edited and skipped notebook results hide Copy and CSV until rerun",async t=>{
  const {page}=await workspace(t);
  const cells=await notebook(page),first=cells.first(),second=cells.nth(1);
  const check=async(cell,expected,fresh)=>{
    assert.equal(await cell.locator(".nb-result td").innerText(),expected);
    for(const name of ["Copy","CSV"])
      assert.equal(await cell.getByRole("button",{name,exact:true}).isVisible(),fresh,name);
  };
  await first.locator("textarea").fill("SELECT 7");
  await page.click("#addSql");
  await second.locator("textarea").fill("SELECT 8");
  await page.click("#runAll");
  await check(first,"7",true);
  await check(second,"8",true);
  await first.locator("textarea").fill("SELECT no_such_column");
  await check(first,"7",false);
  await page.click("#runAll");
  await first.locator(".nb-error").waitFor();
  assert.match(await second.locator(".nb-status").innerText(),/Not run.*stale/i);
  await check(second,"8",false);
  await first.locator("textarea").fill("SELECT 9");
  await page.click("#runAll");
  await page.locator('.nb-cell[data-state="done"]').nth(1).waitFor();
  await check(first,"9",true);
  await check(second,"8",true);
});

test("inspecting a previous batch retains the current failure, successful formatting clears its own alert",async t=>{
  const {page,editor,run}=await workspace(t);
  await editor.fill("SELECT 11; SELECT 22");
  await run();
  await editor.fill("SELECT missing_column FROM silver.rides; SELECT 33");
  await run();
  await page.locator("#statementTabs button").first().click();
  assert.ok(await page.locator("#notice").isVisible());
  assert.match(await page.locator("#notice").innerText(),/missing_column/);
  await page.click("#newMenu");
  await page.click("#newNotebook");
  await page.locator("#notebookName").press("Enter");
  const cell=page.locator(".nb-cell textarea").first();
  await cell.fill("SELECT * FROM silver.rides");
  await cell.evaluate(el=>el.setSelectionRange(0,3));
  await cell.press("Control+Shift+f");
  assert.ok(await page.locator("#notice").isVisible());
  await cell.press("Control+a");
  await cell.press("Control+Shift+f");
  assert.ok(await page.locator("#notice").isHidden());
});
