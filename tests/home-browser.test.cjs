const test=require("node:test");
const assert=require("node:assert/strict");
const {testPage}=require("./helpers/browser.cjs");
const {openHome}=require("../scripts/capture-start.cjs");
const {captureTaxi}=require("../scripts/capture-taxi.cjs");
const {captureHome}=require("../scripts/capture-home.cjs");

async function setup(t,options={}) {
  const page=await testPage(t,options);
  page.setDefaultTimeout(12000);
  const errors=[],workers=[];
  page.on("worker",worker=>workers.push(worker));
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",req=>{
    if (!/^(file|blob|data):/.test(req.url())) errors.push(req.url());
  });
  t.after(()=>assert.deepEqual(errors,[]));
  return {page,workers};
}

test("a clean visit starts without a worker or storage and runs Cycling only on request",async t=>{
  const {page,workers}=await setup(t);
  await captureHome({page,open:()=>openHome(page),shot:async()=>{
    await page.click("#homeNav");
    await page.keyboard.press("Escape");
    assert.ok(await page.locator("#homeBack").isHidden());
    assert.ok(await page.locator("#tryCycling").isVisible());
    assert.equal(await page.getByRole("button",{name:"Import files",exact:true}).count(),1);
    for(const id of ["homeOpen","import","homePipeline"]) {
      await page.click("#"+id);
      await page.locator("#dialog").waitFor();
      await page.keyboard.press("Escape");
      assert.equal(await page.evaluate(()=>document.activeElement.id),id);
    }
    assert.equal(workers.length,0);
    assert.deepEqual(await page.evaluate(async()=>[(await indexedDB.databases()).length,localStorage.length]),[0,0]);
  }});
  assert.ok(workers.length);
});

test("the NYC example reconciles the join and distinguishes revised inputs from a broken check",async t=>{
  const {page}=await setup(t);
  await captureTaxi({page,open:()=>openHome(page),shot:async()=>{}});
  // The tiny extract has a missing distance and a zero-distance trip. Only
  // the historical reference check should fail, even for all-null groups.
  await page.click("#jobsNav");
  await page.click("#runNow");
  await page.locator("#jobs .jobRuns tbody tr",{hasText:"Failed"}).waitFor();
  const failed=page.locator("#jobs .jobTasks tbody tr",{hasText:"Failed"});
  assert.deepEqual(await failed.locator("button").allTextContents(),["Match the captured January sample"]);
});

test("Home preserves the active draft, caret and previous result through menu cancellation and Recents",async t=>{
  const {page,workers}=await setup(t);
  await openHome(page);
  await page.click("#homeQuery");
  const sql=page.locator("#sql");
  assert.equal(await sql.inputValue(),"");
  assert.equal(workers.length,0);
  await sql.fill("SELECT 42 AS answer");
  await page.click("#run");
  await page.locator("#results td").first().waitFor();
  const edit="SELECT 43 AS answer";
  await sql.fill(edit);
  await sql.press("Shift+ArrowLeft");
  const home=page.locator("#homeItems .home-item");
  for(const [viaBack,example] of [[true,"#tryCycling"],[false,"#tryCycling"],[false,"#tryTaxi"]]) {
    await page.click("#homeNav");
    assert.equal(await home.count(),1);
    assert.match(await home.innerText(),/Draft/);
    await page.click(example);
    await page.getByRole("heading",{name:example==="#tryCycling"?"Replace this session?":"NYC after dark",exact:true}).waitFor();
    await page.keyboard.press("Escape");
    if(viaBack) await page.keyboard.press("Escape");
    else await home.click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),"sql");
    assert.equal(await sql.inputValue(),edit);
    assert.equal(await sql.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),"r");
    assert.equal(await page.locator("#results td").first().innerText(),"42");
    assert.ok(await page.locator("#previousRun").isVisible());
  }
});

test("new actions and favorites stay keyboard accessible on narrow screens",async t=>{
  const {page}=await setup(t,{viewport:{width:320,height:745},colorScheme:"dark"});
  await openHome(page);
  for(const width of [320,625,768,1024]) {
    await page.setViewportSize({width,height:745});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const items=page.locator(".workspaceViews button");
    const rows=await items.evaluateAll(list=>list.map(b=>b.getBoundingClientRect().top));
    if(width<=650) assert.equal(new Set(rows).size,3);
  }
  await page.setViewportSize({width:320,height:745});
  await page.locator("#tryTaxi").press("Enter");
  assert.ok(await page.locator("#dialog").evaluate(d=>d.scrollWidth<=d.clientWidth));
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(()=>document.activeElement.id),"tryTaxi");
  await page.locator("#newMenu").press("Enter");
  assert.deepEqual(await page.locator("#newItems button").allTextContents(),
    ["SQL query","Notebook","Dashboard","Folder","Job","Pipeline","Add data"]);
  await page.keyboard.press("ArrowUp");
  assert.equal(await page.evaluate(()=>document.activeElement.id),"newData");
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(()=>document.activeElement.id),"newMenu");
  await page.click("#homeNotebook");
  await page.locator("#notebookName").fill("Weekly analysis");
  await page.keyboard.press("Enter");
  await page.click("#homeNav");
  await page.locator("#homeItems .object-star").press("Enter");
  await page.click("#homeFavorites");
  await page.locator("#homeItems .home-item").press("Enter");
  assert.equal(await page.inputValue("#notebookName"),"Weekly analysis");
  await page.click("#homeNav");
  await page.keyboard.press("Control+f");
  assert.ok(await page.locator("#dialog").isHidden());
  await page.locator("#homeBrowse").press("Enter");
  assert.equal(await page.evaluate(()=>document.activeElement.id),"objectFind");
});
