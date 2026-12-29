const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {launch}=require("../cli/runner.cjs");

async function workspace(t) {
  const browser=await launch(),errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(18000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push("Unexpected network request");});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    window.runs=[];
    Worker.prototype.postMessage=function(message,...args) {
      if (message.op==="run") window.runs.push({sql:message.sql,names:(message.parameters||[]).map(p=>p.name)});
      return send.call(this,message,...args);
    };
  });
  const editor=page.locator("#sql"),caption=page.locator("#run"),options=page.locator("#runOptions");
  const tabs=page.locator("#statementTabs button"),metrics=page.locator("#metrics");
  const runs=()=>page.evaluate(()=>window.runs);
  const values=()=>page.locator("#results tbody td").allTextContents();
  async function query() {
    await page.click("#newMenu");
    await page.click("#newQuery");
  }
  async function point(text,select=false) {
    const at=(await editor.inputValue()).indexOf(text);
    assert.ok(at>=0,text);
    await editor.focus();
    await editor.evaluate((el,[start,end])=>el.setSelectionRange(start,end),[at,at+(select?text.length:0)]);
  }
  async function mode(name) {
    const before=await runs();
    assert.ok(await options.isVisible(),"Expected Run options in SQL editor");
    await options.click();
    await page.getByRole("button",{name,exact:true}).click();
    assert.deepEqual(await runs(),before,"Choosing a mode must not run SQL");
  }
  async function run(shortcut="Control+Enter") {
    if (shortcut==="click") await caption.click();
    else await editor.press(shortcut);
    // A stale grid can remain visible throughout the new run.
    await page.locator("#run:not(.stop)").waitFor();
  }
  await query();
  return {page,editor,caption,tabs,metrics,runs,values,query,point,mode,run};
}

test("one-off statement ignores quoted separators and other bindings, including in history and plan",async t=>{
  const {page,editor,caption,tabs,metrics,runs,values,point,run}=await workspace(t);
  const sql="SELECT '🚲;' AS bike, :unused AS first_result; -- comment ;\n"+
    "SELECT 'North;East' AS route, :miles AS distance /* ; */;\nSELECT :later AS last_result;";
  await editor.fill(sql);
  const unused=page.getByLabel("Value for unused");
  await page.getByLabel("Type for unused").selectOption("number");
  await page.getByLabel("Value for miles").fill("PRIVATE_MILES");
  await point("East");
  await run("Control+Shift+Enter");
  assert.deepEqual(await values(),["North;East","PRIVATE_MILES"]);
  assert.match(await metrics.innerText(),/Statement 2 of 3/);
  assert.equal(await caption.innerText(),"Run");
  assert.equal(await tabs.count(),0);
  assert.equal(await editor.inputValue(),sql);
  assert.equal(await unused.inputValue(),"");
  assert.notEqual(await unused.getAttribute("aria-invalid"),"true");
  const sent=await runs();
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].names,["miles"]);
  assert.match(sent[0].sql,/SELECT 'North;East' AS route, :miles AS distance/);
  assert.doesNotMatch(sent[0].sql,/unused|later/);
  await page.click("#queryPlan");
  assert.equal(await page.textContent("#dialog pre"),sent[0].sql);
  assert.doesNotMatch(await page.innerText("#dialog"),/PRIVATE_MILES|unused|later/);
  await page.keyboard.press("Escape");
  await page.click("#historyNav");
  const entries=page.locator("#historyList .history-link");
  assert.equal(await entries.count(),1);
  await entries.click();
  assert.equal(await page.textContent("#historyDetail .history-sql"),sent[0].sql);
  assert.doesNotMatch(await page.innerText("#queryHistory"),/PRIVATE_MILES|unused|later/);
});

test("the run mode belongs to one open query and a deliberate selection takes precedence",async t=>{
  const {page,editor,caption,tabs,metrics,values,query,point,mode,run}=await workspace(t);
  const sql="SELECT 11; SELECT 22 + 1 AS second_value; SELECT 33";
  await editor.fill(sql);
  await page.click("#saveQuery");
  const dialog=page.locator("#dialog");
  await dialog.getByLabel("Name",{exact:true}).fill("Weekly totals");
  await dialog.getByRole("button",{name:"Save",exact:true}).click();
  await point("second_value");
  await mode("Run active statement");
  assert.equal(await caption.innerText(),"Run statement");
  await run("click");
  assert.deepEqual(await values(),["23"]);
  await point("SELECT 22",true);
  await page.getByRole("button",{name:"Run selection",exact:true}).waitFor();
  await run();
  assert.deepEqual(await values(),["22"]);
  assert.match(await metrics.innerText(),/Selection/);
  await point("second_value");
  await run();
  assert.deepEqual(await values(),["23"]);
  assert.match(await metrics.innerText(),/Statement 2 of 3/);

  await query();
  assert.equal(await caption.innerText(),"Run");
  await editor.fill("SELECT 40 + 2; SELECT 55");
  await point("SELECT 40",true);
  await run("Control+Shift+Enter");
  assert.deepEqual(await values(),["40"]);
  await point("40");
  await run();
  assert.equal(await tabs.count(),2);
  assert.deepEqual(await values(),["55"]);
  await page.locator("#openTabs").getByTitle("Weekly totals",{exact:true}).click();
  assert.equal(await caption.innerText(),"Run statement");
  assert.match(await metrics.innerText(),/Statement 2 of 3/);
  await mode("Run all statements");
  await run();
  assert.equal(await tabs.count(),3);
  assert.deepEqual(await values(),["33"]);
  await mode("Run active statement");
  await page.getByRole("button",{name:"Close Weekly totals",exact:true}).click();
  await page.keyboard.press("Control+k");
  await dialog.getByRole("searchbox").fill("Weekly totals");
  await dialog.locator("#matches button").first().click();
  assert.equal(await caption.innerText(),"Run");
  assert.equal(await editor.inputValue(),sql);
  assert.deepEqual(await values(),[]);
});

