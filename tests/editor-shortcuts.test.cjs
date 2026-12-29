const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {launch}=require("../cli/runner.cjs");

async function workspace(t) {
  const browser=await launch(),errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push("Unexpected network request");});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  const editor=page.locator("#sql"),dialog=page.locator("#dialog");
  const key=k=>page.keyboard.press(k);
  const selection=()=>editor.evaluate(el=>[el===document.activeElement,el.selectionStart,el.selectionEnd,el.selectionDirection]);
  async function draft(text) {
    await page.click("#newMenu");
    await page.click("#newQuery");
    await editor.fill(text);
  }
  return {page,editor,dialog,key,selection,draft};
}

test("SQL shortcut help preserves the selection and respects Escape in completion, Find and parameters",async t=>{
  const {page,editor,dialog,key,selection,draft}=await workspace(t);
  const first="SELECT :city;\n",sql=first+"SELECT 91";
  await draft(sql);
  await key("Control+End");
  await key("Shift+Home");
  await key("Escape");
  await key("h");
  assert.ok(await dialog.isVisible());
  assert.equal(await dialog.locator("#title").innerText(),"SQL editor shortcuts");
  await key("Escape");
  assert.deepEqual(await selection(),[true,first.length,sql.length,"backward"]);
  assert.equal(await page.innerText("#run"),"Run selection");
  await page.keyboard.type("SELECT 36");
  assert.equal(await editor.inputValue(),first+"SELECT 36");
  await page.getByRole("button",{name:"SQL editor shortcuts",exact:true}).click();
  assert.equal(await dialog.locator("#title").innerText(),"SQL editor shortcuts");
  const decrease=dialog.getByRole("button",{name:"Decrease font size"});
  await decrease.focus();
  for (let i=0;i<6;i++) await key("Enter");
  assert.equal(await dialog.locator("output").innerText(),"10 px");
  assert.ok(await decrease.isDisabled());
  assert.ok(await decrease.evaluate(el=>el===document.activeElement));
  await key("Escape");

  const city=page.getByLabel("Value for city");
  await city.press("Escape");
  await key("h");
  assert.equal(await city.inputValue(),"h");
  await editor.fill("SELECT cou");
  await key("Control+Space");
  await page.getByRole("listbox",{name:"SQL suggestions"}).waitFor();
  await key("Escape");
  await key("h");
  assert.equal(await editor.inputValue(),"SELECT couh");
  await key("Control+f");
  await page.getByLabel("Find in query").fill("couh");
  await key("Escape");
  await key("h");
  assert.equal(await editor.inputValue(),"SELECT h");
  await editor.fill("");
  await key("Escape");
  await editor.click();
  await key("h");
  assert.equal(await editor.inputValue(),"h","Clicking in SQL cancels the shortcut prefix");
  assert.ok(await dialog.isHidden());
});

test("tab navigation moves focus without opening a query until Enter, and Escape returns to SQL",async t=>{
  const {page,editor,key,selection,draft}=await workspace(t);
  const example=await editor.inputValue();
  assert.ok(await page.locator("#openTabs").isHidden());
  await editor.press("Escape");
  await key("t");
  assert.equal(await editor.inputValue(),example,"A hidden tab strip must not insert t into the query");
  assert.ok(await page.locator('#openTabs .item-select[aria-pressed="true"]:focus').isVisible());
  await key("Escape");
  assert.ok(await editor.evaluate(el=>el===document.activeElement));
  await draft("SELECT 11");
  await draft("SELECT 22");
  await key("Shift+Home");
  const tabs=page.locator("#openTabs .item-select");
  const focused=()=>tabs.evaluateAll(items=>items.indexOf(document.activeElement));
  const last=await tabs.count()-1;
  await key("Escape");
  await key("t");
  assert.equal(await focused(),last);
  for (const [arrow,index] of [["Home",0],["ArrowRight",1],["End",last],["ArrowLeft",last-1]]) {
    await key(arrow);
    assert.equal(await focused(),index);
    assert.equal(await editor.inputValue(),"SELECT 22");
  }
  await key("Escape");
  assert.deepEqual(await selection(),[true,0,9,"backward"]);
  await key("Escape");
  await key("t");
  await key("ArrowLeft");
  await key("Enter");
  assert.equal(await editor.inputValue(),"SELECT 11");
  assert.ok(await editor.evaluate(el=>el===document.activeElement));
  await page.click("#historyNav");
  assert.equal(await page.locator("#historyList .history-link").count(),0);
});

