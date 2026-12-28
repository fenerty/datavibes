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
  // Count actual dispatches, even when a different tab would hide the result.
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    window.runs=0;
    Worker.prototype.postMessage=function(message,...args) {
      if (message.op==="run") window.runs++;
      return send.call(this,message,...args);
    };
  });
  const dialog=page.locator("#dialog"),input=dialog.getByRole("searchbox"),hits=dialog.locator("#matches button");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const key=k=>page.keyboard.press(k);
  async function search(term) {
    await key("Control+k");
    assert.equal(await input.inputValue(),"");
    await command("Code & notes");
    assert.ok(await input.evaluate(el=>el===document.activeElement));
    await input.fill(term);
  }
  async function selected(editor,source,term) {
    const at=source.lastIndexOf(term);
    await dialog.waitFor({state:"hidden"});
    assert.deepEqual(await editor.evaluate(el=>[el===document.activeElement,el.selectionStart,el.selectionEnd,el.value]),
      [true,at,at+term.length,source]);
  }
  return {page,dialog,input,hits,key,command,search,selected};
}

test("Code & notes searches only saved SQL and opens the exact hit or its saved comparison",async t=>{
  const {page,dialog,input,hits,key,command,search,selected}=await workspace(t);
  const editor=page.locator("#sql");
  await page.click("#workspaceNav");
  await page.click("#createObject");
  await page.locator("#objectKinds").getByRole("button",{name:"Folder"}).click();
  await dialog.getByLabel("Name",{exact:true}).fill("Cycling");
  await command("Create");
  await page.click("#newMenu");
  await page.click("#newQuery");
  const saved="-- [Ride.+]\n-- İ 🚲\nSELECT :token, 'private_' || 'output' /* <img> [RIDE.+] */";
  await editor.fill(saved);
  await page.click("#saveQuery");
  await dialog.getByLabel("Name",{exact:true}).fill("Trip check");
  await command("Save");
  await page.getByLabel("Value for token").fill("private_parameter");
  await page.click("#run");
  await page.locator("#results tbody td").first().waitFor();
  assert.deepEqual(await page.locator("#results tbody td").allTextContents(),["private_parameter","private_output"]);
  await search("private_parameter");
  assert.equal(await hits.count(),0);
  await input.fill("private_output");
  assert.equal(await hits.count(),0);
  await dialog.locator("#close").click();

  await page.getByRole("button",{name:"Close Trip check"}).click();
  await page.click("#newMenu");
  await page.click("#newQuery");
  await editor.fill("SELECT 91 AS private_history");
  await page.click("#run");
  await page.locator("#results td",{hasText:"91"}).first().waitFor();
  await editor.fill("SELECT 1 AS private_draft");
  await key("Control+k");
  await input.fill("[ride.+]");
  assert.equal(await hits.count(),0,"Default search must not expose source");
  await command("Code & notes");
  assert.equal(await hits.count(),2);
  const second=hits.nth(1);
  const label=await second.innerText();
  for (const part of ["Trip check","Query","Workspace / Cycling","Line 3","<img> [RIDE.+]"]) assert.ok(label.includes(part),label);
  assert.equal(await dialog.locator("#matches img").count(),0);
  await input.fill("private_");
  // The literal prefix occurs in saved SQL. The other values never belong in search.
  assert.equal(await hits.count(),1);
  assert.doesNotMatch(await hits.innerText(),/private_(history|draft|output|parameter)/);
  await input.fill("[ride.+]");
  await key("ArrowDown");
  await key("ArrowDown");
  assert.ok(await second.evaluate(el=>el===document.activeElement));
  await key("Enter");
  await selected(editor,saved,"[RIDE.+]");
  assert.equal(await page.innerText("#run"),"Run");
  await page.click("#newMenu");
  await page.click("#newQuery");
  await page.locator("#openTabs").getByTitle("Trip check",{exact:true}).click();
  // Returning to a tab must not turn a search highlight into runnable SQL.
  const at=saved.indexOf("[RIDE.+]");
  assert.deepEqual(await editor.evaluate(el=>[el.selectionStart,el.selectionEnd]),[at,at]);
  assert.equal(await page.innerText("#run"),"Run");

  const working="SELECT 36 AS private_working";
  await editor.fill(working);
  await search("private_working");
  assert.equal(await hits.count(),0);
  await input.fill("[ride.+]");
  await hits.last().click();
  const sides=dialog.locator(".sql-compare pre");
  assert.deepEqual(await sides.allTextContents(),[saved,working]);
  assert.equal(await sides.first().locator("mark.searchHit:focus").textContent(),"[RIDE.+]");
  await key("Escape");
  assert.equal(await editor.inputValue(),working);
  await page.click("#saveQuery");
  await search("[ride.+]");
  assert.equal(await hits.count(),0,"Overwritten SQL should no longer match");
  await input.fill("private_working");
  await input.press("Enter");
  await selected(editor,working,"private_working");
  assert.equal(await page.evaluate(()=>window.runs),2);
  // A search highlight is a location, not a request to run a partial statement.
  await key("Control+Enter");
  await page.locator("#results td",{hasText:"36"}).first().waitFor();
  assert.equal(await page.evaluate(()=>window.runs),3);
});

