const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {launch}=require("../cli/runner.cjs");
const {captureBranches,samples}=require("../scripts/capture-branches.cjs");

async function workspace(t){
  const browser=await launch();
  const errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(18000);
  page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("Unexpected network request");});
  page.on("pageerror",e=>errors.push(e.message));
  const open=async()=>{
    await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
    await page.locator("#lesson").waitFor();
  };
  const dialog=page.locator("#dialog");
  const button=(area,name)=>area.getByRole("button",{name,exact:true}).click();
  const command=name=>button(dialog,name);
  const choose=name=>button(page.locator("#flowGraph"),name);
  const action=name=>button(page.locator("#flowActions"),name);
  const preview=name=>button(page.locator("#flowPreview"),name);
  const ready=()=>page.locator("#next:visible:enabled").waitFor();
  const hidden=()=>dialog.waitFor({state:"hidden"});
  const run=async()=>{await page.click("#run");await ready();};
  const rows=()=>page.locator("#results tbody tr").evaluateAll(rs=>rs.map(r=>Array.from(r.cells,c=>c.innerText)));
  const select=async name=>{await choose(name);await ready();};
  const input=async(key,counts)=>{
    const title=page.locator("#flowInput .flowCount");
    await title.filter({hasText:key}).waitFor();
    assert.equal(await title.locator("span").innerText(),counts);
  };
  async function save(){
    await page.click("#saveProject");
    const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return fs.readFileSync(await download.path());
  }
  return {page,open,dialog,command,choose,action,preview,ready,hidden,run,rows,select,input,save};
}

test("the graph previews a newly selected right input before its first run", {timeout:90000},async t=>{
  const {page,open,dialog,command,choose,ready,hidden,run,input}=await workspace(t);
  const set=(label,value)=>page.locator("#settings").getByLabel(label).selectOption(value);
  await open();
  await page.click("#newMenu");
  await page.click("#newData");
  const files={...samples,"adjustments.csv":"order_id,adjustment\n01,8\n02,2\n"};
  await dialog.locator("input[type=file]").setInputFiles(Object.entries(files).map(([name,data])=>
    ({name,mimeType:"text/csv",buffer:Buffer.from(data)})));
  await command("Import to Bronze");
  await hidden();
  await ready();
  await page.click("#flowMap");
  await set("Combine tables","left");
  await choose("bronze.refunds");
  await input("bronze.refunds","4 rows in");
  await set("Left column","order_id");
  await set("Right column","order_id");
  await run();
  await set("Right table","bronze.adjustments");
  await set("Right column","order_id");
  await choose("bronze.adjustments");
  await input("bronze.adjustments","2 rows in");
  assert.match(await page.locator("#flowInput table").innerText(),/adjustment/);
  await run();
  await choose("bronze.adjustments");
  await input("bronze.adjustments","2 rows in → 6 rows out");
});

