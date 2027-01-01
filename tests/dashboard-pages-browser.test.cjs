const test=require("node:test");
const {openHome,openCycling}=require("../scripts/capture-start.cjs");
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
      await openHome(page,url);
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
  await openCycling(page);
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

  // A page filter follows membership. The export freezes the reviewed subset.
  await click("Edit");
  await click("Edit filter Distance band");
  const scope=dialog.getByLabel("Apply to");
  const scopePage=dialog.getByRole("combobox",{name:"Page",exact:true});
  await page.setViewportSize({width:390,height:740});
  await scope.focus();
  await scope.press("ArrowDown");
  await page.keyboard.press("Tab");
  assert.ok(await scopePage.evaluate(el=>{
    const {x,y,width,height}=el.getBoundingClientRect();
    return el===document.activeElement && el===document.elementFromPoint(x+width/2,y+height/2);
  }));
  await scopePage.selectOption({label:"Overview"});
  await dialog.getByLabel("Filter type").selectOption("multi");
  assert.equal(await scope.inputValue(),"page");
  assert.equal(await scopePage.inputValue(),"1");
  await dialog.getByLabel("Filter type").selectOption("single");
  await scopePage.selectOption({label:"PRIVATE_DETAIL"});
  await page.setViewportSize({width:1360,height:850});
  await command("Apply");
  const totals=async(...wanted)=>{
    await page.locator("#dashboard:not([aria-busy]) .dashNumber").first().waitFor();
    assert.deepEqual(await board.locator(".dashNumber").allTextContents(),wanted.map(String));
  };
  await totals(91,5,18.2);
  await board.locator(".dashChoice select").last().selectOption({label:"Under 15 mi"});
  await totals(36,3,12);
  await board.getByRole("tab",{selected:true}).press("F2");
  await name.fill("Short rides");
  await name.press("Enter");
  assert.equal(await active(),"Short rides");
  assert.match(await board.locator(".dvApplied").innerText(),/Short rides/);
  await click("Add visualization");
  await dialog.getByLabel("Visualization").selectOption("counter");
  await command("Add visualization");
  await totals(36,3,12,36);
  const panel=page.locator("#dashInspector");
  await panel.getByLabel("Widget title").fill("New total");
  await panel.getByLabel("Move to page").selectOption({label:"Overview"});
  await totals(91,5,18.2,91);
  assert.equal(await board.locator(".dashChoice select").count(),1);
  await click("Undo");
  await totals(36,3,12,36);
  await click("Redo");
  await totals(91,5,18.2,91);
  await click("Done");
  await click("Export HTML");
  await dialog.getByRole("group",{name:"Short rides"}).getByLabel("Include Total miles",{exact:true}).check();
  await command("Review export");
  assert.match(await dialog.locator(".shareScope").innerText(),/Applies only to Short rides \/ Total miles/);
  await command("Save settings");
  await page.keyboard.press("Escape");
  await page.click("#saveProject");
  const [save]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const bytes=require("node:fs").readFileSync(await save.path());
  const spec=JSON.parse(bytes);
  assert.equal(spec.version,44);
  const design=spec.workspace.boards.items[0];
  assert.equal(design.filters[1].page,0);
  assert.deepEqual(design.exportSettings.filters[0].targets,[6]);
  await openHome(page);
  await page.click("#project");
  await command("Open project");
  await dialog.locator('input[accept=".json"]').setInputFiles({name:"pages.json",mimeType:"application/json",buffer:bytes});
  await command("Review project");
  await command("Open and run");
  await dialog.waitFor({state:"hidden"});
  await page.click("#dashboards");
  await board.getByRole("tab",{name:"Short rides"}).click();
  await totals(91,5,18.2);
  await board.locator(".dashChoice select").last().selectOption({label:"Under 15 mi"});
  await totals(36,3,12);
  await board.getByRole("tab",{name:"Overview"}).click();
  await totals(91,5,18.2,91);
  // No target rows were queried. A retained selection is not a missing value.
  await click("Edit");
  await click("Add page");
  await name.fill("Pending");
  await name.press("Enter");
  await board.getByRole("tab",{name:"Short rides"}).click();
  await click("Edit filter Distance band");
  await dialog.getByRole("combobox",{name:"Page",exact:true}).selectOption({label:"Pending"});
  await command("Apply");
  await page.locator("#dashboard:not([aria-busy]) .dashScoped").waitFor();
  assert.equal(await active(),"Pending");
  assert.equal(await board.locator(".dvMissing").count(),0);
  assert.equal(await board.locator(".dashScoped").innerText(),"Page · 0");
  await click("Page options");
  await click("Delete page");
  await command("Delete page");
  await totals(91,5,18.2,91);
  assert.equal(await board.locator(".dvApplied").count(),0);
});
