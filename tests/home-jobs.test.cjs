const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {openHome}=require("../scripts/capture-start.cjs");
const {testPage}=require("./helpers/browser.cjs");

const button=(host,name)=>host.getByRole("button",{name,exact:true});
test("creating a job continues after its first file import",async t=>{
  const {page,dialog,cmd}=await workspace(t);
  await page.click("#homeJob");
  await cmd("Import files");
  await dialog.locator("input[type=file]").setInputFiles({
    name:"orders.csv",mimeType:"text/csv",buffer:Buffer.from("item,units\nbook,2\n")
  });
  await cmd("Import tables");
  await dialog.getByLabel("Job name",{exact:true}).waitFor();
  assert.equal(await dialog.getByLabel("Type",{exact:true}).inputValue(),"sql");
  assert.ok(await page.locator("#jobs").isVisible());
});

async function workspace(t){
  const page=await testPage(t,{acceptDownloads:true}),errors=[];
  t.after(()=>assert.deepEqual(errors,[]));
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("Unexpected network request");});
  page.setDefaultTimeout(15000);
  await openHome(page);
  const dialog=page.locator("#dialog"),jobs=page.locator("#jobs");
  const cmd=name=>button(dialog,name).click();
  const row=name=>page.locator("#homeItems .home-row").filter({has:page.getByText(name,{exact:true})});
  const field=jobs.getByLabel("Task name",{exact:true});
  const picker=jobs.getByRole("combobox",{name:"Job",exact:true});
  const source=async()=>{
    await page.fill("#sql","SELECT 73 AS units");
    await page.click("#saveQuery");
    await dialog.getByLabel("Name",{exact:true}).fill("Inventory");
    await cmd("Save");
  };
  const create=async name=>{
    await dialog.getByLabel("Job name",{exact:true}).fill(name);
    assert.equal(await dialog.getByLabel("Type",{exact:true}).inputValue(),"query");
    await dialog.getByLabel("Task name",{exact:true}).fill("Check "+name);
    await cmd("Create job");
    await field.waitFor();
    assert.equal(await field.inputValue(),"Check "+name);
  };
  return {page,dialog,jobs,cmd,row,field,picker,source,create};
}

test("Home opens saved SQL jobs without running them and isolates session-only job favorites",{
  timeout:90000
},async t=>{
  const {page,dialog,jobs,cmd,row,field,source,create}=await workspace(t);
  await page.click("#homeJob");
  assert.match(await dialog.innerText(),/first task/);
  await page.keyboard.press("Escape");
  assert.ok(await button(jobs,"+ Create job").evaluate(el=>el===document.activeElement));
  await page.keyboard.press("Enter");
  await cmd("Import files");
  await dialog.locator('input[type="file"]').waitFor({state:"attached"});
  await page.keyboard.press("Escape");
  assert.ok(await button(jobs,"Import files").isVisible());
  assert.equal(await page.isVisible("#runNow"),false);
  await button(jobs,"+ Create job").click();
  await cmd("SQL editor");
  await source();
  await page.fill("#sql","SELECT missing_working_edit");
  await page.click("#newMenu");
  await page.click("#newJob");
  await create("Weekly");
  await page.click("#runNow");
  assert.equal(await dialog.locator("pre").textContent(),"SELECT 73 AS units");
  await cmd("Cancel");
  await page.click("#runNow");
  await cmd("Run job");
  await jobs.getByRole("button",{name:/Check Weekly.*Succeeded/}).waitFor();
  await page.click("#homeNav:enabled");
  await row("Weekly").locator(".object-star").press("Enter");
  await row("Inventory").locator(".object-star").click();
  await page.click("#homeFavorites");
  assert.equal(await page.locator("#homeItems .home-row").count(),2);
  await row("Weekly").locator(".home-item").click();
  await field.waitFor();
  await page.click("#saveProject");
  const [download]=await Promise.all([page.waitForEvent("download"),cmd("Download project")]);
  const buffer=fs.readFileSync(await download.path());
  const saved=JSON.parse(buffer);
  assert.equal(saved.jobs.runs.length,1);
  assert.deepEqual(saved.inputs,[]);
  assert.equal(saved.workspace.bookmarks.favorites.length,1);
  assert.ok(!JSON.stringify(saved.workspace).includes(saved.jobs.workflows[0].id));

  // Reopen in the same tab with the same job ID. Only the document star persists.
  await page.click("#homeNav");
  await page.click("#homeOpen");
  await dialog.locator('input[accept=".json"]').setInputFiles({name:"weekly.json",mimeType:"application/json",buffer});
  await cmd("Review project");
  await cmd("Open without preview");
  await dialog.waitFor({state:"hidden"});
  await page.click("#homeNav:enabled");
  assert.equal(await row("Weekly").count(),0);
  await page.click("#homeFavorites");
  assert.equal(await row("Weekly").count(),0);
  await row("Inventory").locator(".home-item").click();
  assert.equal(await page.inputValue("#sql"),"SELECT missing_working_edit");
  await page.click("#homeNav");
  await page.keyboard.press("Control+k");
  const search=dialog.getByRole("searchbox");
  await search.fill("Workspace validation");
  assert.equal(await dialog.locator("#matches button").count(),0);
  await search.fill("weEkLy");
  await dialog.locator("#matches button").filter({hasText:"Job · Project"}).click();
  await field.waitFor();
  assert.ok(!await page.isVisible("#homePanel"));
  await button(jobs,"Runs").click();
  assert.equal(await jobs.locator("thead button").count(),1);
  assert.deepEqual(await page.evaluate(async()=>[localStorage.length,sessionStorage.length,
    (await indexedDB.databases()).length]),[0,0,0]);
});

