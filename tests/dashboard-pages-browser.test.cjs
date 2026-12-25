const test=require("node:test");
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {captureReports}=require("../scripts/capture-reports.cjs");

test("the guide builds two pages from Gold, keeps filters scoped and refreshes without changing the first HTML report",
  {timeout:120000},async t=>{
    const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
    t.after(()=>browser.close());
    const url=pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href;
    const errors=[];
    async function fresh(width) {
      const page=await browser.newPage({offline:true,serviceWorkers:"block",viewport:{width,height:850}});
      page.setDefaultTimeout(20000);
      page.on("pageerror",error=>errors.push(error.message));
      page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push(r.url());});
      return page;
    }
    const page=await fresh(1360);
    const html=await captureReports({page,shot:async()=>{},open:async()=>{
      if (page.url()===url) await page.reload();
      else await page.goto(url);
      await page.locator("#lesson").waitFor();
    }});
    await page.close();

    // The original recipient sees the reviewed February values, even
    // after the author refreshes and regenerates the March review.
    const reader=await fresh(375);
    await reader.setContent(html);
    const totals=()=>reader.locator(".dashNumber").allTextContents();
    await reader.locator(".dashNumber").first().waitFor();
    assert.deepEqual(await totals(),["5","91"]);
    await reader.locator("select").first().selectOption("1");
    assert.deepEqual(await totals(),["3","36"]);
    assert.deepEqual(errors,[]);
  });

test("page commands commit inline names and keep cloned titles distinct during private review",async t=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  const board=page.locator("#dashboard"),dialog=page.locator("#dialog");
  const click=name=>board.getByRole("button",{name,exact:true}).click();
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const active=()=>board.getByRole("tab",{selected:true}).innerText();
  const name=board.getByRole("textbox",{name:"Page name"});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await page.click("#dashboards");
  await click("Edit");
  await click("Add page");
  await name.fill("Q1");
  await click("Page options");
  assert.equal(await active(),"Q1");
  await click("Delete page");
  await command("Delete page");
  await click("Page options");
  await click("Clone page");
  await board.getByRole("tab",{name:"Overview copy"}).press("F2");
  await name.fill("PRIVATE_DETAIL");
  await name.press("Enter");
  await page.keyboard.press("Home");
  assert.equal(await active(),"Overview");
  await page.keyboard.press("End");
  assert.equal(await active(),"PRIVATE_DETAIL");
  await click("Page options");
  await click("Move left");
  await click("Done");
  assert.deepEqual(await board.getByRole("tab").allInnerTexts(),["PRIVATE_DETAIL","Overview"]);
  await page.click("#dashExport");
  const original=dialog.getByRole("group",{name:"Overview",exact:true});
  for (const title of ["Total miles","Rides by distance"]) {
    await original.getByRole("checkbox",{name:"Include "+title,exact:true}).check();
  }
  await dialog.locator("#shareDriver").selectOption({label:"Overview / Rides by distance"});
  await dialog.getByRole("checkbox",{name:"Under 15 mi"}).check();
  await command("Review export");
  const review=await dialog.locator(".shareList").first().innerText();
  assert.match(review,/Overview \/ Total miles/);
  assert.match(review,/PRIVATE_DETAIL \/ Total miles/);
  const [file]=await Promise.all([page.waitForEvent("download"),command("Download HTML")]);
  assert.doesNotMatch(require("node:fs").readFileSync(await file.path(),"utf8"),/PRIVATE_DETAIL/);
});
