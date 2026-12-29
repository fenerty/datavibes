const test=require("node:test");
const assert=require("node:assert/strict");
const {openCatalogRelation}=require("../scripts/capture-catalog.cjs");
const path=require("node:path");
const fs=require("node:fs");
const {pathToFileURL}=require("node:url");
const {testPage}=require("./helpers/browser.cjs");

async function setup(t,viewport={width:1360,height:850}) {
  const issues=[];
  const page=await testPage(t,{viewport});
  t.after(()=>assert.deepEqual(issues,[]));
  page.setDefaultTimeout(18000);
  page.on("pageerror",e=>issues.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) issues.push(r.url());});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const closed=()=>dialog.waitFor({state:"hidden"});
  async function save(){
    await page.click("#saveProject");
    const [file]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    await closed();
    return JSON.parse(fs.readFileSync(await file.path(),"utf8"));
  }
  async function open(spec){
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[type=file]').setInputFiles({
      name:"sales.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(spec))});
    await command("Review project");
    await command("Open and run");
    await closed();
  }
  return {page,dialog,command,open,save,closed};
}

test("create schemas without retiring output, save a named view and reopen its definition",
  {timeout:90000},async t=>{
  const {page,dialog,command,open,save,closed}=await setup(t);
  const name=dialog.getByLabel("Schema name"),schema=dialog.getByRole("combobox",{name:"Schema",exact:true});
  const input=dialog.getByLabel("View name");
  const sql=await page.inputValue("#sql");
  await page.fill("#find","missing_field");
  assert.equal(await page.locator("#tree").innerText(),"No matches");
  await page.locator("#createSchema").press("Enter");
  await name.fill("session");
  await command("Create");
  assert.match(await dialog.getByRole("alert").innerText(),/reserved/i);
  assert.equal(await name.inputValue(),"session");
  await name.fill("GOLD");
  await name.press("Enter");
  assert.match(await dialog.getByRole("alert").innerText(),/already exists/);
  await name.fill(" Select ");
  await name.press("Enter");
  await closed();
  assert.equal(await page.inputValue("#find"),"");
  await page.locator('[data-schema="select"] summary:focus').waitFor();
  assert.ok(await page.locator('[data-schema="select"] .layerHint').isVisible());
  assert.equal(await page.inputValue("#sql"),sql);
  assert.deepEqual(await page.locator("#results tbody td:last-child").allTextContents(),["104","91","78"]);

  await page.fill("#sql","SELECT 77 AS amount");
  await page.click("#saveView");
  await schema.selectOption("bronze");
  await input.fill("rides_a");
  assert.ok(await dialog.getByRole("button",{name:"Save view",exact:true}).isDisabled());
  assert.match(await dialog.innerText(),/table named bronze\.rides_a/);
  await schema.selectOption("select");
  await input.fill("order");
  await command("Save view");
  await closed();
  await page.locator("#results td").filter({hasText:"77"}).waitFor();
  assert.match(await page.inputValue("#sql"),/"select"\."order"/);
  const order=page.locator('[data-relation="select.order"]');
  await openCatalogRelation(page,"select.order");
  await page.getByRole("button",{name:"Edit definition",exact:true}).click();
  await page.fill("#sql","SELECT 88 AS amount");
  await page.click("#saveView");
  assert.equal(await schema.inputValue(),"select");
  assert.equal(await input.inputValue(),"order");
  await command("Replace view");
  await closed();
  await page.locator("#results td").filter({hasText:"88"}).waitFor();
  const project=await save();
  assert.equal(project.version,23);
  assert.equal(project.views.find(v=>v.layer==="select").sql,"SELECT 88 AS amount");
  await open(project);
  assert.equal(await order.locator(".relationName").getAttribute("title"),"View · select.order");
});

test("an empty schema fits a narrow Catalog and survives a project round trip",async t=>{
  const {page,dialog,command,open,save,closed}=await setup(t,{width:320,height:760});
  await page.click("#project");
  await command("Clear workspace");
  await command("Clear workspace");
  await page.click('[data-panel="columns"]');
  await page.locator("#inspect").getByRole("button",{name:"Create schema"}).click();
  const name="s".repeat(63);
  await dialog.getByLabel("Schema name").fill(name);
  await command("Create");
  await closed();
  const heading=page.locator("#tree summary").filter({hasText:name});
  await heading.waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const project=await save();
  assert.equal(project.version,27);
  assert.deepEqual(project.schemas,["default",name]);
  await open(project);
  if (await heading.isHidden()) await page.click("#browse");
  await heading.waitFor();
  assert.equal(await page.locator("#tree [data-relation]").count(),0);
});

test("a view in the input schema keeps its type and survives a rejected replacement",
  {timeout:90000},async t=>{
  const {page,dialog,command,open,save,closed}=await setup(t);
  const result=page.locator("#results td");
  assert.ok((await save()).version<23);
  await page.fill("#sql","SELECT 12 AS units");
  await page.click("#saveView");
  await dialog.getByLabel("Schema").selectOption("bronze");
  await dialog.getByLabel("View name").fill("rides");
  assert.match(await dialog.innerText(),/version 23/);
  await command("Save view");
  await closed();
  await result.filter({hasText:"12"}).waitFor();
  const project=await save();
  assert.equal(project.version,23);
  await open(project);
  await openCatalogRelation(page,"bronze.rides");
  assert.equal(await page.locator("#layerBadge").innerText(),"View");
  await page.getByRole("button",{name:"Edit definition"}).click();
  const invalid="SELECT units FROM bronze.missing";
  await page.fill("#sql",invalid);
  await page.click("#saveView");
  await command("Replace view");
  await dialog.getByRole("alert").waitFor();
  await command("Cancel");
  assert.equal(await page.inputValue("#sql"),invalid);
  const saved=await save();
  assert.equal(saved.views.find(v=>v.layer==="bronze").sql,"SELECT 12 AS units");
  assert.equal(saved.inputs.length,2);
});

