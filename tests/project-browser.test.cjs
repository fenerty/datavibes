const test=require("node:test");
const assert=require("node:assert/strict");
const {openCatalogRelation}=require("../scripts/capture-catalog.cjs");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");

test("legacy recipes, safe recovery, and stored pipeline settings in a fresh session",{timeout:90000},async t=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block",acceptDownloads:true});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  const click=selector=>page.locator(selector).click();
  const command=name=>page.locator("#dialog").getByRole("button",{name,exact:true}).click();
  const done=async()=>{
    await page.locator("#dialog").waitFor({state:"hidden"});
    await page.locator("#project:enabled").waitFor();
    assert.deepEqual(await page.locator("#notice:visible,#error:visible").allTextContents(),[]);
  };
  const save=async legacy=>{
    await page.keyboard.press("Control+s");
    if (legacy) await page.getByLabel("Include").selectOption("recipe");
    const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return JSON.parse(fs.readFileSync(await download.path(),"utf8"));
  };
  const review=async spec=>{
    await click("#project");
    await command("Open project");
    await page.locator("#dialog input").setInputFiles({
      name:"local.datavibes.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(spec))
    });
    await command("Review project");
    await page.getByRole("heading",{name:"Review project",exact:true}).waitFor();
  };
  const open=async spec=>{
    await review(spec);
    await command("Open and run");
    await done();
  };
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await click("#buildExample");
  await click("#next:enabled");
  await page.locator("#statuses").getByText("1 repeat").click();
  await done();
  const filtered=await save(false);
  assert.equal(filtered.workspace.status,"repeat");
  await page.reload();
  await page.locator("#lesson").waitFor();
  await open(filtered);
  assert.equal(await page.locator("#results tbody tr").count(),1);
  assert.equal(await page.locator("#results tbody td").first().textContent(),"repeat");
  assert.ok(await page.locator("#download").isHidden());
  await click("#next");
  await done();
  await page.getByRole("combobox",{name:"Group by",exact:true}).selectOption("weekday");
  await click("#run");
  await done();
  await click("#chart");
  await page.locator("#results select").selectOption("2");
  const chart=await save(false);
  assert.equal(chart.workspace.chart,"valid_count");
  await open(chart);
  assert.equal(await page.locator("#results select").inputValue(),"2");
  assert.equal(await page.locator("#results .bars .bar").count(),5);

  // A broken reference must not displace the previous workspace or its result.
  const bad=structuredClone(chart);
  bad.workspace.pipeline.steps[0].first="bronze.absent";
  await review(bad);
  await command("Open and run");
  await page.locator("#error:visible").waitFor();
  await click("#close");
  assert.equal(await page.locator("#results .bars .bar").count(),5);

  await review(chart);
  await command("Open without preview");
  await done();
  assert.equal(await page.locator("#results td").count(),0);
  assert.equal(await page.getByRole("combobox",{name:"Group by",exact:true}).inputValue(),"weekday");
  await click("#run");
  await done();
  assert.equal(await page.locator("#results tbody tr").count(),5);
  await click("#next");
  await page.locator("#finish").waitFor();
  const old=await save(true);
  assert.equal(old.version,1);
  assert.equal(old.workspace,undefined);
  await click("#steps .silver");
  await done();
  await page.getByLabel("Filter rows").check();
  const branched=await save(false);
  assert.equal(branched.workspace.pipeline.index,1);
  assert.equal(branched.workspace.others[0].steps[2].group,"weekday");
  await open(branched);
  await click("#project");
  await page.locator(".pipelineList button").click();
  await done();
  assert.equal(await page.getByRole("combobox",{name:"Group by",exact:true}).inputValue(),"weekday");
  await open(old);
  assert.equal(await page.locator("#results tbody tr").count(),5);
  assert.equal(await page.locator("#tree [data-relation]").count(),6);
  // A saved Gold view leads straight to the ordinary dashboard editor.
  await openCatalogRelation(page,"gold."+old.views.at(-1).name);
  await page.locator("#inspect").getByRole("button",{name:"Create dashboard",exact:true}).click();
  assert.deepEqual(await page.locator("#actions button").allTextContents(),["Create dashboard"]);
  assert.equal(await page.locator("#dialog").getByLabel("Table or view").inputValue(),"gold."+old.views.at(-1).name);
  await command("Create dashboard");
  await done();
  assert.deepEqual(await page.locator(".dashNumber").allTextContents(),["91","5","18.2"]);
  assert.deepEqual(errors,[]);
});
