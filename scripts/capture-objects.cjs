// Chapter 11 starts with a fresh copy of the synthetic cycling project.
const assert=require("node:assert/strict");

async function captureObjects({page,shot,open}) {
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
  await dialog.getByLabel("Gold table").selectOption("gold.weekly_miles");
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

  await objects.getByRole("button",{name:"Actions for Weekly miles"}).click();
  await objects.getByRole("button",{name:"Duplicate",exact:true}).click();
  await dialog.getByLabel("Name",{exact:true}).fill("Short rides");
  await command("Duplicate");
  assert.equal(await editor.inputValue(),saved);
  await editor.fill(working);
  await tab("Weekly miles");
  assert.equal(await editor.inputValue(),saved);
  await tab("Short rides");
  assert.equal(await editor.inputValue(),working);
  await run(36);
  await page.click("#compareQuery");
  assert.deepEqual(await dialog.locator(".sql-compare pre").allTextContents(),[saved,working]);
  await shot("compare-query");
  await command("Restore saved SQL");
  assert.equal(await editor.inputValue(),saved);
  await run(91);
}

module.exports={captureObjects};
