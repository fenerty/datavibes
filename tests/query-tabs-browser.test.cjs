const test=require("node:test");
const {openCycling}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {testPage}=require("./helpers/browser.cjs");

async function workspace(t) {
  const errors=[];
  const page=await testPage(t,{viewport:{width:1360,height:900}});
  t.after(()=>assert.deepEqual(errors,[]));
  page.setDefaultTimeout(18000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push("Unexpected network request");});
  await openCycling(page);
  // Also catch reruns that complete before their old results would disappear.
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    window.runs=0;
    Worker.prototype.postMessage=function(message,...args) {
      if (message.op==="run") window.runs++;
      return send.call(this,message,...args);
    };
  });
  const dialog=page.locator("#dialog"),editor=page.locator("#sql"),pane=page.locator("#results");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const tab=name=>page.locator("#openTabs").getByTitle(name,{exact:true}).click();
  const runs=()=>page.evaluate(()=>window.runs);
  const values=()=>pane.locator("tbody td").allTextContents();
  async function query(name,sql) {
    await page.click("#newMenu");
    await page.click("#newQuery");
    await editor.fill(sql);
    await page.click("#saveQuery");
    await dialog.getByLabel("Name",{exact:true}).fill(name);
    await command("Save");
  }
  async function run() {
    await page.click("#run");
    // Rows from a prior run may remain visible until the new one completes.
    await page.locator("#run:not(.stop)").waitFor();
  }
  return {page,dialog,editor,pane,command,tab,runs,values,query,run};
}

test("a filtered grid and a chart keep independent state when switching query tabs",async t=>{
  const {page,pane,query,run,tab,runs}=await workspace(t);
  await query("Trip log",`SELECT i AS trip, i*2 AS miles, CASE WHEN i%2=0 THEN 'North' ELSE 'South' END AS route
    FROM range(1,201) t(i) ORDER BY trip`);
  await run();
  await pane.getByLabel("Filter column").selectOption({label:"route"});
  await pane.getByLabel("Search preview").fill("North");
  await pane.getByRole("button",{name:/^Filter/}).click();
  await pane.getByLabel("Condition column").selectOption({label:"trip"});
  await pane.getByLabel("Condition operator").selectOption("≥");
  await pane.getByLabel("Condition value").filter({visible:true}).fill("10");
  await pane.getByRole("button",{name:"Apply",exact:true}).click();
  const trip=pane.getByTitle("Sort by trip");
  await trip.click();
  await trip.click();
  await pane.locator("tbody tr").nth(30).locator("td").first().click();
  await page.keyboard.press("Shift+ArrowRight");
  const scroll=()=>pane.locator(".grid").evaluate(grid=>grid.scrollTop);
  const offset=await scroll();
  assert.ok(offset>0);
  await query("Weekly chart","SELECT * FROM (VALUES ('Mon',10,5),('Tue',20,8)) t(day,miles,rides)");
  await run();
  await pane.getByRole("button",{name:"Line",exact:true}).click();
  await pane.getByLabel("Chart measure").selectOption({label:"rides"});
  await tab("Trip log");
  assert.equal(await pane.locator("tbody tr").count(),96);
  assert.equal(await pane.getByLabel("Search preview").inputValue(),"North");
  assert.equal(await pane.getByLabel("Filter column").inputValue(),"2");
  assert.equal(await pane.locator("th[aria-sort=descending]").textContent(),"trip");
  assert.deepEqual(await pane.locator(".picked").allTextContents(),["140","280"]);
  assert.equal(await scroll(),offset);
  await tab("Weekly chart");
  assert.equal(await pane.getByLabel("Chart measure").inputValue(),"2");
  assert.deepEqual(await pane.locator(".previewLine circle title").allTextContents(),["Mon · 5","Tue · 8"]);
  assert.equal(await runs(),2);
});