test("active-statement errors point at the document offset and the highlighted token is never run alone",async t=>{
  const {page,editor,caption,metrics,runs,values,point,mode,run}=await workspace(t);
  const sql="SELECT '🚲;';\n-- İ 🚲 ;\nSELECT '🚌', missing_trip FROM silver.rides LIMIT 1;\nSELECT 77;";
  await editor.fill(sql);
  await mode("Run active statement");
  await point("silver.rides");
  for (let attempt=1;attempt<=2;attempt++) {
    await run();
    assert.match(await page.innerText("#notice"),/LINE 3.*missing_trip/i);
    const at=sql.indexOf("missing_trip");
    assert.deepEqual(await editor.evaluate(el=>[el===document.activeElement,el.selectionStart,el.selectionEnd]),
      [true,at,at+"missing_trip".length]);
    assert.equal(await caption.innerText(),"Run statement");
    const sent=await runs();
    assert.equal(sent.length,attempt);
    assert.match(sent.at(-1).sql,/SELECT '🚌', missing_trip FROM silver\.rides LIMIT 1/);
  }
  await page.keyboard.type("dv_value");
  await run();
  assert.equal((await values())[0],"🚌");
  assert.match(await metrics.innerText(),/Statement 2 of 3/);
  assert.ok(await page.locator("#notice").isHidden());
});

test("keyboard mode and Find direct parameter repair to the current statement",async t=>{
  const {page,editor,caption,metrics,runs,values,run}=await workspace(t);
  const key=k=>page.keyboard.press(k);
  await editor.fill("SELECT :earlier; SELECT :miles AS chosen");
  for (const name of ["earlier","miles"]) await page.getByLabel("Type for "+name).selectOption("number");
  // Leave an invalid input on the first statement, then work only on the next one.
  await run();
  assert.match(await page.innerText("#notice"),/:earlier/);
  await page.getByRole("button",{name:"Run options"}).press("Enter");
  await key("ArrowDown");
  assert.equal(await page.locator("#runChoices button:focus").innerText(),"Run active statement");
  await key("Enter");
  assert.ok(await editor.evaluate(el=>el===document.activeElement));
  await key("Control+f");
  await page.getByLabel("Find in query",{exact:true}).fill("chosen");
  await key("Escape");
  assert.equal(await caption.innerText(),"Run statement");
  await run();
  assert.deepEqual(await runs(),[]);
  assert.match(await page.innerText("#notice"),/:miles/);
  const input=page.getByLabel("Value for miles");
  assert.equal(await page.locator("#queryParameters input:focus").getAttribute("aria-label"),"Value for miles");
  await input.fill("36");
  await key("Enter");
  await page.locator("#run:not(.stop)").waitFor();
  assert.deepEqual(await values(),["36"]);
  assert.match(await metrics.innerText(),/Statement 2 of 2/);
});

test("a one-off run honors line boundaries and Enter completes only the requested statement",async t=>{
  const {page,editor,caption,tabs,metrics,point,run,runs,values}=await workspace(t);
  await editor.fill("SELECT 11;   \nSELECT :miles AS chosen;\nSELECT 33;");
  await page.getByLabel("Type for miles").selectOption("number");
  // Both the position after the semicolon and End on that line refer to 11.
  for (const position of ["   \n","\nSELECT"]) {
    await point(position);
    await run("Control+Shift+Enter");
    assert.deepEqual(await values(),["11"]);
    assert.match(await metrics.innerText(),/Statement 1 of 3/);
  }
  await point("SELECT :miles");
  await run("Control+Shift+Enter");
  assert.match(await page.innerText("#notice"),/:miles/);
  const input=page.getByLabel("Value for miles");
  assert.ok(await input.evaluate(el=>el===document.activeElement));
  await page.keyboard.type("29");
  await page.keyboard.press("Enter");
  await page.locator("#run:not(.stop)").waitFor();
  assert.deepEqual(await values(),["29"]);
  assert.match(await metrics.innerText(),/Statement 2 of 3/);
  assert.equal(await tabs.count(),0);
  assert.equal((await runs()).length,3);
  assert.equal(await caption.innerText(),"Run");
  await run();
  assert.equal(await tabs.count(),3);
  assert.deepEqual(await values(),["33"]);
  assert.equal((await runs()).length,6);
});