test("branch a saved Silver, compare both inputs, reopen and safely update both Gold outputs",
  {timeout:120000},async t=>{
  const {page,open,dialog,command,choose,action,preview,ready,hidden,run,rows,select,input,save}=await workspace(t);
  await captureBranches({page,open,firstOnly:true,shot:async()=>{}});
  const monthly=await rows();
  await action("+ Branch");
  await ready();
  await page.getByLabel("Gold view name").fill("lines_by_store");
  await page.locator("#settings").getByLabel("Group by").selectOption("store");
  await run();
  const counts=[["E","3"],["W","1"]];
  assert.deepEqual(await rows(),counts);
  await page.click("#next");
  await page.locator("#finish").filter({hasText:"gold.lines_by_store"}).waitFor();
  assert.match(await page.locator("#flowGraph .jobNode[aria-current]").innerText(),/Saved/);
  await preview("Input");
  await input("silver.sales_lines","4 rows in → 2 rows out");
  assert.equal(await page.locator("#flowGraph .jobNode[aria-current]").getAttribute("aria-label"),"lines_by_store");
  await preview("Output");
  assert.deepEqual(await rows(),counts);
  await select("sales_by_store");
  assert.deepEqual(await rows(),monthly);
  // A direct jump from Gold to one Bronze input hasn't executed the join.
  // Selecting its output should run the generated step and show all six lines.
  await choose("bronze.sales");
  await input("bronze.sales","6 rows in");
  await select("Left join");
  assert.equal((await rows()).length,6);
  await choose("bronze.sales");
  await input("bronze.sales","6 rows in → 6 rows out");
  await choose("bronze.refunds");
  await input("bronze.refunds","4 rows in → 6 rows out");
  await select("lines_by_store");
  assert.deepEqual(await rows(),counts);

  const sql="SELECT store, count(cost::INTEGER) AS lines FROM silver.sales_lines GROUP BY store ORDER BY store";
  await page.click("#flowSql");
  await page.fill("#sql",sql);
  await run();
  await action("Update gold.lines_by_store");
  await command("Update view");
  await hidden();
  await page.click("#flowMap");
  await select("sales_by_store");
  const buffer=await save();
  await page.reload();
  await page.locator("#lesson").waitFor();
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input[type=file]").setInputFiles({name:"sales.json",mimeType:"application/json",buffer});
  await command("Review project");
  await dialog.getByRole("heading",{name:"Review project"}).waitFor();
  for(const [i,[name,data]] of Object.entries(samples).entries()){
    await dialog.locator("input[type=file]").nth(i).setInputFiles({name,mimeType:"text/csv",buffer:Buffer.from(data)});
  }
  await command("Open and run");
  await hidden();
  await ready();
  assert.deepEqual(await rows(),monthly);
  await choose("lines_by_store");
  assert.equal(await page.inputValue("#sql"),sql);
  await run();
  assert.deepEqual(await rows(),counts);
  await preview("Input");
  await input("silver.sales_lines","4 rows in → 2 rows out");

  await select("sales_lines");
  const original=await page.inputValue("#sql");
  await page.click("#flowSql");
  await page.fill("#sql","SELECT store FROM bronze.sales");
  await run();
  await action("Update silver.sales_lines");
  for(const key of ["gold.lines_by_store","gold.sales_by_store"])
    assert.ok((await dialog.innerText()).includes(key));
  await command("Update view");
  await dialog.locator("#error").waitFor();
  await command("Cancel");
  // A parent can still bind successfully while breaking just one consumer.
  // The candidate must evaluate the dependent cast before changing views.
  await page.fill("#sql","SELECT * REPLACE ('bad' AS cost) FROM ("+original+") pre");
  await run();
  await action("Update silver.sales_lines");
  await command("Update view");
  await dialog.locator("#error").waitFor();
  assert.match(await dialog.locator("#error").innerText(),/lines_by_store/);
  await command("Cancel");
  assert.equal(JSON.parse(await save()).views.find(v=>v.name==="sales_lines").sql,original);

  await page.click("#useControls");
  await ready();
  await page.locator("#settings").getByLabel("Filter value",{exact:true}).fill("10");
  await run();
  await action("Update silver.sales_lines");
  await command("Update view");
  await hidden();
  await ready();
  await page.click("#flowMap");
  await select("sales_by_store");
  assert.deepEqual((await rows()).map(r=>Number(r[2])),[12,10,20]);
  await choose("lines_by_store");
  assert.equal(await page.inputValue("#sql"),sql);
  await run();
  assert.deepEqual(await rows(),[["E","2"],["W","1"]]);
  await page.click("#flowSql");
  await page.click("#useControls");
  await ready();
  await action("Update gold.lines_by_store");
  await command("Update view");
  await hidden();
  await ready();
  const reverted=JSON.parse(await save());
  assert.notEqual(reverted.views.find(v=>v.name==="lines_by_store").sql,sql);
  assert.equal(reverted.workspace.drafts.filter(d=>d.sql===sql).length,1);
});

test("a count branch survives dropping an unused measure, then its path can be removed without deleting views",
  {timeout:90000},async t=>{
  const {page,open,dialog,command,action,ready,hidden,run,save,rows,select}=await workspace(t);
  await open();
  await page.click("#newMenu");
  await page.click("#newData");
  await dialog.locator("input[type=file]").setInputFiles({name:"sales.csv",mimeType:"text/csv",buffer:Buffer.from(samples["sales.csv"])});
  await command("Import to Bronze");
  await hidden();
  await ready();
  await page.click("#next");
  await ready();
  await page.getByLabel("Silver view name").fill("sales_lines");
  await page.click("#next");
  await ready();
  await page.getByLabel("Gold view name").fill("counts");
  await page.locator("#settings").getByLabel("Group by").selectOption("store");
  await run();
  await page.click("#next");
  await page.locator("#finish").waitFor();
  const before=JSON.parse(await save());
  assert.equal(before.workspace.pipeline.steps[2].measure,"order_id");
  await page.click("#steps .silver");
  await ready();
  await page.fill("#sql","SELECT store FROM bronze.sales");
  await run();
  await action("Update silver.sales_lines");
  await command("Update view");
  await hidden();
  await page.click("#flowMap");
  await select("counts");
  assert.deepEqual(await rows(),[["E","4"],["W","2"]]);
  await action("+ Branch");
  await ready();
  await page.click("#project");
  await command("Remove path");
  assert.equal(await dialog.getByRole("button",{name:"Remove path"}).isDisabled(),true);
  await dialog.getByLabel("Other pipeline").selectOption("0");
  await command("Cancel");
  await command("Remove path");
  await dialog.getByLabel("Other pipeline").selectOption("0");
  await command("Remove path");
  await page.keyboard.press("Escape");
  const after=JSON.parse(await save());
  assert.equal(after.workspace.others.length,0);
  assert.deepEqual(after.views.find(v=>v.layer==="gold"),before.views.find(v=>v.layer==="gold"));
  assert.equal(await page.locator("#flowGraph").getByRole("button",{name:"counts",exact:true}).count(),0);
});
