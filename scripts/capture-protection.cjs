const assert = require("node:assert/strict");

async function captureProtection({page,shot,open}) {
  const dialog=page.locator("#dialog");
  const click=name=>dialog.getByRole("button",{name,exact:true}).click();
  await open();
  await page.click("#project");
  await click("Autosave and recovery");
  await shot("saving-settings",dialog);
  await click("Turn on recovery");
  await dialog.locator(".browserState",{hasText:"Saved"}).waitFor();
  await click("Done");
  await page.click("#newMenu");
  await page.click("#newQuery");
  const draft="SELECT * FROM gold.weekly_miles WHERE";
  await page.fill("#sql",draft);
  // The guide freezes the clock, so a timestamp cannot identify the new edit.
  // Check the actual committed draft before simulating a return to this site.
  const read=()=>page.evaluate(async()=>{
    const db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open("datavibes-recovery");
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
    try {
      const rows=await new Promise((resolve,reject)=>{
        const req=db.transaction("projects").objectStore("projects").getAll();
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
      });
      const {drafts,active}=JSON.parse(rows[0]).workspace;
      return drafts[active].sql;
    } finally { db.close(); }
  });
  for (let i=0;i<50 && await read()!==draft;i++) await page.waitForTimeout(100);
  assert.equal(await read(),draft);
  await open("home");
  await page.click("#reviewCopies");
  await click("Review");
  await dialog.locator(".continueRecovery").waitFor();
  assert.match(await dialog.innerText(),/New query 4/);
  await shot("recovery-review",dialog);
  await click("Open without preview");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await page.inputValue("#sql"),draft);
  assert.equal(await page.locator("#results td").count(),0);
}

module.exports={captureProtection};
