const test=require("node:test");
const {openHome,openCycling}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {testPage}=require("./helpers/browser.cjs");

async function session(t) {
  const errors=[];
  const page=await testPage(t);
  t.after(()=>assert.deepEqual(errors,[]));
  page.on("pageerror",e=>errors.push(e.message));
  const url="https://datavibes.apf.fyi/app/";
  await page.route(/^https?:/,route=>{
    if (route.request().url()===url) return route.fulfill({path:path.resolve(__dirname,"../dist/datavibes.html"),contentType:"text/html"});
    errors.push("Unexpected network request");
    return route.abort();
  });
  page.setDefaultTimeout(14000);
  await openCycling(page,url);
  const editor=page.locator("#sql"),dialog=page.locator("#dialog");
  const cmd=name=>dialog.getByRole("button",{name,exact:true}).click();
  const type=name=>page.getByLabel("Type for "+name,{exact:true});
  const value=name=>page.getByLabel("Value for "+name,{exact:true});
  const result=async expected=>{
    await page.locator("#run:not(.stop)").waitFor();
    await page.locator("#results tbody td").first().waitFor();
    assert.deepEqual(await page.locator("#results tbody td").allTextContents(),expected);
  };
  const save=async()=>{
    await page.click("#saveProject");
    const [file]=await Promise.all([page.waitForEvent("download"),cmd("Download project")]);
    return fs.readFileSync(await file.path());
  };
  const reopen=async buffer=>{
    await openHome(page,url);
    await page.click("#project");
    await cmd("Open project");
    await dialog.locator('input[accept=".json"]').setInputFiles({name:"test.json",mimeType:"application/json",buffer});
    await cmd("Review project");
    await cmd("Open and run");
    await dialog.waitFor({state:"hidden"});
  };
  await page.click("#newMenu");
  await page.click("#newQuery");
  return {page,editor,dialog,cmd,type,value,result,save,reopen};
}

test("returning from search or a project download keeps SQL and notebook selections ready for typing",async t=>{
  const {page,editor,dialog,cmd}=await session(t);
  const first="SELECT 5 AS first_query;\n", sql=first+"SELECT 6 AS second_query;";
  const key=k=>page.keyboard.press(k);
  const selection=input=>input.evaluate(e=>[e===document.activeElement,e.selectionStart,e.selectionEnd,e.selectionDirection]);
  async function check(input) {
    for (const [shortcut,download] of [["Control+k"],["Control+s"],["Control+s",true]]) {
      await input.fill(sql);
      await key("Control+End");
      await key("Shift+Home");
      await key(shortcut);
      await dialog.waitFor();
      if (download) await Promise.all([page.waitForEvent("download"),cmd("Download project")]);
      else await key("Escape");
      await dialog.waitFor({state:"hidden"});
      assert.deepEqual(await selection(input),[true,first.length,sql.length,"backward"]);
      if (input===editor) assert.equal(await page.innerText("#run"),"Run selection");
      // Do not refocus the editor. A visible caret alone does not guarantee it accepts typing.
      await page.keyboard.type("SELECT 91");
      assert.equal(await input.inputValue(),first+"SELECT 91");
    }
  }
  await check(editor);

  // Choosing a different query with identical text must use its own caret.
  await page.click("#saveQuery");
  await dialog.getByLabel("Name",{exact:true}).fill("Earlier trip");
  await cmd("Save");
  await editor.press("Control+Home");
  await page.click("#newMenu");
  await page.click("#newQuery");
  await editor.fill(first+"SELECT 91");
  const source=await page.locator("#openTabs [aria-pressed=true]").getAttribute("title");
  await key("Control+a");
  await key("Control+k");
  await dialog.getByRole("searchbox").fill("Earlier trip");
  await key("Enter");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await page.locator("#openTabs [aria-pressed=true]").getAttribute("title"),"Earlier trip");
  assert.deepEqual((await selection(editor)).slice(0,3),[true,0,0]);
  await page.locator("#openTabs").getByTitle(source,{exact:true}).click();
  assert.deepEqual((await selection(editor)).slice(0,3),[true,0,(await editor.inputValue()).length]);

  await page.click("#newMenu");
  await page.click("#newNotebook");
  await page.fill("#notebookName","Rides");
  await page.press("#notebookName","Enter");
  await check(page.locator(".nb-cell textarea").first());
});