test("closed and active notebooks reveal current Markdown, SQL and Python without running cells",async t=>{
  const {page,dialog,input,hits,key,search,selected}=await workspace(t);
  const cells=page.locator(".nb-cell"),source=i=>cells.nth(i).locator("textarea");
  async function book(name) {
    await page.click("#newMenu");
    await page.click("#newNotebook");
    await page.fill("#notebookName",name);
    await key("Enter");
  }
  await book("Weekly checks");
  const sql="SELECT 91 AS total_miles",note="# Summary\n\n🚲 Count <img> carefully",python="print('ride report')";
  await source(0).fill(sql);
  await page.click("#addText");
  await source(1).fill(note);
  await page.click("#addSql");
  await cells.nth(2).getByLabel("Cell type").selectOption("python");
  await source(2).fill(python);
  await book("Other work");
  await page.getByRole("button",{name:"Close Weekly checks"}).click();
  await page.setViewportSize({width:390,height:844});
  await search("<img>");
  assert.equal(await hits.count(),1);
  const label=await hits.innerText();
  for (const part of ["Weekly checks","Notebook","Workspace","Cell 2","Line 3","Count <img>"]) assert.ok(label.includes(part),label);
  assert.equal(await dialog.locator("#matches img").count(),0);
  await key("Enter");
  await selected(source(1),note,"<img>");
  await page.keyboard.type("receipts");
  await search("<img>");
  assert.equal(await hits.count(),0);
  await input.fill("total_miles");
  await hits.click();
  await selected(source(0),sql,"total_miles");
  await search("ride report");
  await key("Enter");
  await selected(source(2),python,"ride report");
  assert.equal(await page.locator('#openTabs [title="Weekly checks"]').count(),1);
  await source(2).fill("# "+"riding ".repeat(101));
  await search("riding");
  assert.equal(await hits.count(),100);
  assert.match(await dialog.innerText(),/Narrow your search/);
  assert.match(await hits.first().getAttribute("aria-description"),/Column 3\b/);
  assert.match(await hits.nth(1).getAttribute("aria-description"),/Column 10\b/);
  await key("ArrowUp");
  assert.ok(await hits.last().evaluate(el=>el===document.activeElement));
  await key("Escape");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await page.evaluate(()=>window.runs),0);
  assert.equal(await page.locator(".nb-result td, .nb-error:visible").count(),0);
  assert.deepEqual(await page.evaluate(async()=>[localStorage.length,sessionStorage.length,(await indexedDB.databases()).length]),[0,0,0]);
});
