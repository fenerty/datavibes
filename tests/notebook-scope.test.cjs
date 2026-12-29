const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {launch}=require("../cli/runner.cjs");

async function notebook(t){
  const browser=await launch(),errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("Unexpected network request");});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await page.click("#newMenu");
  await page.click("#newNotebook");
  await page.fill("#notebookName","Selection checks");
  await page.keyboard.press("Enter");
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    window.runs=[];
    Worker.prototype.postMessage=function(message,...args){
      if(message.op==="run") window.runs.push({sql:message.sql,names:(message.parameters||[]).map(p=>p.name)});
      return send.call(this,message,...args);
    };
  });
  const cells=page.locator(".nb-cell"),cell=cells.first(),editor=cell.locator("textarea");
  async function point(text,select=true){
    const at=(await editor.inputValue()).indexOf(text);
    assert.ok(at>=0,text);
    await editor.focus();
    await editor.evaluate((el,range)=>el.setSelectionRange(...range),[at,select?at+text.length:at]);
  }
  const idle=()=>page.locator("#runAll:not(.stop)").waitFor();
  const runs=()=>page.evaluate(()=>window.runs);
  return {page,cells,cell,editor,point,idle,runs};
}

test("a selection binds and records only its SQL, a caret runs one line and a blank line runs nothing",async t=>{
  const {page,cells,cell,editor,point,idle,runs}=await notebook(t);
  const selected="SELECT :distance AS miles",line="SELECT 82";
  const source="SELECT :unused, missing_column;\n"+selected+";\n"+line+"\n   \nSELECT 91";
  await editor.fill(source);
  await page.getByLabel("Type for unused").selectOption("number");
  await page.getByLabel("Value for distance").fill("PRIVATE_MILES");
  await point(selected);
  await editor.press("Control+Shift+Enter");
  await idle();
  assert.deepEqual(await runs(),[{sql:selected,names:["distance"]}]);
  assert.equal(await cell.locator("td").innerText(),"PRIVATE_MILES");
  assert.match(await cell.locator(".nb-status").innerText(),/selection/i);
  assert.equal(await page.getByLabel("Value for unused").getAttribute("aria-invalid"),null);
  await point("82",false);
  await editor.press("Meta+Shift+Enter");
  await idle();
  assert.equal(await cell.locator("td").innerText(),"82");
  assert.match(await cell.locator(".nb-status").innerText(),/line 3/i);
  await point("   ",false);
  await editor.press("Control+Shift+Enter");
  await idle();
  assert.deepEqual(await runs(),[{sql:selected,names:["distance"]},{sql:line,names:[]}]);
  assert.equal(await cells.count(),1);
  assert.equal(await editor.inputValue(),source);
  assert.ok(await editor.evaluate(el=>el===document.activeElement));
  await page.click("#historyNav");
  const entries=page.locator("#historyList .history-link");
  assert.equal(await entries.count(),2);
  for(const [i,sql] of [line,selected].entries()){
    await entries.nth(i).click();
    assert.equal(await page.textContent("#historyDetail .history-sql"),sql);
    assert.doesNotMatch(await page.innerText("#queryHistory"),/PRIVATE_MILES|unused|missing_column/);
  }
});

test("menu errors point into the original cell and never offer a wider retry",async t=>{
  const {page,cell,editor,point,idle,runs}=await notebook(t);
  const bad="SELECT\n  missing_field FROM silver.rides";
  await editor.fill("-- 🚲\nSELECT 1; "+bad+";\nSELECT 2");
  await point(bad);
  await cell.locator(".nb-more").click();
  await cell.getByRole("button",{name:"Run selected text"}).click();
  await idle();
  assert.deepEqual(await runs(),[{sql:bad,names:[]}]);
  assert.match(await cell.locator(".nb-status").innerText(),/line 3\b/i);
  assert.match(await cell.locator(".nb-error").innerText(),/^LINE 3 · /);
  assert.equal(await editor.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),"missing_field");
  assert.ok(await page.locator("#nbFeedback").getByText("Run from here").isHidden());
});

test("Find never runs code, and the selection shortcut stays SQL-only",async t=>{
  const {page,cell,cells,editor,point,idle,runs}=await notebook(t);
  const sql="SELECT 47";
  await editor.fill(sql+"; SELECT 82");
  await editor.press("Control+f");
  const dialog=page.locator("#dialog"),find=dialog.getByLabel("Find",{exact:true});
  await find.fill(sql);
  await find.press("Control+Shift+Enter");
  assert.deepEqual(await runs(),[]);
  await dialog.getByRole("button",{name:/Cell 1 .*Line 1/}).click();
  await editor.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Control+Shift+Enter");
  await idle();
  assert.deepEqual(await runs(),[{sql,names:[]}]);
  assert.equal(await cell.locator("td").innerText(),"47");
  for(const type of ["python","text"]){
    await cell.getByLabel("Cell type").selectOption(type);
    await editor.fill("print(47)\nprint(82)");
    await point("print(47)");
    await editor.press("Control+Shift+Enter");
    assert.ok(await dialog.isHidden());
    assert.equal(await cells.count(),1);
    await cell.locator(".nb-more").click();
    assert.ok(await cell.getByRole("button",{name:"Run selected text"}).isHidden());
    await page.keyboard.press("Escape");
  }
  assert.equal(await page.locator("#confirmPython,.nb-stdout").count(),0);
  assert.deepEqual(await runs(),[{sql,names:[]}]);
});