test("Reset defaults to Cancel for edited drafts and stays immediate for clean ones",async t=>{
  const {page,editor,dialog,cmd,type,value}=await session(t);
  const sql="SELECT :distance AS miles";
  await editor.fill(sql);
  await type("distance").selectOption("number");
  await value("distance").fill("91");
  await page.click("#reset");
  assert.ok(await dialog.getByRole("button",{name:"Cancel"}).evaluate(e=>e===document.activeElement));
  await page.keyboard.press("Enter");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await editor.inputValue(),sql);
  assert.equal(await type("distance").inputValue(),"number");
  assert.equal(await value("distance").inputValue(),"91");
  await page.click("#reset");
  await cmd("Reset query");
  assert.equal(await editor.inputValue(),"");
  assert.equal(await type("distance").count(),0);
  await page.click("#reset");
  assert.equal(await dialog.isVisible(),false);
});

test("blank Run actions explain what to do without creating empty history entries",async t=>{
  const {page,editor}=await session(t);
  const prompt=page.locator("#notice",{hasText:"Enter a SQL query to run."});
  await page.click("#run");
  await prompt.waitFor();
  await editor.fill("  \n\t  ");
  await editor.press("Control+Enter");
  await prompt.waitFor();
  await page.click("#historyNav");
  await page.locator("#historyList").getByText("No queries yet",{exact:true}).waitFor();
  assert.equal(await page.locator("#historyList tbody tr").count(),0);
});

