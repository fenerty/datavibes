const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const url = pathToFileURL(path.resolve(__dirname, "../dist/datavibes.html")).href;
const boardName = "Mileage by route";
const csv = (...rows) => "ride_id,miles,route\n" + rows.join("\n") + "\n";
const overlap = "002,194,PRIVATE_TRAIL";
const jan = {"rides-01.csv":csv("001,171,PRIVATE_ROAD", overlap)};
const feb = {...jan, "rides-02.csv":csv(overlap, "003,222,PRIVATE_TRAIL", "004,134,PRIVATE_ROAD")};
const mar = {...feb, "rides-03.csv":csv("005,147,PRIVATE_ROAD")};
const apr = {...mar, "rides-04.csv":csv("006,72,PRIVATE_TRAIL", "007,19,PRIVATE_ROAD")};

async function openWorkspace(browser, inputs, unexpected) {
  const context = await browser.newContext({offline:true, serviceWorkers:"block", acceptDownloads:true});
  context.on("request", r => {
    if (r.url() !== url && !/^(blob:|edge:\/\/(downloads-hub|fileicon|resources)\/)/.test(r.url()))
      unexpected.push(r.url());
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", e => unexpected.push(e.message));
  page.on("console", m => {
    if (m.type() === "error" || m.text().includes("PRIVATE_")) unexpected.push(m.text());
  });
  await page.addInitScript(files => {
    const folder = window.syntheticFolder = {files, modes:[]};
    window.showDirectoryPicker = async ({mode = "read"} = {}) => {
      folder.modes.push(mode);
      return {
        kind:"directory", name:"PRIVATE_EXPORTS",
        async *values() {
          for (const [name, text] of Object.entries(folder.files)) {
            yield {kind:"file", name, getFile:async () => new File([text], name, {type:"text/csv"})};
          }
        }
      };
    };
  }, inputs);
  await page.goto(url);
  await page.locator("#results td").first().waitFor();
  return page;
}

const click = (page, selector) => page.locator(selector).click();
const command = (page, name) => page.locator("#dialog").getByRole("button", {name, exact:true}).click();
const changeFiles = (page, files) => page.evaluate(inputs => { window.syntheticFolder.files = inputs; }, files);
async function ready(page) {
  await page.locator("#dialog").waitFor({state:"hidden"});
  await page.locator("#project:enabled").waitFor();
  assert.deepEqual(await page.locator("#notice:visible, #error:visible").allTextContents(), []);
}
async function checkDashboard(page, total) {
  await ready(page);
  const counters = page.locator("#dashboard .dashNumber:visible");
  await counters.first().waitFor();
  const values = (await counters.allTextContents()).map(value => Number(value.trim()));
  assert.ok(values.includes(total), "Expected " + total + " miles, got " + values);
  assert.equal(await page.locator("#dashboards").getAttribute("aria-pressed"), "true");
}
async function checkPrivacy(page) {
  assert.equal(page.url(), url);
  assert.deepEqual(await page.evaluate(() => window.syntheticFolder.modes), ["read"]);
  assert.deepEqual(await page.evaluate(async () => [
    localStorage.length, sessionStorage.length, (await indexedDB.databases()).length, (await caches.keys()).length
  ]), [0, 0, 0, 0]);
}

async function checkExport(page, total, road, rank) {
  const dialog = page.locator("#dialog");
  await dialog.getByRole("button", {name:"Download HTML", exact:true}).waitFor();
  const review = dialog.locator(".shareList");
  assert.equal(await review.count(), 2);
  for (const [i,amount] of [total,road].entries()) {
    assert.equal(Number(await review.nth(i).locator(".shareTotal strong").innerText()), amount);
  }
  const [file] = await Promise.all([page.waitForEvent("download"), command(page, "Download HTML")]);
  const html = fs.readFileSync(await file.path(), "utf8");
  assert.doesNotMatch(html, /Mileage by route|route_totals|clean_rides|rides-\*|PRIVATE_EXPORTS|exportSettings|materialization|dv_gold_/i);
  const snapshot = JSON.parse(html.match(/<script id="snapshot" type="application\/json">([^<]+)<\/script>/)[1]);
  assert.equal(snapshot.title, "Monthly mileage");
  assert.equal(snapshot.driver, 1);
  assert.deepEqual(snapshot.choices, [rank]);
  assert.equal(snapshot.views.length, 2);
  for (const [i,view] of snapshot.views.entries()) {
    assert.deepEqual(view.map(w => w.title), ["Distance", "Routes"]);
    assert.equal(Number(view[0].rows[0][0]), i ? road : total);
    const [label,miles] = view[1].rows[rank];
    assert.equal(label, "PRIVATE_ROAD");
    assert.equal(Number(miles), road);
  }
  await ready(page);
}

test("a dashboard and saved HTML settings track grouped Gold totals across folder refreshes and reopen",
  {timeout:120000}, async t => {
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const unexpected = [];
  const page = await openWorkspace(browser, jan, unexpected);
  const dialog = page.locator("#dialog");
  await click(page, "#import");
  await command(page, "Choose folder");
  await command(page, "Choose folder");
  await dialog.getByLabel("Bronze table").fill("rides");
  await dialog.getByLabel("Filename pattern").fill("rides-*.csv");
  await command(page, "Review files");
  await command(page, "Connect folder");
  await ready(page);

  await click(page, "#next:enabled");
  await ready(page);
  await page.getByLabel("Silver view name").fill("clean_rides");
  await click(page, "#next:enabled");
  await ready(page);
  await page.getByLabel("Gold view name").fill("route_totals");
  const field = name => page.locator("#settings").getByLabel(name);
  await field("Calculation").selectOption("sum");
  await field("Measure").selectOption("miles");
  await field("Group by").selectOption("route");
  await click(page, "#run");
  await ready(page);
  assert.equal(await page.locator("#results tbody tr").count(), 2);
  await click(page, "#next:enabled");
  await page.locator("#finish").getByRole("button", {name:"Create dashboard", exact:true}).click();
  assert.match(await dialog.getByLabel("Gold table").locator("option:checked").innerText(), /route_totals/);
  await dialog.getByLabel("Dashboard name").fill(boardName);
  await command(page, "Create dashboard");
  await checkDashboard(page, 365);

  // February contains one ride already recorded in January. Both refreshes
  // should show 171 + 194 + 222 + 134, summed across both Gold groups.
  await changeFiles(page, feb);
  for (let i = 0; i < 2; i++) {
    await click(page, "#refresh");
    await page.locator(".folderReview").waitFor();
    assert.match(await dialog.innerText(), /4 kept/);
    await command(page, "Apply refresh");
    await checkDashboard(page, 721);
  }
  await changeFiles(page, {...feb, "rides-03.csv":"ride_id,distance,route\n005,147,PRIVATE_ROAD\n"});
  await click(page, "#refresh");
  await page.locator("#error:visible").waitFor();
  assert.match(await page.locator("#error").innerText(), /missing miles/i);
  await click(page, "#close");
  await checkDashboard(page, 721);

  await click(page, "#saveProject");
  const [download] = await Promise.all([page.waitForEvent("download"), command(page, "Download project")]);
  const buffer = fs.readFileSync(await download.path());
  const project = JSON.parse(buffer);
  assert.equal(project.version, 4);
  assert.equal(project.workspace.panel, "dashboard");
  assert.equal(project.workspace.boards.items[0].name, boardName);
  assert.doesNotMatch(buffer.toString(), /materialization|dv_gold_/i);
  assert.equal(project.inputs[0].pattern, "rides-*.csv");
  assert.deepEqual(project.views.map(view => view.name), ["clean_rides", "route_totals"]);
  assert.doesNotMatch(buffer.toString(), /PRIVATE_|rides-0[123]\.csv|\b(?:365|721)\b|[0-9a-f]{64}/i);

  // Select one linked group and omit two counters. Only that explicitly
  // selected label may persist, never the list of choices or prior totals.
  await click(page, "#dashExport");
  await dialog.getByLabel("Dashboard title").fill("Monthly mileage");
  const choices = dialog.locator(".shareChoice");
  assert.equal(await choices.count(), 4);
  await choices.first().getByRole("textbox").fill("Distance");
  for (const i of [1,2]) await choices.nth(i).getByRole("checkbox").uncheck();
  await choices.last().getByRole("textbox").fill("Routes");
  await dialog.locator("#shareDriver").selectOption({label:"Routes"});
  await dialog.getByRole("checkbox", {name:"PRIVATE_ROAD", exact:true}).check();
  await command(page, "Review export");
  await command(page, "Save settings");
  await checkExport(page, 721, 305, 1);

  await page.keyboard.press("Control+s");
  const [saved] = await Promise.all([page.waitForEvent("download"), command(page, "Download project")]);
  const monthly = fs.readFileSync(await saved.path());
  const spec = JSON.parse(monthly);
  assert.equal(spec.version, 5);
  const board = spec.workspace.boards.items[0];
  assert.equal(board.name, boardName);
  assert.deepEqual(board.exportSettings, {
    title:"Monthly mileage", widgets:[{index:0,title:"Distance"},{index:3,title:"Routes"}],
    driver:3, groups:["PRIVATE_ROAD"], filters:[]
  });
  assert.doesNotMatch(monthly.toString(), /PRIVATE_TRAIL|PRIVATE_EXPORTS|rides-0[123]\.csv|\b(?:305|365|416|721)\b|[0-9a-f]{64}/i);
  await checkPrivacy(page);
  await page.context().close();

  // Only the downloaded definition and newly chosen folder cross sessions.
  // A different total proves the restored dashboard is live.
  const reopened = await openWorkspace(browser, mar, unexpected);
  await click(reopened, "#project");
  await command(reopened, "Open project");
  await reopened.locator('#dialog input[type="file"]').setInputFiles({
    name:"mileage.datavibes.json", mimeType:"application/json", buffer:monthly
  });
  await command(reopened, "Review project");
  await command(reopened, "Choose folder");
  await reopened.locator("#dialog .matchList summary").waitFor();
  await command(reopened, "Open and run");
  await command(reopened, "Open project");
  await checkDashboard(reopened, 868);
  // In March road overtakes trail. In April it falls back to second place.
  // The saved choice follows its exact label, even when its rank changes.
  await click(reopened, "#dashExport");
  await reopened.locator("#dialog").getByRole("button", {name:"Edit settings", exact:true}).waitFor();
  await checkExport(reopened, 868, 452, 0);
  await changeFiles(reopened, apr);
  await click(reopened, "#refresh");
  await command(reopened, "Apply refresh");
  await checkDashboard(reopened, 959);
  await click(reopened, "#dashExport");
  await checkExport(reopened, 959, 471, 1);
  await checkPrivacy(reopened);
  assert.deepEqual(unexpected, []);
});
