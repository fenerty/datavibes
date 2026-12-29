const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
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
      if (message.op==="run") window.runs.push(message.sql);
      return send.call(this,message,...args);
    };
  });
  const editor=page.locator("#sql"),bar=page.locator("#sqlFind"),status=page.locator("#sqlFindStatus");
  const find=bar.getByLabel("Find in query",{exact:true}),to=bar.getByLabel("Replace with",{exact:true});
  const button=name=>bar.getByRole("button",{name,exact:true});
  const key=k=>page.keyboard.press(k);
  const runs=()=>page.evaluate(()=>window.runs);
  async function open(shortcut) {
    await editor.press(shortcut);
    assert.ok(await bar.isVisible(),shortcut+" should open the SQL search bar");
    assert.equal(await bar.getAttribute("role"),"search");
  }
  await page.click("#newMenu");
  await page.click("#newQuery");
  return {page,editor,bar,status,find,to,button,key,runs,open};
}

test("Find cycles literal matches and Escape leaves a location, never an executable fragment",async t=>{
  const {page,editor,bar,status,find,button,key,runs,open}=await workspace(t);
  const sql="-- [ride.+] İ 🚲\nSELECT '[Ride.+]' AS label, 91 AS miles /* [ride.+] */";
  await editor.fill(sql);
  await key("Control+Home");
  await open("Control+f");
  assert.ok(await find.evaluate(el=>el===document.activeElement));
  await find.fill("[ride.+]");
  assert.equal(await status.innerText(),"1 of 3");
  await key("Shift+Enter");
  assert.equal(await status.innerText(),"3 of 3");
  await key("Enter");
  assert.equal(await status.innerText(),"1 of 3");
  await button("Match case").click();
  assert.match(await status.innerText(),/of 2/);
  await button("Match case").click();
  await button("Previous match").click();
  assert.equal(await status.innerText(),"3 of 3");
  await button("Next match").click();
  await find.press("Enter");
  assert.equal(await status.innerText(),"2 of 3");
  await key("Escape");
  assert.ok(await bar.isHidden());
  assert.deepEqual(await editor.evaluate(el=>[el===document.activeElement,el.value.slice(el.selectionStart,el.selectionEnd)]),
    [true,"[Ride.+]"]);
  assert.equal(await page.innerText("#run"),"Run");
  assert.deepEqual(await runs(),[]);
  await key("Control+Enter");
  await page.locator("#run:not(.stop)").waitFor();
  assert.deepEqual(await runs(),[sql]);
  assert.deepEqual(await page.locator("#results td").allTextContents(),["[Ride.+]","91"]);
});

test("Replace all respects the original selection, preserves stale results and undoes as one edit",async t=>{
  const {page,editor,bar,status,find,to,button,key,runs,open}=await workspace(t);
  const before="SELECT 'road' AS route, 13 AS miles\n";
  const inside="UNION ALL SELECT 'Road', 21\nUNION ALL SELECT 'ROAD', 7";
  const after="\nUNION ALL SELECT 'road', 50";
  const sql=before+inside+after;
  await editor.fill(sql);
  await key("Control+Enter");
  await page.locator("#run:not(.stop)").waitFor();
  const rows=page.locator("#results td:first-child");
  assert.deepEqual(await rows.allTextContents(),["road","Road","ROAD","road"]);
  await editor.evaluate((el,[a,b])=>el.setSelectionRange(a,b,"backward"),[before.length,before.length+inside.length]);
  await open("Control+h");
  assert.ok(await to.isVisible());
  await find.fill("road");
  const scope=button("Find in selection");
  assert.match(await status.innerText(),/of 4/);
  await scope.click();
  assert.match(await status.innerText(),/of 2/);
  await to.fill("$& <img>");
  await button("Replace all").click();
  assert.equal(await editor.inputValue(),before+"UNION ALL SELECT '$& <img>', 21\nUNION ALL SELECT '$& <img>', 7"+after);
  assert.equal(await bar.locator("img").count(),0);
  assert.ok(await page.locator("#previousRun").isVisible());
  assert.ok(await page.locator("#download").isHidden());
  assert.deepEqual(await rows.allTextContents(),["road","Road","ROAD","road"]);
  assert.equal(await status.innerText(),"No matches");
  // Searching again must not divert the editor's next Undo to a hidden input.
  await find.fill("$& <img>");
  assert.match(await status.innerText(),/of 2/);
  await button("Close find").click();
  await editor.press("Control+z");
  assert.equal(await editor.inputValue(),sql);
  assert.equal(await page.innerText("#run"),"Run");

  await key("Control+Home");
  await open("Control+f");
  await find.fill("road");
  await button("Toggle replace").click();
  await to.fill("trail");
  await button("Replace").click();
  assert.equal(await editor.inputValue(),sql.replace("road","trail"));
  await key("Escape");
  await editor.press("Control+z");
  assert.equal(await editor.inputValue(),sql);
  assert.equal(await page.innerText("#run"),"Run");
  assert.deepEqual(await runs(),[sql]);
});