test("scalar and paired date filters keep a usable editor and validate both endpoints before execution",async t=>{
  const {page,editor,dialog,cmd,type,value,result}=await session(t);
  await page.setViewportSize({width:1360,height:850});
  const sql=`WITH trips AS (
  SELECT
    i AS ride_id,
    (i % 30) + 1 AS miles
  FROM range(273) AS rides(i)
)
SELECT
  ride_id,
  miles
FROM trips
WHERE miles >= :min_miles
  AND miles < :max_miles
ORDER BY ride_id;`;
  await editor.fill(sql);
  for (const [name,n] of [["min_miles","15"],["max_miles","31"]]) {
    await type(name).selectOption("number");
    await value(name).fill(n);
  }
  await page.click("#saveQuery");
  await dialog.getByLabel("Name",{exact:true}).fill("Mileage threshold");
  await cmd("Save");
  await editor.press("Control+Home");
  await editor.press("Control+Enter");
  const rows=page.locator("#results tbody tr");
  await rows.first().waitFor();
  assert.equal(await rows.count(),144);
  await page.evaluate(()=>document.fonts.ready);
  const space=await editor.evaluate(el=>{
    const style=getComputedStyle(el),height=parseFloat(style.lineHeight);
    const padding=parseFloat(style.paddingTop);
    return {height,lines:Math.floor((el.clientHeight-padding)/height),
      layers:["lines","paint"].map(id=>getComputedStyle(document.getElementById(id)).paddingTop),
      padding:style.paddingTop};
  });
  assert.ok(space.lines>=9 && space.height>=21,JSON.stringify(space));
  assert.deepEqual(space.layers,[space.padding,space.padding]);
  assert.ok(await rows.nth(4).evaluate(row=>{
    const r=row.getBoundingClientRect();
    return r.bottom<=innerHeight && row.contains(document.elementFromPoint(r.left+8,r.bottom-2));
  }));
  for (const id of ["sidebar","queryStatus","queryPlan","completeHint","shortcut","insertParameter"])
    assert.ok(await page.isVisible("#"+id),id);

  await page.click("#theme");
  for (const width of [1171,1024,375,320]) {
    await page.setViewportSize({width,height:740});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.locator("#queryParameters label",{hasText:"min_miles"}).click();
    assert.ok(await value("min_miles").evaluate(el=>document.activeElement===el));
    await page.keyboard.press("Tab");
    assert.ok(await type("min_miles").evaluate(el=>document.activeElement===el));
    await page.keyboard.press("Tab");
    assert.ok(await value("max_miles").evaluate(el=>document.activeElement===el));
  }
  await value("max_miles").press("Enter");
  await rows.first().waitFor();
  assert.equal(await rows.count(),144);
  const prefix="minimum_daily_mileage_per_ride_".repeat(2);
  await editor.fill("SELECT :"+prefix+"a, :"+prefix+"b");
  for (const width of [320,1171]) {
    await page.setViewportSize({width,height:740});
    const labels=page.locator("#queryParameters label");
    assert.equal(await labels.count(),2);
    assert.ok(await labels.evaluateAll(items=>items.every(e=>e.scrollWidth<=e.clientWidth)));
    await labels.last().click();
    assert.ok(await value(prefix+"b").evaluate(e=>document.activeElement===e));
  }

  // Width alone misses clipped fields. Hit-test both edges after Enter.
  await page.setViewportSize({width:320,height:740});
  for (let i=0;i<10;i++) await editor.press("Alt+=");
  assert.equal(await editor.evaluate(e=>getComputedStyle(e).fontSize),"24px");
  const first=value(prefix+"a"),last=value(prefix+"b");
  await first.fill("east");
  await last.fill("west");
  const visible=async locator=>assert.ok(await locator.evaluate(el=>{
    const r=el.getBoundingClientRect(),hit=y=>el.contains(document.elementFromPoint(r.x+4,y));
    return r.top>2 && r.bottom<innerHeight-2 && hit(r.top+1) && hit(r.bottom-1);
  }));
  for (const field of [first,last]) {
    await field.press("Enter");
    await result(["east","west"]);
    assert.ok(await field.evaluate(el=>el===document.activeElement));
    await visible(field);
    await visible(rows.first());
  }
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  assert.ok(await editor.evaluate(el=>el===document.activeElement));
  await editor.press("Tab");
  await page.locator("#jumpResults:focus").waitFor();
  await page.keyboard.press("Enter");
  await page.locator("#results td:focus").waitFor();
  await page.keyboard.press("Tab");
  await page.locator("#jumpSQL:focus").waitFor();
  await page.keyboard.press("Enter");
  assert.ok(await editor.evaluate(el=>el===document.activeElement));
  await visible(editor);
  // A selection grows a sticky summary. Advancing near the lower edge
  // must keep the focused cell above it, including when the footer wraps.
  await last.press("Enter");
  await result(["east","west"]);
  await rows.first().locator("td").first().focus();
  await page.keyboard.press("Shift+ArrowRight");
  assert.ok(await page.locator("#results td:focus").evaluate(cell=>{
    const footer=cell.closest(".previewPane").querySelector(".selectionStatus");
    return footer.offsetHeight>12 &&
      parseFloat(getComputedStyle(cell).scrollMarginBottom)>=footer.offsetHeight &&
      cell.getBoundingClientRect().bottom<=footer.getBoundingClientRect().top+1;
  }));
  await type(prefix+"b").selectOption("number");
  await last.fill("invalid");
  await first.press("Enter");
  await page.locator("#notice:visible").waitFor();
  assert.ok(await last.evaluate(el=>el===document.activeElement));
  await visible(last);
  await visible(page.locator("#notice"));
  await editor.press("Alt+0");

  const before="SELECT DATE '2024-02-29' BETWEEN";
  await editor.fill(before);
  await editor.press("End");
  await page.click("#insertParameter");
  await dialog.getByLabel("Name",{exact:true}).fill("period");
  await dialog.locator("select").selectOption("dateRange");
  await cmd("Add parameter");
  assert.equal(await editor.inputValue(),before+" :period.min AND :period.max");
  const start=page.getByLabel("Start date for period"),end=page.getByLabel("End date for period");
  assert.equal(await page.innerText("#queryParameters label"),"period · Date range");
  assert.ok(await start.evaluate(el=>document.activeElement===el));
  await start.fill("2024-02-29");
  await page.click("#run");
  assert.match(await page.innerText("#notice"),/both a start date and an end date/);
  assert.equal(await end.getAttribute("aria-invalid"),"true");
  await end.fill("2024-02-29");
  await page.click("#run");
  await result(["true"]);
  await end.fill("2024-02-28");
  await page.click("#run");
  assert.match(await page.innerText("#notice"),/cannot be after/);
  assert.ok(await end.evaluate(el=>document.activeElement===el));
  await result(["true"]);
  await start.fill("2024-02-27");
  assert.equal(await end.getAttribute("aria-invalid"),null);
  await page.setViewportSize({width:320,height:740});
  assert.ok(await page.locator("#queryParameters").evaluate(el=>el.scrollWidth<=el.clientWidth));
});

