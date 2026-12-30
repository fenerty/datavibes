const assert=require("node:assert/strict");
const {captureObjects}=require("./capture-objects.cjs");

async function captureResume({page,shot,open}) {
  // Resume from the workspace exercise's saved 91-mile version of Short rides.
  await captureObjects({page,open,shot:async()=>{},history:false});
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const heading=name=>dialog.getByRole("heading",{name,exact:true}).waitFor();
  const editor=page.locator("#sql");
  const tabs=()=>page.locator("#openTabs .item-select").evaluateAll(items=>items.map(item=>item.title));
  const remembered=()=>page.locator("#saveStatus",{hasText:"Remembered"}).waitFor();
  const name="Cycling review";
  const before=await tabs();

  await page.click("#project");
  await command("Remember workspace");
  await heading("Remember workspace");
  await dialog.getByLabel("Workspace name").fill(name);
  assert.ok(await dialog.getByLabel("Restore tabs and cursor positions").isChecked());
  const startup=dialog.getByLabel("Open this workspace on startup");
  assert.ok(!await startup.isChecked());
  await startup.check();
  await shot("remember-workspace",dialog);
  await command("Remember");
  await remembered();

  // Advance the guide's fixed clock so the footer confirms this edit committed.
  await page.clock.setFixedTime(new Date("2026-03-31T15:00:01Z"));
  const saved=await editor.inputValue();
  const working=saved+"\n  AND dv_value < 15";
  await editor.fill(working);
  await editor.press("Shift+ArrowLeft");
  await editor.press("Shift+ArrowLeft");
  await page.locator("#localStatus",{hasText:/Workspace saved \d+:\d+:01/}).waitFor();
  await page.reload();
  await remembered();
  assert.deepEqual(await tabs(),before);
  assert.equal(await page.locator("#openTabs [aria-pressed=true]").getAttribute("title"),"Short rides");
  assert.equal(await editor.inputValue(),working);
  assert.equal(await editor.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),"15");
  assert.equal(await page.locator("#results td").count(),0);
  // Collapse the restored selection before running the whole query.
  await editor.press("ArrowRight");
  await page.click("#run");
  await page.locator("#results td").first().waitFor();
  assert.deepEqual(await page.locator("#results td").allTextContents(),["36"]);
  await page.click("#compareQuery");
  assert.deepEqual(await dialog.locator(".sql-compare pre").allTextContents(),[saved,working]);
  await command("Close");

  await page.click("#home");
  const home=page.locator("#homePanel"),recent=home.locator("#recentList");
  await home.getByRole("heading",{name:"Home",exact:true}).waitFor();
  await home.getByRole("heading",{name:"Recent workspaces",exact:true}).waitFor();
  await recent.getByText(name,{exact:true}).waitFor();
  assert.equal(await recent.locator(".startup-tag").innerText(),"Startup");
  await shot("recent-workspaces");
  await recent.getByRole("button",{name:"Forget "+name,exact:true}).click();
  await heading("Forget workspace?");
  await command("Forget");
  await home.waitFor();
  await recent.getByText(/Choose Project .* Remember workspace/).waitFor();
  assert.equal(await recent.locator(".recent-row").count(),0);
  await home.getByRole("button",{name:"Back to workspace",exact:true}).click();
  assert.equal(await editor.inputValue(),working);
  await open("home");
  await recent.getByText(/Choose Project .* Remember workspace/).waitFor();
  assert.equal(await page.locator("#openTabs").isVisible(),false);
  assert.equal(await page.locator("#openTabs .item-select").count(),0);
}

module.exports={captureResume};