test("oversized replacements leave SQL intact and changing tabs clears private search text",async t=>{
  const {page,editor,bar,find,to,button,key,runs,open}=await workspace(t);
  const sql="SELECT 'trip', 'trip' -- ".padEnd(15999,"x");
  await editor.fill(sql);
  await open("Control+h");
  await find.fill("trip");
  await to.fill("PRIVATE_REPLACEMENT");
  await button("Replace all").click();
  assert.equal(await editor.inputValue(),sql);
  assert.match(await bar.innerText(),/16,?000|limit|too long/i);
  await find.fill("PRIVATE_SEARCH");
  await key("Control+s");
  const [file]=await Promise.all([page.waitForEvent("download"),page.locator("#dialog").getByRole("button",{name:"Download project"}).click()]);
  assert.doesNotMatch(fs.readFileSync(await file.path(),"utf8"),/PRIVATE_SEARCH|PRIVATE_REPLACEMENT/);
  const first=await page.locator("#openTabs [aria-pressed=true]").getAttribute("title");
  await page.click("#newMenu");
  await page.click("#newQuery");
  assert.ok(await bar.isHidden());
  assert.equal(await editor.inputValue(),"");
  await open("Control+h");
  assert.equal(await find.inputValue(),"");
  assert.equal(await to.inputValue(),"");
  await find.press("Control+z");
  assert.equal(await find.inputValue(),"");
  assert.equal(await to.inputValue(),"");
  await button("Close find").click();
  const compact="select * from silver.rides where dv_value > 0";
  await editor.fill(compact);
  await key("Control+Shift+f");
  assert.match(await editor.inputValue(),/\n\s*from\b/i);
  assert.ok(await bar.isHidden());
  await page.locator("#openTabs").getByTitle(first,{exact:true}).click();
  assert.equal(await editor.inputValue(),sql);
  assert.deepEqual(await runs(),[]);
  assert.deepEqual(await page.evaluate(async()=>[localStorage.length,sessionStorage.length,(await indexedDB.databases()).length]),[0,0,0]);
});

test("a narrow display keeps the last match and both replacement controls in view",async t=>{
  const {page,editor,open,find,key,button,status}=await workspace(t);
  await page.setViewportSize({width:320,height:662});
  await editor.fill("SELECT 1 AS value"+"\nUNION ALL SELECT 4 AS value".repeat(25));
  await key("Control+Home");
  await open("Control+f");
  await find.fill("value");
  await key("Shift+Enter");
  assert.equal(await status.innerText(),"26 of 26");
  await key("Control+h");
  for (const el of [find,button("Replace"),button("Replace all"),editor]) {
    const box=await el.boundingBox();
    assert.ok(box.y>=-1 && box.y+box.height<=663,JSON.stringify(box));
  }
  assert.ok(await editor.evaluate(el=>el.scrollTop>0));
});