test("results and history both require confirmation before profiling a bounded rerun",async t=>{
  const {page,editor,dialog,cmd}=await session(t);
  const sql="SELECT i FROM range(273) AS t(i)";
  await editor.fill(sql);
  await page.click("#run");
  await page.locator("#run:not(.stop)").waitFor();
  await page.locator("#results tbody td").first().waitFor();
  const plan=page.locator("#queryPlan");
  async function check(trigger,escape) {
    await trigger.click();
    assert.equal(await dialog.locator("pre").textContent(),sql);
    assert.match(await dialog.innerText(),/current data.*201 rows.*scan/s);
    assert.equal(await page.locator("#planGuide").isVisible(),false);
    if (escape) await page.keyboard.press("Escape");
    else await cmd("Cancel");
    assert.ok(await trigger.evaluate(e=>e===document.activeElement));
    assert.equal(await page.locator("#planGuide").isVisible(),false);
  }
  await check(plan,false);
  assert.equal(await page.locator("#results tbody tr").count(),200);
  await page.click("#historyNav");
  await page.locator("#historyList .history-link").click();
  const measure=page.locator("#historyDetail").getByRole("button",{name:"Measure plan"});
  await check(measure,true);
  await measure.click();
  await cmd("Rerun and measure");
  await page.locator("#planSummary",{hasText:"Measured rerun · Output limited to 201 rows"}).waitFor();
  assert.match(await page.innerText("#planTree"),/201 rows/);
  await page.click("#closePlan");
  assert.equal(await page.locator("#historyList .history-link").count(),1);
});

test("selection runs exactly one statement for two periods, with independent bounds for history and measured plans",
  {timeout:90000},async t=>{
  const {page,editor,cmd,type,value,result}=await session(t);
  const sql="SELECT count(*) FROM (VALUES (DATE '2026-01-12'), (DATE '2026-02-04')) AS t(day) WHERE day < :until;";
  const rest="\nSELECT :unused;";
  await editor.fill(sql+rest);
  await type("until").selectOption("date");
  await editor.evaluate((e,n)=>e.setSelectionRange(0,n),sql.length);
  await page.getByRole("button",{name:"Run selection",exact:true}).waitFor();
  await page.click("#run");
  await page.locator("#notice",{hasText:"until"}).waitFor();
  assert.ok(await value("until").evaluate(e=>e===document.activeElement));
  await value("until").fill("2026-02-01");
  await value("until").press("Control+Enter");
  await result(["1"]);
  assert.ok(await value("until").evaluate(e=>e===document.activeElement));
  await value("until").fill("2026-03-01");
  await result(["1"]);
  assert.match(await page.innerText("#previousRun"),/Parameter changed/);
  assert.ok(await page.locator("#queryPlan").isHidden());
  assert.ok(await page.locator("#download").isHidden());
  await page.click("#run");
  await result(["2"]);
  await editor.evaluate(e=>e.setSelectionRange(0,0));
  assert.match(await page.innerText("#metrics"),/Selection/);
  await page.click("#queryPlan");
  assert.equal(await page.textContent("#dialog pre"),sql);
  assert.match(await page.innerText("#dialog"),/parameter values from this result/);
  assert.doesNotMatch(await page.innerText("#dialog"),/2026-03-01|unused/);
  await cmd("Rerun and measure");
  await page.locator("#planSummary",{hasText:"Measured rerun"}).waitFor();
  assert.doesNotMatch(await page.locator("#planDetail code").innerText(),/^(EXECUTE|EXPLAIN_ANALYZE)$/);
  await page.click("#closePlan");
  await page.click("#historyNav");
  const runs=page.locator("#historyList tbody tr");
  assert.equal(await runs.count(),2);
  await runs.first().click();
  assert.equal(await page.locator("#historyDetail .history-sql").textContent(),sql);
  assert.doesNotMatch(await page.innerText("#queryHistory"),/2026-02-01|2026-03-01|unused/);
  const measure=page.locator("#historyDetail").getByText("Measure plan",{exact:true});
  await page.setViewportSize({width:568,height:320});
  await measure.click();
  assert.ok(await page.locator("#dialog").evaluate(d=>
    d.scrollTop===0 && document.activeElement.getBoundingClientRect().bottom<=d.getBoundingClientRect().bottom));
  await page.keyboard.press("Escape");
  await page.setViewportSize({width:1280,height:800});
  await measure.click();
  assert.ok(await page.locator("#dialog input").evaluate(e=>e===document.activeElement));
  await page.locator("#dialog input").fill("2026-03-01");
  await cmd("Rerun and measure");
  await page.locator("#planSummary",{hasText:"Measured rerun"}).waitFor();
  await page.click("#closePlan");
  await page.locator("#historyDetail").getByText("Open in editor").click();
  assert.equal(await editor.inputValue(),sql);
  assert.equal(await value("until").inputValue(),"");
  assert.equal(await page.locator("#results td").count(),0);
  await page.locator("#openTabs .item-select").filter({hasText:/^New query/}).click();
  assert.equal(await editor.inputValue(),sql+rest);
  await page.click("#run");
  await page.locator("#notice",{hasText:"unused"}).waitFor();
});

