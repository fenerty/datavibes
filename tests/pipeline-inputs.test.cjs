const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");

const csv=(name,text)=>({name,mimeType:"text/csv",buffer:Buffer.from(text)});
async function workspace(t) {
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  const errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push(r.url());});
  page.setDefaultTimeout(18000);
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  const dialog=page.locator("#dialog");
  const choose=files=>dialog.locator("input[type=file]").setInputFiles(files);
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  return {page,dialog,choose,command};
}

test("standalone CSV never skips the header or collapses a malformed table to one column",
  {timeout:120000},async t=>{
    const {page,dialog,choose,command}=await workspace(t);
    await page.click("#import");
    const warning=dialog.locator(".import-preview .warning");
    for (const text of [
      "id,n\n1,2,3\nPRIVATE,5,6\n",
      "id,n\n1,2\nPRIVATE\n4,5\n",
      'id,n\n"PRIVATE,2\n4,5\n',
      "\nPRIVATE,2\n3,4\n"
    ]) {
      await choose(csv("bad.csv",text));
      await warning.waitFor();
      assert.match(await warning.innerText(),/CSV header/);
      assert.doesNotMatch(await warning.innerText(),/PRIVATE|strict_mode/);
    }
    await command("Import to Bronze");
    await dialog.locator("#error:visible").waitFor();
    assert.match(await dialog.innerText(),/CSV header/);
    await command("Cancel");
    assert.match(await page.innerText("#results"),/91/);

    await page.click("#import");
    const files=[
      csv("orders.csv",'\ufeffid,"item, label"\n001,"first,\nsecond"\n#002,"a ""quote"""\n'),
      csv("returns.csv","id;amount\n001;4,50\n"),
      csv("tabs.csv","id\titem\n001\tshirt\n"),
      csv("alone.csv",'"Last, first"\n"Doe, Sam"\n')
    ];
    await choose(files);
    const cells=dialog.locator(".import-preview tbody td");
    for(const [i,values] of [["001","first,\nsecond","#002",'a "quote"'],["001","4,50"],["001","shirt"],["Doe, Sam"]].entries()) {
      await command(files[i].name);
      await cells.first().waitFor();
      assert.deepEqual(await cells.allTextContents(),values);
    }
    await command("Import to Bronze");
    await page.locator("#next:enabled").waitFor();
    assert.deepEqual(await page.locator("#results tbody td").allTextContents(),["001","first,\nsecond","#002",'a "quote"']);
  });

test("Prepare recognizes invisible keys and keeps the exact older Silver rule when reopening",
  {timeout:90000},async t=>{
    const {page,dialog,choose,command}=await workspace(t);
    const file=csv("orders.csv",'id,amount\n"\ufeff",31\n"\u00a0",52\n"\t",15\n004,9\n');
    const ready=()=>page.locator("#next:visible:enabled").waitFor();
    const next=async()=>{await page.click("#next");await ready();};
    const run=async()=>{await page.click("#run");await ready();};
    const setting=name=>page.locator("#settings").getByLabel(name);
    await page.click("#import");
    await choose(file);
    await command("Import to Bronze");
    await ready();
    await next();
    await setting("Check repeats").check();
    await run();
    assert.match(await page.innerText("#statuses"),/1 accepted.*3 missing keys/s);
    await setting("Filter rows").check();
    await setting("Comparison").selectOption("blank");
    await run();
    assert.equal(await page.locator("#results tbody tr").count(),3);
    await setting("Comparison").selectOption("present");
    await run();
    assert.equal(await page.locator("#results tbody tr").count(),1);
    await next();
    assert.match(await page.innerText("#answer"),/^9 amount/);
    await next();

    await page.click("#saveProject");
    const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    const saved=JSON.parse(fs.readFileSync(await download.path(),"utf8"));
    const silver=saved.views.find(v=>v.layer==="silver");
    silver.sql=silver.sql.replaceAll("[[:space:]\\p{Z}\\x{FEFF}]*","[[:space:]]*");
    assert.equal(silver.sql.split("[[:space:]]*").length,3);
    await page.reload();
    await page.locator("#lesson").waitFor();
    await page.click("#project");
    await command("Open project");
    await choose({name:"prior.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await command("Review project");
    await dialog.getByRole("heading",{name:"Review project"}).waitFor();
    await choose(file);
    await command("Open and run");
    await dialog.waitFor({state:"hidden"});
    await ready();
    await page.click("#steps .silver");
    await ready();
    assert.equal(await page.inputValue("#sql"),silver.sql);
  });
