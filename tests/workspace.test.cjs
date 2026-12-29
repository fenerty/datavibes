const test = require("node:test");
const {openCycling}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const {openCatalogRelation}=require("../scripts/capture-catalog.cjs");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const file = (name,csv) => ({name, mimeType:"text/csv", buffer:Buffer.from(csv)});
const files = [
  file("first.csv","id,amount,category\n001,12.10,Cafe\n002,8.00,Market\n003,10.00,Other\n"),
  file("second.csv","id,amount,category\n002,8.00,Market\n003,11.00,Other\n004,bad,Market\n005,7.00,Cafe\n")
];

test("one local project from Bronze to Gold, download, clear, and reopen", {timeout:100000},async t=>{
  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(()=>browser.close());
  const context = await browser.newContext({offline:true,serviceWorkers:"block",acceptDownloads:true});
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const unexpected = [];
  const url = pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href;
  context.on("request",r=>{
    if (r.url()!==url && !/^(blob:|edge:\/\/(downloads-hub|fileicon|resources)\/)/.test(r.url()))
      unexpected.push(r.url());
  });
  page.on("pageerror",e=>unexpected.push(e.message));
  page.on("console",m=>{if (m.type()==="error" || /Market|Cafe/.test(m.text())) unexpected.push(m.text());});
  const hit = selector=>page.locator(selector).click();
  const command = name=>page.locator("dialog").getByRole("button",{name,exact:true}).click();
  const result = async () => {
    // The previous grid stays visible during a rerun, including after failure.
    await page.locator("#run:not(.stop)").waitFor({state:"attached"});
    await page.locator("#results td, #notice:visible, #error:visible").first().waitFor();
    assert.equal(await page.locator("#notice:visible, #error:visible").allTextContents().then(a=>a.join("")),"");
    await page.locator("#dialog").waitFor({state:"hidden"});
    return page.locator("#results tbody tr").evaluateAll(rows=>rows.map(r=>Array.from(r.cells,c=>c.textContent)));
  };
  const waitDone = async ()=>{
    await page.waitForFunction(()=> !document.querySelector("#dialog").open || !document.querySelector("#error").hidden);
    assert.equal(await page.locator("#error").textContent(),"");
    return result();
  };
  const save = async name=>{
    await hit("#saveView");
    await page.getByLabel("View name",{exact:true}).fill(name);
    await command("Save view");
    return waitDone();
  };
  const project = async name=>{await hit("#project"); await command(name);};
  const open = async contents=>{
    await project("Open project");
    await page.locator("dialog input").setInputFiles({name:"plan.json",mimeType:"application/json",buffer:contents});
    await command("Review project");
    await page.getByRole("heading",{name:"Review project",exact:true}).waitFor();
    await page.locator("dialog input").nth(1).waitFor();
  };
  const download = async click=>{
    const [file] = await Promise.all([page.waitForEvent("download"),click()]);
    return fs.readFileSync(await file.path());
  };
  await openCycling(page,url);
  assert.deepEqual((await result()).map(r=>r[1]),["104","91","78"]);
  await hit("#queryPlan");
  await page.getByRole("button",{name:"Rerun and measure"}).click();
  await page.locator("#planBody:visible, #planStatus.warning").first().waitFor();
  assert.ok(await page.locator(".planNode").count()>0, await page.locator("#planStatus").textContent());
  await hit("#closePlan");
  await page.locator("#results").getByRole("button",{name:"Bar",exact:true}).click();
  assert.equal(await page.locator("#results .bar").count(),3);
  await hit("#theme");
  for (const width of [320,390,768,1024,1366]) {
    await page.setViewportSize({width,height:850});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow at "+width);
  }
  const next = async heading=>{
    await hit("#next");
    await page.locator("#setupTitle").getByText(heading,{exact:true}).waitFor();
    return result();
  };
  await hit("#buildExample");
  assert.equal((await result()).length,6);
  assert.deepEqual((await next("Prepare rows")).map(r=>r[0]),
    ["accepted","accepted","accepted","repeat","accepted","accepted"]);
  const miles = [["91.000000","5","0"]];
  assert.deepEqual(await next("Summarize data"),miles);
  assert.ok(await page.locator("#chart").isHidden());
  await hit("#next");
  await page.locator("#finish:visible").waitFor();
  await hit("#next");
  const demo = await download(()=>command("Download project"));
  await project("Open project");
  await page.locator("dialog input").setInputFiles({name:"sample.json",mimeType:"application/json",buffer:demo});
  await command("Review project");
  await command("Open and run");
  assert.deepEqual(await waitDone(),miles);
  await hit("#import");
  await page.locator("#content input[type=file]").setInputFiles(files);
  await command("Import tables");
  assert.equal((await waitDone())[0][0],"001");
  await page.getByLabel("Combine tables").selectOption("append");
  await page.getByRole("checkbox",{name:"bronze.second"}).check();
  await hit("#run");
  assert.equal((await result()).length,7);
  assert.equal((await next("Prepare rows")).length,7);
  await page.getByLabel("Check repeats").check();
  await page.getByLabel("Silver view name").fill("transactions");
  await hit("#run");
  assert.deepEqual((await result()).map(row=>row[0]),
    ["accepted","accepted","conflict","repeat","conflict","invalid_measure","accepted"]);
  await next("Summarize data");
  await page.getByLabel("Gold view name").fill("spending");
  await page.getByRole("combobox",{name:"Group by",exact:true}).selectOption("category");
  await hit("#run");
  const expected = [["Cafe","19.100000","2","0"],["Market","8.000000","1","0"]];
  assert.deepEqual(await result(),expected);
  await hit("#next");
  await page.locator("#finish").getByText("View lineage").click();
  await page.locator("#inspect").getByText("silver.transactions",{exact:true}).click();
  assert.ok((await page.locator("#inspect").innerText()).includes("bronze.second"));
  await hit("#catalogTab-sample");
  await page.locator("#sample tbody td").first().waitFor();
  await openCatalogRelation(page,"gold.spending");
  await hit("#queryTable");
  assert.deepEqual(await result(),expected);
  const bytes = await download(()=>hit("#download"));
  assert.equal(bytes.subarray(0,4).toString(),"PAR1");
  await project("Save project");
  const json = await download(()=>command("Download project"));
  assert.equal(JSON.parse(json).views.length,2);
  assert.doesNotMatch(json.toString(),/Cafe|Market|first\.csv|second\.csv|12\.10/);

  await page.fill("#sql","SELECT absent FROM bronze.first");
  await hit("#run");
  await page.locator("#notice:visible").waitFor();
  await page.fill("#sql","SELECT '<b>plain</b>' AS example");
  await page.press("#sql","Control+Enter");
  assert.deepEqual(await result(),[["<b>plain</b>"]]);
  assert.equal(await page.locator("#results b").count(),0);
  assert.deepEqual(await save("literal"),[["<b>plain</b>"]]);
  await project("Clear workspace");
  await command("Clear workspace");
  assert.equal(await page.locator("#sql").inputValue(),"");
  assert.equal(await page.locator("#tree [data-relation]").count(),0);
  assert.doesNotMatch(await page.locator("body").innerText(),/transactions|Market|Cafe|spending/);
  await open(json);
  await page.setViewportSize({width:320,height:650});
  await command("Open and run");
  const errorRow=page.locator(".mappingRow.mismatch");
  await errorRow.locator("#error:visible").waitFor();
  assert.match(await errorRow.innerText(),/bronze.first/);
  assert.equal(await errorRow.locator("input").getAttribute("aria-invalid"),"true");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.locator("dialog input").nth(0).setInputFiles(files[0]);
  await page.locator("dialog input").nth(1).setInputFiles(file("changed.csv","id,amount,category,added\n001,4,Cafe,1\n"));
  await command("Open and run");
  await page.locator("#error:visible").waitFor();
  assert.match(await page.locator("#error").innerText(),/changed/);
  assert.match(await errorRow.innerText(),/bronze.second/);
  await page.locator("dialog input").nth(1).setInputFiles(files[1]);
  await command("Open and run");
  assert.deepEqual(await waitDone(),expected);
  await openCycling(page,url);
  assert.deepEqual((await result()).map(r=>r[1]),["104","91","78"]);
  assert.deepEqual(await page.evaluate(async()=>[localStorage.length,sessionStorage.length,
    (await indexedDB.databases()).length,(await caches.keys()).length]),[0,0,0,0]);
  assert.deepEqual(unexpected,[]);
});