test("history finds exact statements across a query's first save without storing bindings",async t=>{
  const {page,editor,dialog,cmd,value,result}=await session(t);
  const sql="SELECT :token AS example";
  await editor.fill(sql);
  await value("token").fill("PRIVATE_FIRST");
  await page.click("#run");
  await result(["PRIVATE_FIRST"]);
  await page.click("#saveQuery");
  // The saved query and notebook cell will share a label, but not an origin.
  await dialog.getByLabel("Name",{exact:true}).fill("Saved comparison · Cell 1");
  await cmd("Save");
  await value("token").fill("PRIVATE_SECOND");
  await page.click("#run");
  await result(["PRIVATE_SECOND"]);
  await editor.fill(sql+"2");
  await page.click("#run");
  await result(["PRIVATE_SECOND"]);
  await page.click("#historyNav");
  await page.fill("#historyFind","Saved comparison");
  const runs=page.locator("#historyList tbody tr");
  const details=page.locator("#historyDetail");
  assert.equal(await runs.count(),2);
  await runs.last().click();
  assert.match(await details.innerText(),/Run 2 of 2/);
  assert.match(await details.innerText(),/Values omitted from history/);
  await details.getByRole("button",{name:"Show all 2 runs"}).press("Enter");
  assert.equal(await page.inputValue("#historyFind"),"");
  assert.deepEqual(await runs.locator(".history-link").allTextContents(),[sql,sql]);
  assert.match(await runs.last().innerText(),/New query/);
  await page.keyboard.press("Enter");
  assert.match(await details.innerText(),/Saved comparison/);
  await runs.last().click();
  assert.match(await details.innerText(),/Run 1 of 2/);
  assert.doesNotMatch(await page.innerText("#queryHistory"),/PRIVATE_/);
  await page.selectOption("#historyFilter","Failed");
  await page.getByRole("button",{name:"Clear filters"}).click();
  assert.equal(await runs.count(),3);
  await runs.nth(1).click();
  await details.getByRole("button",{name:"Show all 2 runs"}).click();
  await page.getByRole("button",{name:"Remove same SQL filter"}).click();
  assert.equal(await runs.count(),3);

  await page.click("#notebook");
  await page.fill("#notebookName","Saved comparison");
  await page.press("#notebookName","Enter");
  await page.locator(".nb-cell textarea").fill(sql);
  await page.locator("#nbParameters input").fill("PRIVATE_THIRD");
  await page.click("#runAll");
  await page.locator(".nb-result td",{hasText:"PRIVATE_THIRD"}).waitFor();
  await page.click("#historyNav");
  const origin=page.locator("#historyOrigin"),duration=page.locator("#historyDuration");
  const millis=page.locator("#historyMillis"),statements=()=>runs.locator(".history-link").allTextContents();
  const showAll=details.getByRole("button",{name:"Show all 3 runs"});
  await runs.first().click();
  await showAll.click();
  await origin.selectOption("editor");
  assert.deepEqual(await statements(),[sql,sql]);
  await origin.selectOption("notebook");
  assert.deepEqual(await statements(),[sql]);
  assert.match(await runs.innerText(),/Notebook/);
  // Compare against the actual integer duration, even on a 0 ms run.
  const label=await runs.getByRole("cell",{name:/^[\d,.\s]+ ms$/}).innerText();
  const ms=Number(label.replace(/\D/g,""));
  await duration.selectOption("1000");
  assert.equal(await runs.count(),ms>1000?1:0);
  await duration.selectOption("over");
  await millis.fill(String(ms));
  assert.equal(await runs.count(),0);
  await duration.selectOption("atMost");
  await millis.fill(String(ms));
  assert.deepEqual(await statements(),[sql]);
  await runs.click();
  assert.doesNotMatch(await details.innerText(),/PRIVATE_/);
  await showAll.click();
  assert.equal(await origin.inputValue(),"");
  assert.equal(await duration.inputValue(),"");
  assert.deepEqual(await statements(),[sql,sql,sql]);
  await page.click("#resetHistoryFilters");
  assert.deepEqual(await statements(),[sql,sql+"2",sql,sql]);
});