test("dialect examples are separate editable drafts and never run on open",async t=>{
  const {page,editor,command,run,runs,values,query,tab}=await workspace(t);
  await page.setViewportSize({width:320,height:740});
  const help=page.getByRole("button",{name:"SQL help",exact:true});
  await help.click();
  await page.keyboard.press("Escape");
  await page.setViewportSize({width:1360,height:900});
  await query("SQL dialect example","SELECT 42");
  await run();
  await editor.fill("SELECT 43");
  await page.setViewportSize({width:320,height:740});
  await help.click();
  await command("Open example in new query");
  assert.equal(await runs(),1);
  assert.deepEqual(await editor.evaluate(el=>[el.scrollTop,el.scrollLeft,el.selectionStart]),[0,0,0]);
  await run();
  const rows=await values();
  assert.deepEqual(rows.slice(0,8),["NULL","NULL","NULL","NULL","NULL","-1","NULL","NULL"]);
  assert.deepEqual(rows.slice(8,15),["2026-01-04","0","1","0","6","100","2"]);
  assert.ok(Math.abs(Number(rows[15])-Math.log(100))<1e-12);
  assert.deepEqual(rows.slice(16),["2026-01-05","1","2","1","0","0","NULL","NULL"]);
  await editor.fill((await editor.inputValue()).replace(" NULLS FIRST",""));
  await run();
  assert.equal((await values())[16],"NULL");
  await page.setViewportSize({width:1360,height:900});
  await tab("SQL dialect example");
  assert.equal(await editor.inputValue(),"SELECT 43");
  assert.deepEqual(await values(),["42"]);
  await tab("SQL dialect example 2");
  assert.equal(await runs(),3);
});

test("a failed statement and previous results stay attached to the executed batch, not the edit",async t=>{
  const {page,dialog,pane,editor,query,run,tab,runs,values}=await workspace(t);
  await query("Batch","SELECT 11 AS a; SELECT 22 AS b; SELECT missing_field FROM silver.rides; SELECT 99");
  await run();
  const tabs=page.locator("#statementTabs button");
  assert.equal(await tabs.count(),3);
  await query("Other","SELECT 44");
  await run();
  const count=await runs();
  await tab("Batch");
  assert.equal(await tabs.count(),3);
  assert.match(await pane.innerText(),/missing_field/);
  assert.equal(await page.locator("#metrics").innerText(),"Stopped at statement 3 of 4");
  await tabs.nth(1).click();
  assert.deepEqual(await values(),["22"]);
  await editor.fill("SELECT 33 AS edited");
  await tab("Other");
  assert.deepEqual(await values(),["44"]);
  assert.ok(await page.locator("#previousRun").isHidden());
  await tab("Batch");
  assert.equal(await tabs.nth(1).getAttribute("aria-pressed"),"true");
  assert.equal(await editor.inputValue(),"SELECT 33 AS edited");
  assert.deepEqual(await values(),["22"]);
  assert.match(await page.innerText("#previousRun"),/Previous run/);
  for (const id of ["download","queryPlan","nameResult"]) assert.ok(await page.locator("#"+id).isHidden(),id);
  await tabs.first().click();
  assert.deepEqual(await values(),["11"]);
  await page.click("#details");
  assert.match(await dialog.locator(".readout").innerText(),/^SELECT 11 AS a/);
  await page.keyboard.press("Escape");
  assert.equal(await runs(),count);
  await run();
  assert.deepEqual(await values(),["33"]);
  assert.equal(await tabs.count(),0);
  assert.ok(await page.locator("#previousRun").isHidden());
});