test("New and Home protect an unsaved task across import, rename and deletion",{
  timeout:90000
},async t=>{
  const {page,dialog,jobs,cmd,row,field,picker,source,create}=await workspace(t);
  await page.click("#homeQuery");
  await source();
  await page.click("#workspaceNav");
  await page.click("#createObject");
  await button(page.locator("#objectKinds"),"Job").click();
  await create("Original");
  await page.click("#homeNav");
  await row("Original").locator(".object-star").click();
  await page.click("#homeJob");
  await create("Another");
  await field.fill("Unapplied");
  await page.click("#homeNav");
  await row("Original").locator(".home-item").click();
  assert.equal(await field.inputValue(),"Unapplied");
  assert.equal(await picker.locator("option:checked").textContent(),"Another");
  assert.ok(await field.evaluate(el=>el===document.activeElement));
  await page.click("#newMenu");
  await page.click("#newJob");
  assert.equal(await field.inputValue(),"Unapplied");
  assert.ok(!await dialog.isVisible());
  assert.ok(await page.isDisabled("#runNow"));
  await page.click("#import");
  await dialog.locator('input[type="file"]').setInputFiles({
    name:"units.csv",mimeType:"text/csv",buffer:Buffer.from("units\n73\n")});
  await cmd("Import tables");
  await dialog.waitFor({state:"hidden"});
  await page.click("#jobsNav:enabled");
  assert.equal(await field.inputValue(),"Unapplied");
  await button(jobs,"Cancel").click();
  await field.waitFor();
  assert.equal(await field.inputValue(),"Check Another");
  await page.click("#homeNav");
  await row("Original").locator(".home-item").click();
  await button(jobs,"Rename").click();
  await dialog.getByLabel("Job name",{exact:true}).fill("Renamed");
  await cmd("Rename");
  await page.click("#homeNav");
  await page.click("#homeFavorites");
  assert.equal(await row("Original").count(),0);
  await row("Renamed").locator(".home-item").click();
  await button(jobs,"Delete job").click();
  await cmd("Delete");
  await page.click("#homeNav");
  assert.equal(await row("Renamed").count(),0);
  await page.click("#homeFavorites");
  assert.equal(await page.locator("#homeItems .home-row").count(),0);
});
