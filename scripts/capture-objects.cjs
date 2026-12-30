// Start the workspace exercise with a fresh copy of the synthetic cycling project.
const assert=require("node:assert/strict");

async function captureObjects({page,shot,open,history=true}) {
  const dialog=page.locator("#dialog");
  const objects=page.locator("#objectBrowser");
  const editor=page.locator("#sql");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const tab=name=>page.locator("#openTabs").getByTitle(name,{exact:true}).click();
  async function browse() {
    if (!await objects.isVisible()) await page.click("#workspaceNav");
    await objects.waitFor();
  }
  async function create(type,name) {
    await browse();
    await page.click("#createObject");
    await objects.getByRole("button",{name:type,exact:true}).click();
    if (name) {
      await dialog.getByLabel("Name",{exact:true}).fill(name);
      await command("Create");
    }
  }
  async function run(expected) {
    await page.click("#run");
    await page.locator("#run:not(.stop)").waitFor();
    await page.locator("#results tbody td").first().waitFor();
    assert.deepEqual(await page.locator("#results tbody td").allTextContents(),[String(expected)]);
  }

  await open();
  await create("Folder","Cycling");
  await create("Folder","Monthly reviews");
  await page.locator("#objectPath").getByRole("button",{name:"Cycling",exact:true}).click();

  const saved="SELECT sum(dv_value)::INT AS miles\nFROM silver.rides\nWHERE dv_status = 'accepted'";
  const working=saved+"\n  AND dv_value < 15";
  await create("Query","Weekly miles");
  await editor.fill(saved);
  await run(91);
  await page.click("#saveQuery");

  await create("Notebook");
  await page.fill("#notebookName","Ride notes");
  await page.press("#notebookName","Enter");
  await page.locator(".nb-cell select").selectOption("text");
  await page.fill(".nb-cell textarea","Thursday appears twice. Count each ride ID once.");

  await create("Dashboard");
  await dialog.getByLabel("Table or view").selectOption("gold.weekly_miles");
  await dialog.getByLabel("Dashboard name").fill("Weekly overview");
  await dialog.getByLabel("Main metric").selectOption("by_ride_id");
  await command("Create dashboard");
  const counter=page.locator("#dashboard:not([aria-busy]) .dashNumber");
  await counter.first().waitFor();
  assert.deepEqual(await counter.allTextContents(),["91"]);
  await browse();
  assert.deepEqual(await page.locator("#objectRows .object-open span").allTextContents(),
    ["Monthly reviews","Weekly miles","Ride notes","Weekly overview"]);
  await shot("workspace-objects");

  await page.keyboard.press("Control+k");
  await command("Code & notes");
  await dialog.getByRole("searchbox").fill("ride");
  const source=dialog.locator("#matches .sourceResult");
  assert.equal(await source.count(),2);
  assert.match(await source.first().innerText(),/Weekly miles[\s\S]*Line 2/);
  assert.match(await source.last().innerText(),/Ride notes[\s\S]*Cell 1/);
  await shot("workspace-search",dialog);
  await source.last().click();
  assert.equal(await page.locator(".nb-cell textarea").evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),"ride");
  await browse();

  await objects.getByRole("button",{name:"Actions for Weekly miles"}).click();
  await objects.getByRole("button",{name:"Duplicate",exact:true}).click();
  await dialog.getByLabel("Name",{exact:true}).fill("Short rides");
  await command("Duplicate");
  assert.equal(await editor.inputValue(),saved);
  await editor.fill(working);
  await run(36);
  // Both answers stay in their original tabs. Switching never needs Run.
  await tab("Weekly miles");
  assert.equal(await editor.inputValue(),saved);
  assert.deepEqual(await page.locator("#results tbody td").allTextContents(),["91"]);
  await tab("Short rides");
  assert.equal(await editor.inputValue(),working);
  assert.deepEqual(await page.locator("#results tbody td").allTextContents(),["36"]);
  assert.equal(await page.innerText("#queryStatus"),"This tab only");
  await shot("query-saving");
  await page.click("#compareQuery");
  assert.deepEqual(await dialog.locator(".sql-compare pre").allTextContents(),[saved,working]);
  await shot("compare-query");
  await command("Restore saved SQL");
  assert.equal(await editor.inputValue(),saved);
  await run(91);
  if(!history) return;
  await browse();
  await page.click("#versionHistory");
  await command("Turn on history");
  await command("Turn on");
  await command("Save version");
  await dialog.getByLabel("Version name").fill("All accepted rides");
  await command("Save version");
  await dialog.getByRole("button",{name:"Manage"}).waitFor();
  await page.click("#close");
  await objects.locator(".object-open").filter({hasText:"Short rides"}).click();
  await editor.fill(working);
  await page.click("#saveQuery");
  await browse();
  await page.click("#versionHistory");
  await dialog.getByLabel("Source version").selectOption("1");
  await command("Changes");
  await dialog.locator(".versionPair mark").first().waitFor();
  assert.match(await dialog.locator(".versionPair").innerText(),/dv_value < 15/);
  await shot("version-history");
}

module.exports={captureObjects};
