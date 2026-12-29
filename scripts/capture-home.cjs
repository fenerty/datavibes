const assert=require("node:assert/strict");

async function captureHome({page,open,shot}) {
  await open();
  await page.locator("#recentList p").waitFor();
  assert.equal(page.workers().length,0);
  assert.equal(await page.locator("#results td").count(),0);
  await shot("home");
  await page.click("#tryCycling");
  await page.locator("#lesson").waitFor();
  assert.deepEqual(await page.locator("#results tbody td:nth-child(2)").allTextContents(),["104","91","78"]);
}
module.exports={captureHome};
