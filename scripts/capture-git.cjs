const assert=require("node:assert/strict");
const {captureObjects}=require("./capture-objects.cjs");
async function captureGit({page,shot,open}){
  await captureObjects({page,open,shot:async()=>{}});
  await page.click("#close");
  await page.click("#gitChanges");
  const dialog=page.locator("#dialog");
  await dialog.getByLabel("Base",{exact:true}).selectOption("1");
  await dialog.getByLabel("Include Short rides").check();
  assert.match(await dialog.locator(".gitPreview").innerText(),/dv_value < 15/);
  assert.equal(await dialog.locator(".gitDiff").count(),1);
  await shot("git-changes");
}
module.exports={captureGit};