test("reopen a later input, then keep the old catalog and draft after a cycle or downstream failure",
  {timeout:90000},async t=>{
  const {page,dialog,command,open,save,closed}=await setup(t);
  const original="SELECT '24' AS price";
  const project=await save();
  project.views.unshift(
    {layer:"silver",name:"total",sql:"SELECT sum(price::INTEGER) AS amount FROM gold.prices"},
    {layer:"gold",name:"prices",sql:original}
  );
  await open(project);
  await openCatalogRelation(page,"gold.prices");
  await page.getByRole("button",{name:"Edit definition",exact:true}).click();
  const sql=page.locator("#sql");
  for(const [candidate,message] of [
    ["SELECT amount AS price FROM silver.total",/cycle.*silver\.total.*gold\.prices/i],
    ["SELECT CASE WHEN i=50000 THEN 'private_cell' ELSE '1' END AS price FROM range(50001) t(i)",/silver\.total/]
  ]){
    await sql.fill(candidate);
    await page.click("#saveView");
    assert.match(await dialog.locator(".viewTarget").innerText(),/gold\.prices.*silver\.total/);
    await command("Replace view");
    const error=dialog.getByRole("alert");
    await error.waitFor();
    assert.match(await error.innerText(),message);
    assert.doesNotMatch(await error.innerText(),/private_cell/);
    assert.ok(await dialog.getByRole("button",{name:"Replace view"}).evaluate(b=>b===document.activeElement));
    await command("Cancel");
    assert.equal(await sql.inputValue(),candidate);
    assert.equal((await save()).views.find(v=>v.name==="prices").sql,original);
  }
  await sql.fill("SELECT '31' AS price");
  await page.click("#saveView");
  await command("Replace view");
  await closed();
  await page.locator("#results td").filter({hasText:"31"}).waitFor();
  const revised=await save();
  assert.deepEqual(revised.views.slice(0,2).map(v=>v.name),["total","prices"]);
  await open(revised);
  await page.fill("#sql","SELECT amount FROM silver.total");
  await page.click("#run");
  await page.locator("#results td").filter({hasText:"31"}).waitFor();
});

test("file aliases stay in their own schemas through inline creation, collision, reopen and selective refresh",
  {timeout:90000},async t=>{
  const {page,dialog,command,closed,save}=await setup(t);
  const csv=value=>({name:"orders.csv",mimeType:"text/csv",buffer:Buffer.from("id,total\n001,"+value+"\n")});
  await page.click("#import");
  await dialog.locator('input[type=file]').setInputFiles([csv(65),csv(9)]);
  const rows=dialog.locator(".import-files-row");
  const destination=i=>rows.nth(i).getByRole("combobox");
  const editor=dialog.getByLabel("Schema name");
  const create=async(i,name)=>{
    await destination(i).selectOption("");
    await editor.fill(name);
    await editor.press("Enter");
  };
  await destination(1).selectOption("");
  await dialog.locator(".import-preview td").filter({hasText:/^9$/}).waitFor();
  await rows.first().getByRole("button").click();
  assert.match(await dialog.locator(".newSchema").innerText(),/orders\.csv \(2\)/);
  await editor.press("Escape");
  assert.ok(await editor.isHidden());
  await create(0,"sales");
  await create(1,"returns");
  for(const i of [0,1])assert.equal(await rows.nth(i).getByRole("textbox").inputValue(),"orders");
  await destination(1).selectOption("sales");
  await rows.nth(1).getByRole("textbox").fill("orders");
  await command("Import tables");
  await dialog.locator("#error").filter({hasText:"sales.orders"}).waitFor();
  await destination(1).selectOption("returns");
  await command("Import tables");
  await closed();
  await page.locator("#next:enabled").waitFor();
  const spec=await save();
  assert.equal(spec.version,27);
  assert.equal(spec.workspace.pipeline.steps[0].layer,"sales");
  assert.deepEqual(spec.inputs.map(t=>t.layer+"."+t.name),["sales.orders","returns.orders"]);
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input[type=file]").setInputFiles({name:"orders.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(spec))});
  await command("Review project");
  const connect=(layer,amount)=>dialog.locator(".mappingRow").filter({hasText:layer+".orders"}).locator("input[type=file]").setInputFiles(csv(amount));
  await connect("returns",14);
  await connect("sales",65);
  await command("Open and run");
  await closed();
  await page.locator("#next:enabled").waitFor();
  await page.getByRole("button",{name:"SQL editor",exact:true}).click();
  const total=async expected=>{
    await page.fill("#sql",'SELECT s.id, s.total::INT - r.total::INT AS net FROM sales.orders s JOIN "returns".orders r USING (id)');
    await page.click("#run");
    await page.locator("#results td").filter({hasText:new RegExp("^"+expected+"$")}).waitFor();
    assert.deepEqual(await page.locator("#results tbody td").allTextContents(),["001",String(expected)]);
  };
  await total(51);
  await page.click("#refresh");
  await dialog.locator("label").filter({hasText:"returns.orders"}).locator("input[type=file]").setInputFiles(csv(5));
  await command("Review files");
  await command("Apply refresh");
  await closed();
  await total(60);
});