test("a query saves separate working and original types, never browser values, errors or history",
  {timeout:90000},async t=>{
  const {page,editor,dialog,cmd,type,value,result,save,reopen}=await session(t);
  const secret="O'Neil PRIVATE_6083";
  await editor.fill("SELECT ");
  await page.click("#insertParameter");
  await dialog.getByLabel("Name",{exact:true}).fill("customer");
  await cmd("Add parameter");
  const sql="SELECT :customer";
  assert.equal(await editor.inputValue(),sql);
  await value("customer").fill(secret);
  await page.click("#run");
  await result([secret]);
  await page.click("#saveQuery");
  await dialog.getByLabel("Name",{exact:true}).fill("Check customer");
  await cmd("Save");
  await page.click("#saveView");
  await dialog.getByText("Parameters in a view").waitFor();
  await cmd("Back");
  await editor.fill(sql+"::INT");
  await page.click("#run");
  await page.locator("#notice").waitFor();
  await page.click("#historyNav");
  await page.selectOption("#historyFilter","Failed");
  await page.locator(".history-link").click();
  assert.doesNotMatch(await page.innerText("#queryHistory"),/PRIVATE_6083/);
  await page.click('[data-panel="editor"]');
  await type("customer").selectOption("number");
  await value("customer").fill("56940107");
  await editor.press("Control+a");
  await editor.press("Backspace");
  assert.equal(await type("customer").count(),0);
  await editor.press("Control+z");
  assert.equal(await editor.inputValue(),sql+"::INT");
  assert.equal(await type("customer").inputValue(),"number");
  assert.equal(await value("customer").inputValue(),"");
  await value("customer").fill("56940107");
  await page.click("#run");
  await result(["56940107"]);
  const status=page.locator("#queryStatus");
  assert.equal(await status.innerText(),"This tab only");
  await status.click();
  await dialog.locator("select").selectOption("recipe");
  await Promise.all([page.waitForEvent("download"),cmd("Download project")]);
  assert.equal(await status.innerText(),"This tab only");
  const file=await save();
  assert.equal(await status.innerText(),"Download requested");
  await status.click();
  assert.match(await dialog.innerText(),/download requested.*Check Downloads/);
  await page.keyboard.press("Escape");
  await editor.fill("SELECT 88");
  assert.equal(await status.innerText(),"Download again");
  assert.doesNotMatch(file.toString(),/PRIVATE_6083|56940107|Conversion Error|queryHistory/);
  const spec=JSON.parse(file),d=spec.workspace.drafts.at(-1);
  assert.equal(spec.version,11);
  assert.deepEqual(d.originalParameters,[{name:"customer",type:"text"}]);
  assert.deepEqual(d.parameters,[{name:"customer",type:"number"}]);
  await reopen(file);
  assert.equal(await status.innerText(),"This tab only");
  assert.equal(await value("customer").inputValue(),"");
  assert.equal(await type("customer").inputValue(),"number");
  await page.click("#compareQuery");
  await cmd("Restore saved SQL");
  assert.equal(await editor.inputValue(),sql);
  assert.equal(await type("customer").inputValue(),"text");
  await value("customer").fill(secret);
  await editor.evaluate(e=>e.setSelectionRange(e.value.length,e.value.length));
  await editor.press("End");
  await editor.press("Comma");
  await page.click("#insertParameter");
  await dialog.getByLabel("Name",{exact:true}).fill("customer");
  await dialog.getByLabel("Name",{exact:true}).press("Enter");
  assert.equal(await editor.inputValue(),sql+",:customer");
  assert.equal(await value("customer").inputValue(),secret);
  await page.getByRole("button",{name:"Close Check customer",exact:true}).click();
  await page.click("#workspaceNav");
  await page.locator(".object-open").filter({hasText:"Check customer"}).click();
  assert.equal(await value("customer").inputValue(),"");
  await page.click("#historyNav");
  assert.equal(await page.locator(".history-link").count(),0);
  assert.deepEqual(await page.evaluate(()=>indexedDB.databases()),[]);
});