test("identical SQL never shares bindings or results after an edit, inactive close or project reopen",async t=>{
  const {page,dialog,pane,query,run,tab,command,values}=await workspace(t);
  const sql="SELECT :tag AS label",value=page.getByLabel("Value for tag",{exact:true});
  async function bind(marker) {
    await value.fill(marker);
    await run();
    assert.deepEqual(await values(),[marker]);
  }
  await query("First",sql);
  await bind("PRIVATE_ALPHA");
  await query("Second",sql);
  await bind("PRIVATE_BETA");
  await tab("First");
  assert.deepEqual(await values(),["PRIVATE_ALPHA"]);
  await value.fill("PRIVATE_GAMMA");
  const previous=page.locator("#previousRun");
  assert.deepEqual(await values(),["PRIVATE_ALPHA"]);
  assert.ok(await previous.isVisible());
  await tab("Second");
  assert.deepEqual(await values(),["PRIVATE_BETA"]);
  assert.equal(await value.inputValue(),"PRIVATE_BETA");
  assert.ok(await previous.isHidden());
  await tab("First");
  assert.equal(await value.inputValue(),"PRIVATE_GAMMA");
  assert.deepEqual(await values(),["PRIVATE_ALPHA"]);
  assert.ok(await previous.isVisible());
  assert.ok(await page.locator("#download").isHidden());
  await run();
  assert.deepEqual(await values(),["PRIVATE_GAMMA"]);
  await tab("Second");
  await page.getByRole("button",{name:"Close First",exact:true}).click();
  await page.keyboard.press("Control+k");
  await dialog.getByRole("searchbox").fill("First");
  await dialog.locator("#matches button").first().click();
  assert.equal(await value.inputValue(),"");
  assert.deepEqual(await values(),[]);
  await page.click("#saveProject");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const buffer=fs.readFileSync(await download.path());
  assert.doesNotMatch(buffer.toString(),/PRIVATE_/);
  await page.click("#project");
  await command("Open project");
  await dialog.locator('input[accept=".json"]').setInputFiles({name:"queries.json",mimeType:"application/json",buffer});
  await command("Review project");
  await command("Open without preview");
  await dialog.waitFor({state:"hidden"});
  await page.keyboard.press("Control+k");
  await dialog.getByRole("searchbox").fill("Second");
  await dialog.locator("#matches button").first().click();
  assert.equal(await value.inputValue(),"");
  assert.deepEqual(await values(),[]);
  assert.doesNotMatch(await pane.innerText(),/PRIVATE_/);
  assert.deepEqual(await page.evaluate(async()=>[localStorage.length,sessionStorage.length,(await indexedDB.databases()).length]),[0,0,0]);
});

test("at most three inactive previews return without executing the oldest query",async t=>{
  const {query,run,tab,runs,values,editor}=await workspace(t);
  for (let i=1;i<=5;i++) {
    await query("Totals "+i,"SELECT "+i);
    await run();
  }
  await tab("Totals 2");
  assert.deepEqual(await values(),["2"]);
  await tab("Totals 1");
  assert.equal(await editor.inputValue(),"SELECT 1");
  assert.deepEqual(await values(),[]);
  assert.equal(await runs(),5);
});

test("failed reruns keep their diagnostic on return and Stop drops all previews",async t=>{
  const {page,editor,query,run,tab,values}=await workspace(t);
  await query("Diagnostic","SELECT 8491");
  await run();
  await editor.fill("SELECT absent FROM silver.rides");
  await run();
  const notice=page.locator("#notice");
  assert.match(await notice.innerText(),/absent/);
  await query("Other","SELECT 12");
  await run();
  assert.ok(await notice.isHidden());
  await tab("Diagnostic");
  assert.deepEqual(await values(),["8491"]);
  assert.ok(await notice.isVisible());
  assert.match(await notice.innerText(),/absent/);
  await editor.fill("SELECT 36");
  await tab("Other");
  await tab("Diagnostic");
  assert.ok(await notice.isHidden());
  await page.locator("#run").evaluate(b=>{b.click();b.click();});
  await page.locator("#run:not(.stop)").waitFor();
  assert.deepEqual(await values(),[]);
  await tab("Other");
  assert.deepEqual(await values(),[]);
});