test("zoom aligns the gutter, syntax and textarea without changing the source or notebook",async t=>{
  const {page,editor,key,draft}=await workspace(t);
  const sql="-- Weekly distance\n".repeat(30)+"SELECT 91 AS miles";
  await draft(sql);
  const size=async()=>{
    const [input,paint,lines]=await page.evaluate(()=>["sql","paint","lines"].map(id=>{
      const style=getComputedStyle(document.getElementById(id));
      return [parseFloat(style.fontSize),style.lineHeight,style.paddingTop];
    }));
    assert.deepEqual(paint,input);
    assert.deepEqual(lines,input);
    return input[0];
  };
  assert.equal(await size(),14);
  await key("Alt+=");
  const first=await size();
  assert.ok(first>14);
  await key("Alt+Shift+=");
  assert.ok(await size()>first);
  for (let i=0;i<12;i++) await key("Alt+=");
  assert.equal(await size(),24);
  assert.deepEqual(await page.evaluate(async()=>[localStorage.length,sessionStorage.length,(await indexedDB.databases()).length]),[0,0,0]);
  await key("Control+End");
  await page.waitForFunction(()=>{
    const top=id=>document.getElementById(id).scrollTop;
    return top("sql")>0 && top("sql")===top("paint") && top("sql")===top("lines");
  });
  for (let i=0;i<16;i++) await key("Alt+-");
  assert.equal(await size(),10);
  await key("Alt+0");
  assert.equal(await size(),14);
  assert.equal(await editor.inputValue(),sql);
  await page.click("#newMenu");
  await page.click("#newNotebook");
  await page.locator("#notebookName").press("Enter");
  const cell=page.locator(".nb-cell textarea").first();
  const font=()=>cell.evaluate(el=>getComputedStyle(el).fontSize);
  const before=await font();
  await cell.press("Alt+=");
  assert.equal(await font(),before);
  assert.equal(await size(),14);
});

test("zoom keeps the end of a long SQL line and its error visible on both axes",async t=>{
  const {page,editor,key,draft}=await workspace(t);
  const sql=Array.from({length:55},(_,i)=>"-- My test line "+(i+1)+"\n").join("")+
    "SELECT /* "+"x".repeat(180)+" */ missing_field FROM silver.rides";
  await draft(sql);
  await key("Control+Home");
  await key("Control+End");
  // The syntax layer mirrors the textarea. Measure real glyphs against the
  // usable viewport, excluding the scrollbars on both axes.
  const measure=token=>editor.evaluate(async (input,token)=>{
    await new Promise(requestAnimationFrame);
    const paint=document.getElementById("paint"),lines=document.getElementById("lines");
    const walker=document.createTreeWalker(paint,NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node=walker.currentNode,start=node.data.indexOf(token);
      if (start<0) continue;
      const range=new Range();
      range.setStart(node,start);
      range.setEnd(node,start+token.length);
      const text=range.getBoundingClientRect(),box=input.getBoundingClientRect();
      return {size:getComputedStyle(input).fontSize,top:input.scrollTop,left:input.scrollLeft,
        width:input.clientWidth,height:input.clientHeight,
        synced:paint.scrollTop===input.scrollTop && paint.scrollLeft===input.scrollLeft && lines.scrollTop===input.scrollTop,
        margins:[text.left-box.left,text.top-box.top,box.left+input.clientWidth-text.right,box.top+input.clientHeight-text.bottom]};
    }
    throw Error("Missing syntax token: "+token);
  },token);
  const initial=await measure("silver.rides");
  for (let i=0;i<9;i++) await key("Alt+=");
  assert.equal(await editor.evaluate(el=>el.selectionEnd),sql.length);
  const end=await measure("silver.rides");
  await key("Alt+0");
  await key("Escape");
  await key("t");
  await key("Home");
  await key("Enter");
  assert.notEqual(await editor.inputValue(),sql);
  for (let i=0;i<9;i++) await key("Alt+=");
  await key("Escape");
  await key("t");
  await key("End");
  await key("Enter");
  assert.equal(await editor.inputValue(),sql);
  const restored=await measure("silver.rides");
  await key("Control+Enter");
  await page.locator("#notice",{hasText:"missing_field"}).waitFor();
  assert.equal(await editor.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),"missing_field");
  const error=await measure("missing_field");
  for (const result of [end,restored,error]) {
    assert.equal(result.size,"23px");
    assert.ok(result.synced && result.top>0 && result.left>0 && Math.min(...result.margins)>=-1,JSON.stringify({initial,end,error}));
  }
});