test("notebook markers share values across SQL cells, skip text and restore definitions with no results",
  {timeout:90000},async t=>{
  const {page,cmd,type,value,save,reopen}=await session(t);
  await page.click("#notebook");
  await page.fill("#notebookName","Ride limits");
  await page.press("#notebookName","Enter");
  const cells=page.locator(".nb-cell textarea");
  await cells.first().fill("SELECT :cutoff + 1, :period.max - :period.min");
  await page.click("#addText");
  await cells.nth(1).fill("Ignore :note");
  await page.click("#addSql");
  await cells.nth(2).fill("SELECT :cutoff - 1, :period.min");
  assert.equal(await page.locator("#nbParameters input").count(),3);
  const from=page.getByLabel("Start date for period"),to=page.getByLabel("End date for period");
  await from.fill("2024-02-28");
  await to.fill("2024-03-01");
  await type("cutoff").selectOption("number");
  await value("cutoff").fill("70010");
  await page.click("#runAll");
  await page.locator(".nb-result td").nth(3).waitFor();
  assert.deepEqual(await page.locator(".nb-result td").allTextContents(),["70011","2","70009","2024-02-28"]);
  await cells.nth(2).fill("SELECT :cutoff - 1, :period.min, :period.max");
  assert.equal(await page.locator(".nb-cell.stale").count(),1);
  await cells.nth(2).fill("SELECT :cutoff.min, :period.min");
  assert.equal(await page.locator(".nb-cell.stale").count(),2);
  await cells.nth(2).fill("SELECT :cutoff - 1, :period.min");
  assert.equal(await type("cutoff").inputValue(),"number");
  assert.equal(await value("cutoff").inputValue(),"");
  await value("cutoff").fill("70123");
  assert.equal(await page.locator(".nb-cell.stale").count(),2);
  const data=await save();
  assert.doesNotMatch(data.toString(),/70010|70011|70009|70123|2024-02-28|2024-03-0[12]/);
  await page.click("#historyNav");
  await page.fill("#historyFind","Ride limits");
  assert.equal(await page.locator(".history-link").count(),2);
  await page.click("#clearHistory");
  await cmd("Clear history");
  assert.equal(await page.locator(".history-link").count(),0);
  await reopen(data);
  assert.equal(await from.inputValue(),"");
  assert.equal(await to.inputValue(),"");
  assert.equal(await type("cutoff").inputValue(),"number");
  assert.equal(await value("cutoff").inputValue(),"");
  assert.equal(await page.locator(".nb-result td").count(),0);
  await cells.first().fill("SELECT 1");
  await value("cutoff").fill("41");
  await page.locator(".nb-cell").nth(2).getByRole("button",{name:"Cell actions"}).click();
  await page.getByRole("button",{name:"Delete cell"}).click();
  assert.equal(await type("cutoff").count(),0);
  await page.getByRole("button",{name:"Undo"}).click();
  assert.equal(await cells.nth(2).inputValue(),"SELECT :cutoff - 1, :period.min");
  assert.equal(await type("cutoff").inputValue(),"number");
  assert.equal(await value("cutoff").inputValue(),"");
});

test("Stop records a cancellation and the next 100 explicit runs evict it in order",
  {timeout:90000},async t=>{
  const {page,editor}=await session(t);
  await editor.fill("SELECT 0");
  // Stop synchronously before the worker can respond, even on a fast machine.
  await page.locator("#run").evaluate(run=>{run.click();run.click();});
  await page.click("#historyNav");
  await page.selectOption("#historyFilter","Stopped");
  const runs=page.locator(".history-link");
  assert.deepEqual(await runs.allTextContents(),["SELECT 0"]);
  await page.selectOption("#historyFilter","");
  await page.click('[data-panel="editor"]');
  await editor.evaluate(async input=>{
    const run=document.getElementById("run");
    for (let i=1;i<=100;i++) {
      input.value="SELECT "+i;
      input.dispatchEvent(new Event("input",{bubbles:true}));
      run.click();
      if(input.readOnly)await new Promise(resolve=>{
        const observer=new MutationObserver(()=>{
          if(input.readOnly)return;
          observer.disconnect();
          resolve();
        });
        observer.observe(input,{attributes:true,attributeFilter:["readonly"]});
      });
    }
  });
  await page.click("#historyNav");
  assert.deepEqual(await runs.allTextContents(),Array.from({length:100},(_,i)=>"SELECT "+(100-i)));
  assert.equal(await page.locator(".query-state",{hasText:"Finished"}).count(),100);
});
