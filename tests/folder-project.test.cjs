const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");

test("switch an existing table to a folder, reopen multiple rules once and preserve edits",
  {timeout:120000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dv-fixtures-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const write=(name,content)=>fs.writeFileSync(path.join(dir,name),content);
  const jan="id,amount\n001,5\n001,5\n002,15\n";
  write("orders-01.csv",jan);
  write("stores-01.csv","code,store\n01,Shop\n");
  fs.mkdirSync(path.join(dir,"archive"));
  write("archive/orders-old.csv","id,amount\n999,900\n");

  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block",acceptDownloads:true});
  await page.addInitScript(()=>{window.showDirectoryPicker=undefined;});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  const click=selector=>page.locator(selector).click();
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const field=name=>dialog.getByLabel(name);
  const folder=page.locator("input[webkitdirectory]");
  async function ready() {
    await dialog.waitFor({state:"hidden"});
    await page.locator("#project:enabled").waitFor();
    assert.deepEqual(await page.locator("#notice:visible,#error:visible").allTextContents(),[]);
  }
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await click("#import");
  await dialog.locator("input[type=file]").setInputFiles({name:"orders.csv",mimeType:"text/csv",buffer:Buffer.from(jan)});
  await command("Import to Bronze");
  await ready();
  const draft="SELECT id, amount FROM bronze.orders WHERE";
  await page.locator("#sql").fill(draft);
  await click("#project");
  await command("Connect folder");
  assert.ok(await dialog.getByRole("button",{name:"Review files"}).isDisabled());
  await folder.setInputFiles(dir);
  // A failed folder change must release the old selection and match list.
  fs.mkdirSync(path.join(dir,"incompatible"));
  write("incompatible/readme.txt","No CSV or Parquet");
  await folder.setInputFiles(path.join(dir,"incompatible"));
  await page.locator("#error:visible").waitFor();
  assert.ok(await dialog.getByRole("button",{name:"Review files"}).isDisabled());
  assert.equal(await dialog.locator(".matchList details").count(),0);
  await folder.setInputFiles(dir);
  await field("Destination").first().selectOption("orders");
  await field("Filename pattern").first().fill("orders-*.csv");
  await command("Add table");
  assert.ok(await field("Destination").last().evaluate(e=>e===document.activeElement));
  await field("Destination").last().selectOption("orders");
  await field("Filename pattern").last().fill("stores-*.csv");
  await command("Review files");
  assert.match(await page.locator("#error").innerText(),/different name/);
  await field("Destination").last().selectOption("");
  await field("Bronze table").last().fill("stores");
  await field("Filename pattern").last().fill("*.csv");
  assert.match(await dialog.innerText(),/matches both/);
  await field("Filename pattern").last().fill("stores-*.csv");
  await command("Review files");
  await dialog.locator(".folderReview").waitFor();
  assert.match(await dialog.innerText(),/3 kept/);
  assert.match(await dialog.innerText(),/Replaces the single file orders.csv/);
  await field("Match records by").first().selectOption("id");
  await command("Recheck rows");
  await dialog.getByRole("button",{name:"Connect folder",exact:true}).waitFor();
  assert.match(await dialog.innerText(),/2 kept/);
  await command("Connect folder");
  await ready();
  assert.equal(await page.locator("#sql").inputValue(),draft);
  await click("#saveProject");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const json=fs.readFileSync(await download.path(),"utf8");
  assert.doesNotMatch(json,/dv-fixtures|orders-01|stores-01|archive|manifest/);
  assert.equal(JSON.parse(json).inputs[0].recordKey,"id");

  write("orders-02.csv","amount,id\n15,002\n20,003\n");
  await page.reload();
  await page.locator("#lesson").waitFor();
  await click("#project");
  await command("Open project");
  await dialog.locator("input").setInputFiles({name:"open.json",mimeType:"application/json",buffer:Buffer.from(json)});
  await command("Review project");
  await folder.waitFor({state:"attached"});
  assert.equal(await dialog.locator("input[type=file]").count(),1);
  await folder.setInputFiles(dir);
  await command("Open and run");
  await dialog.locator(".folderReview").waitFor();
  assert.match(await dialog.innerText(),/3 kept/);
  await command("Open project");
  await ready();
  assert.equal(await page.locator("#sql").inputValue(),draft);
  assert.equal(await page.locator("#results td").count(),0);

  write("orders-02.csv","id,amount\n002,900\n");
  await click("#refresh");
  await folder.setInputFiles(dir);
  await command("Review files");
  await page.locator("#error:visible").waitFor();
  assert.match(await page.locator("#error").innerText(),/conflicting/i);
  await page.keyboard.press("Escape");
  await ready();
  await click("#newMenu");
  await click("#newQuery");
  await page.locator("#sql").fill("SELECT count(*), sum(amount::INTEGER) FROM bronze.orders");
  await click("#run");
  await ready();
  assert.deepEqual(await page.locator("#results tbody td").allTextContents(),["3","40"]);

  // Refresh the folder twice with the notebook in front. A preview from
  // the previous month must never survive or trigger an automatic rerun.
  await click("#notebook");
  await page.fill("#notebookName","Check the month");
  await page.press("#notebookName","Enter");
  const query="SELECT count(*), sum(amount::INTEGER) FROM bronze.orders";
  await page.fill(".nb-cell textarea",query);
  await click("#runAll");
  await ready();
  assert.deepEqual(await page.locator(".nb-result td").allTextContents(),["3","40"]);
  write("orders-02.csv","id,amount\n002,15\n003,20\n004,60\n");
  for (let i=0;i<2;i++) {
    await click("#refresh");
    await folder.setInputFiles(dir);
    await command("Review files");
    await dialog.locator(".folderReview").waitFor();
    await command("Apply refresh");
    await ready();
    assert.equal(await page.inputValue("#notebookName"),"Check the month");
    assert.equal(await page.inputValue(".nb-cell textarea"),query);
    assert.equal(await page.locator(".nb-result td").count(),0);
    await click("#runAll");
    await ready();
    assert.deepEqual(await page.locator(".nb-result td").allTextContents(),["4","100"]);
  }

  await click("#project");
  await command("Clear workspace");
  await command("Clear workspace");
  await ready();
  assert.ok(await page.locator("#refresh").isHidden());
  assert.equal(await page.locator(".nb-cell").count(),0);
  assert.equal(await page.inputValue("#notebookName"),"");
  assert.deepEqual(errors,[]);
});
