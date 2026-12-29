// Drive the same Home actions as a visitor. Tests of automatic reopening
// navigate directly and wait for their own workspace or reconnect prompt.
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const offline = pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href;

async function openHome(page,url=offline) {
  if (page.url()===url) await page.reload();
  else await page.goto(url);
  await page.locator("#homePanel").waitFor();
}

async function startCycling(page) {
  await page.locator("#tryCycling").click();
  await page.locator("#lesson").waitFor();
}

async function openCycling(page,url) {
  await openHome(page,url);
  await startCycling(page);
}

module.exports={openHome,startCycling,openCycling};
