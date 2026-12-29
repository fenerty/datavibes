const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {testPage}=require("./helpers/browser.cjs");

async function demo(t,width){
  const page=await testPage(t,{viewport:{width,height:850}});
  page.setDefaultTimeout(12000);
  const issues=[];
  page.on("pageerror",e=>issues.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url()))issues.push(r.url());});
  t.after(()=>assert.deepEqual(issues,[]));
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  return page;
}

test("schema-only edits, prior result, frozen view inputs, history scope and project round trip",async t=>{
  const page=await demo(t,1360);
  const dialog=page.locator("#dialog"),sql=page.locator("#sql"),scope=page.locator("#querySchema");
  const click=(where,name)=>where.getByRole("button",{name,exact:true}).click();
  const command=name=>click(dialog,name);
  const done=()=>dialog.waitFor({state:"hidden"});
  const short="SELECT count(*) AS total FROM rides";
  const check=async expected=>{
    await page.locator("#run:enabled").click();
    await page.locator("#previousRun").waitFor({state:"hidden"});
    await page.locator("#results tbody td").filter({hasText:new RegExp("^"+expected+"$")}).waitFor();
    assert.deepEqual(await page.locator("#results tbody td").allTextContents(),[String(expected)]);
  };
  await page.click("#newMenu");
  await page.click("#newQuery");
  assert.equal(await scope.inputValue(),"");
  await scope.selectOption("silver");
  await sql.fill("SELECT * FROM rides WHERE dv_status='accepted'");
  await page.click("#saveView");
  await dialog.getByRole("combobox",{name:"Schema",exact:true}).selectOption("gold");
  await dialog.getByLabel("View name").fill("rides");
  await command("Save view");
  await done();
  await page.locator("#run:enabled").waitFor();
  await page.click("#newMenu");
  await page.click("#newQuery");
  await scope.selectOption("silver");
  await sql.fill(short);
  await check(6);
  await page.click("#saveQuery");
  await dialog.getByLabel("Name",{exact:true}).fill("Ride count");
  await command("Save");
  await done();
  await scope.selectOption("gold");
  await page.locator("#previousRun:visible").waitFor();
  assert.equal(await page.locator("#results tbody td").innerText(),"6");
  assert.ok(await page.locator("#download").isHidden());
  await check(5);
  await sql.evaluate(el=>{el.focus();el.setSelectionRange(el.value.length-5,el.value.length);});
  await page.click("#historyNav");
  const rows=page.locator("#historyList tbody tr");
  const old=rows.filter({hasText:"Schema silver"}).filter({hasText:short});
  await old.locator(".history-link").click();
  const detail=page.locator("#historyDetail");
  assert.equal(await detail.locator(".history-sql").innerText(),short);
  await click(detail,"Open in editor");
  assert.equal(await scope.inputValue(),"silver");
  assert.equal(await sql.evaluate(el=>el.selectionStart===el.selectionEnd),true);
  await check(6);
  await page.click("#saveProject");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const spec=JSON.parse(fs.readFileSync(await download.path(),"utf8"));
  assert.equal(spec.version,25);
  const saved=spec.workspace.drafts.find(d=>d.title==="Ride count");
  assert.equal(saved.querySchema,"gold");
  assert.equal(saved.originalQuerySchema,"silver");
  assert.equal(saved.sql,short);
  assert.match(spec.views.find(v=>v.layer==="gold" && v.name==="rides").sql,/"?silver"?\./);
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input[type=file]").setInputFiles({name:"rides.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(spec))});
  await command("Review project");
  await command("Open and run");
  await done();
  assert.equal(await scope.inputValue(),"silver");
  await check(6);
});

test("long schema names remain distinguishable after execution and when comparing at 320px",async t=>{
  const page=await demo(t,320);
  const dialog=page.locator("#dialog");
  const scopes=["ca","pa"].map(code=>"quarterly_unsigned_annual_renewals_"+"a".repeat(20)+"_"+code);
  await page.click("#browse");
  for(const name of scopes){
    await page.click("#createSchema");
    await dialog.getByLabel("Schema name").fill(name);
    await dialog.getByRole("button",{name:"Create",exact:true}).click();
  }
  await page.click("#browse");
  await page.fill("#sql","SELECT 1 AS value");
  await page.selectOption("#querySchema",scopes[0]);
  await page.click("#run");
  await page.locator("#metrics").filter({hasText:scopes[0]}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  for(const id of ["details","queryPlan"]){
    await page.click("#"+id);
    const description=dialog.locator("p").filter({hasText:scopes[0]});
    assert.ok(await description.evaluate(e=>e.scrollWidth<=e.clientWidth));
    await page.keyboard.press("Escape");
  }
  await page.click("#saveQuery");
  await dialog.getByLabel("Name",{exact:true}).fill("Compare schema");
  await dialog.getByRole("button",{name:"Save",exact:true}).click();
  await page.selectOption("#querySchema",scopes[1]);
  await page.click("#compareQuery");
  for(const name of scopes){
    const caption=dialog.locator(".sql-compare p").filter({hasText:name});
    assert.ok(await caption.evaluate(e=>e.scrollWidth<=e.clientWidth));
  }
});
