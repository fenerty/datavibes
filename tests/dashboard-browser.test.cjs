const test = require("node:test");
const {openCycling}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const {openCatalogRelation}=require("../scripts/capture-catalog.cjs");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

async function cyclingDashboard(t) {
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const context = await browser.newContext({offline:true, serviceWorkers:"block", acceptDownloads:true});
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const url = pathToFileURL(path.resolve(__dirname, "../dist/datavibes.html")).href;
  const unexpected = [];
  context.on("request", r => {
    if (r.url() !== url && !/^(blob:|edge:\/\/(downloads-hub|fileicon|resources)\/)/.test(r.url()))
      unexpected.push(r.url());
  });
  page.on("pageerror", e => unexpected.push(e.message));
  page.on("console", m => {
    if (m.type() === "error" || /Under 15 mi|1 Mon/.test(m.text())) unexpected.push(m.text());
  });

  const board = page.locator("#dashboard");
  const dialog = page.locator("#dialog");
  const button = (scope, name) => scope.getByRole("button", {name, exact:true}).click();
  const command = name => button(dialog, name);
  async function counters(...expected) {
    await dialog.waitFor({state:"hidden"});
    await page.waitForFunction(values => {
      const numbers = [...document.querySelectorAll("#dashboard .dashNumber")];
      return document.querySelector("#project:enabled") && numbers.length === values.length &&
        numbers.every((node, i) => node.textContent.trim() === values[i]);
    }, expected.map(String));
    assert.deepEqual(await page.locator("#notice:visible, #error:visible").allTextContents(), []);
  }
  await openCycling(page,url);
  await page.locator("#dashboards").click();
  await counters(91, 5, 18.2);
  return {page, board, dialog, button, command, counters, unexpected};
}

test("cycling dashboard filters, keyboard controls, editing and private project round trip",
  {timeout:120000}, async t => {
  const {page, board, dialog, button, command, counters, unexpected} = await cyclingDashboard(t);
  const inspector = page.locator("#dashInspector");
  const filters = page.locator("#dashFilters select");
  const points = board.locator("svg .plotPoint");
  async function save() {
    await page.keyboard.press("Control+s");
    const [download] = await Promise.all([page.waitForEvent("download"), command("Download project")]);
    return JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  }
  async function open(spec) {
    await page.locator("#project").click();
    await command("Open project");
    await dialog.locator('input[type="file"]').setInputFiles({
      name:"cycling.datavibes.json", mimeType:"application/json", buffer:Buffer.from(JSON.stringify(spec))
    });
    await command("Review project");
    await command("Open and run");
  }

  await points.first().waitFor();
  assert.equal(await filters.count(), 2);
  assert.match(await points.first().getAttribute("aria-label"), /1 Mon.*30/);
  await points.first().click();
  await counters(30, 1, 30);
  await button(board, "Reset filters");
  await counters(91, 5, 18.2);

  // The same marks can be inspected and activated without a mouse.
  await points.first().focus();
  await page.keyboard.press("ArrowRight");
  const focused = board.locator(".plotPoint:focus");
  assert.match(await focused.getAttribute("aria-label"), /2 Tue.*25/);
  assert.match(await board.locator(".dashTip:visible").textContent(), /2 Tue.*25/);
  await page.keyboard.press("Escape");
  assert.equal(await board.locator(".dashTip:visible").count(), 0);
  await page.keyboard.down("Space");
  await counters(25, 1, 25);
  assert.match(await focused.getAttribute("aria-label"), /2 Tue.*25/);
  // Holding the key across the redraw must not undo the selection.
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  assert.equal(await board.getAttribute("aria-busy"),null);
  assert.match(await focused.getAttribute("aria-label"), /2 Tue.*25/);
  await page.keyboard.press("Enter");
  await counters(91, 5, 18.2);
  assert.match(await focused.getAttribute("aria-label"), /2 Tue.*25/);
  await page.keyboard.press("Enter");
  await counters(25, 1, 25);
  await board.getByRole("button",{name:"Reset filters"}).press("Enter");
  await counters(91, 5, 18.2);
  assert.equal(await filters.first().evaluate(el=>el===document.activeElement),true);

  const title = "Average miles by distance";
  await page.locator("#dashEdit").click();
  const undo=board.locator("#dashUndo"),redo=board.locator("#dashRedo");
  const width=inspector.getByLabel("Width");
  assert.ok(await undo.isDisabled() && await redo.isDisabled());
  await board.locator(".tileEdit").first().click();
  const grip=board.locator(".dashCard.selected .dashResize");
  await grip.hover();
  const box=await grip.boundingBox();
  const step=await board.locator("#dashGrid").evaluate(el=>el.clientWidth/6);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width/2+step,box.y+box.height/2);
  await page.mouse.up();
  assert.equal(await width.inputValue(),"half");
  await undo.click();
  assert.equal(await width.inputValue(),"third");
  await board.getByRole("button", {name:/Add visualization$/}).click();
  await dialog.getByLabel("Dataset").selectOption("gold.ride_log");
  await dialog.getByLabel("Visualization").selectOption("bar");
  await command("Add visualization");
  await page.locator("#dashboard:not([aria-busy])").waitFor();
  assert.ok(await inspector.getByLabel("Widget title").evaluate(el=>el===document.activeElement));
  for (const [field, value] of [["Calculation","avg"], ["Field","miles"],
    ["Group by","distance_band"], ["Width","full"]]) {
    await page.locator("#dashboard:not([aria-busy])").waitFor();
    await inspector.getByLabel(field).selectOption(value);
  }
  await page.locator("#dashboard:not([aria-busy])").waitFor();
  await inspector.getByLabel("Widget title").fill(title);
  assert.ok(await undo.isDisabled() && await redo.isDisabled());
  await page.locator("#dashEdit").click();
  const chart = board.getByRole("group", {name:title, exact:true});
  await chart.getByRole("button", {name:/Under 15 mi.*12/}).waitFor();
  await chart.getByRole("button", {name:/25\+ mi.*27\.5/}).waitFor();

  // The selected option and result rows are transient. The demo view SQL
  // already contains the bucket names, so inspect the board definition.
  const unfiltered = await save();
  await filters.nth(1).selectOption({label:"Under 15 mi"});
  await counters(36, 3, 12);
  assert.ok(await filters.nth(1).evaluate(el=>el===document.activeElement));
  const saved = await save();
  assert.equal(saved.version, 4);
  assert.equal(saved.workspace.panel, "dashboard");
  assert.ok(saved.views.some(v => v.layer === "gold" && v.name === "ride_log"));
  const boards = saved.workspace.boards;
  assert.deepEqual(boards, unfiltered.workspace.boards);
  const design = boards.items[boards.active];
  assert.deepEqual(design.filters, ["ride_day","distance_band"].map(column => ({source:"gold.ride_log", column})));
  const added = design.widgets.find(widget => widget.title === title);
  assert.deepEqual([added.kind, added.op, added.measure, added.group, added.width],
    ["bar", "avg", "miles", "distance_band", "full"]);
  assert.doesNotMatch(JSON.stringify(boards), /Under 15 mi|1 Mon|"(?:sql|rows|value|results|selected|options)"\s*:/);

  // A broken binding on an inactive board cannot replace the live board.
  const bad = structuredClone(saved);
  const inactive = structuredClone(design);
  inactive.name = "Needs repair";
  inactive.widgets[0].measure = "missing_miles";
  bad.workspace.boards.items.push(inactive);
  await open(bad);
  await page.locator("#error:visible").waitFor();
  assert.match(await page.locator("#error").textContent(), /missing_miles/);
  await page.locator("#close").click();
  await counters(36, 3, 12);

  await page.locator("#project").click();
  await command("Clear workspace");
  await command("Clear workspace");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await board.locator(".dashNumber, .plotPoint, option").count(), 0);
  assert.ok(!(await board.textContent()).includes(title));
  await open(saved);
  await counters(91, 5, 18.2);
  await chart.waitFor();

  // Only the explicit handoff to the editor copies the filter into SQL.
  await filters.nth(1).selectOption({label:"Under 15 mi"});
  await counters(36, 3, 12);
  await board.locator(".dashInspect").first().click();
  await command("Edit SQL");
  const editor = page.locator("#sql");
  await editor.waitFor();
  assert.match(await editor.inputValue(), /sum\(.*miles.*\)[\s\S]*ride_log[\s\S]*Under 15 mi/i);
  await editor.press("Control+Enter");
  await page.locator("#results tbody td").first().waitFor();
  assert.deepEqual(await page.locator("#results tbody td").allTextContents(), ["36"]);

  // Reordering the layout must also move the matching results. Keep the
  // keyboard user's focus at the new position, even at phone width.
  await page.setViewportSize({width:390,height:740});
  await page.locator("#dashboards").click();
  await counters(36,3,12);
  await page.locator("#dashEdit").click();
  await board.locator(".tileEdit").first().click();
  assert.equal(await inspector.locator("h3:focus").count(),1);
  await inspector.getByRole("button",{name:/Later/}).press("Enter");
  await counters(3,36,12);
  assert.equal(await board.locator(".tileEdit:focus").getAttribute("aria-label"),"Edit Total miles");
  await inspector.getByLabel("Widget title").press("Control+z");
  await counters(3,36,12);
  await inspector.getByRole("button",{name:/Earlier/}).press("Control+z");
  await counters(36,3,12);
  assert.equal(await board.locator(".tileEdit:focus").getAttribute("aria-label"),"Edit Total miles");
  await page.keyboard.press("Control+Shift+z");
  await counters(3,36,12);
  await width.selectOption("full");
  await width.press("Control+z");
  assert.equal(await width.inputValue(),"third");
  await button(board,"Add page");
  await board.getByLabel("Page name").press("Enter");
  await board.getByRole("tab",{name:"Overview"}).click();
  await button(board,"Edit Total miles");
  await inspector.getByLabel("Move to page").selectOption("1");
  await counters(36);
  await page.keyboard.press("Control+z");
  await counters(3,36,12);
  assert.equal(await board.getByRole("tab",{selected:true}).innerText(),"Overview");
  await page.locator("#dashEdit").click();
  await page.locator("#dashEdit").click();
  assert.ok(await undo.isDisabled() && await redo.isDisabled());
  await page.locator("#dashEdit").click();
  await button(board,"New dashboard");
  await dialog.getByLabel("Table or view").selectOption("gold.weekly_miles");
  await dialog.getByLabel("Dashboard name").fill("Weekly");
  await dialog.getByLabel("Main metric").selectOption("by_ride_id");
  await command("Create dashboard");
  await counters(91);
  const second=await save();
  assert.equal(second.workspace.boards.active,1);
  assert.equal(second.workspace.boards.items.length,2);
  await board.getByRole("combobox",{name:"Dashboard",exact:true}).selectOption("0");
  await counters(5,91,18.2);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(await page.evaluate(async () => [
    localStorage.length, sessionStorage.length, (await indexedDB.databases()).length, (await caches.keys()).length
  ]), [0, 0, 0, 0]);
  assert.deepEqual(unexpected, []);
});

test("saving upstream Silver SQL rebuilds dashboard Gold and preserves the editable query",
  {timeout:60000}, async t => {
  const {page, board, dialog, button, command, counters, unexpected} = await cyclingDashboard(t);
  const editor = page.locator("#sql");
  const days = board.locator("#dashFilters select").first().locator("option");
  async function inspectTotal(rows, total) {
    await button(board, "Inspect data and SQL for Total miles");
    const details = dialog.locator(".dashDetails");
    // The filter menus read the Gold table first, then the counter reuses it.
    assert.equal(await details.locator(".dashMessage").first().innerText(),
      `gold.ride_log · Reused in memory · ${rows} rows before dashboard filters`);
    assert.equal(await details.locator("tbody td").innerText(), String(total));
    return details.locator("pre").textContent();
  }

  const original = await inspectTotal(5, 91);
  assert.match(original, /FROM "gold"\."ride_log" AS g/);
  await page.locator("#close").click();
  assert.deepEqual(await days.allTextContents(), ["All", "1 Mon", "2 Tue", "4 Thu", "6 Sat", "7 Sun"]);

  await page.locator('[data-panel="columns"]').click();
  await openCatalogRelation(page,"silver.rides");
  await button(page.locator("#inspect"), "Edit definition");
  const silver = await editor.inputValue();
  await editor.fill(`SELECT * FROM (\n${silver}\n) AS rides WHERE dv_value < 15`);
  await page.locator("#saveView").click();
  await command("Replace view");
  await dialog.waitFor({state:"hidden"});

  await page.locator("#dashboards").click();
  await counters(36, 3, 12);
  assert.deepEqual(await days.allTextContents(), ["All", "4 Thu", "6 Sat", "7 Sun"]);
  assert.equal(await inspectTotal(3, 36), original);
  await command("Edit SQL");
  assert.equal(await editor.inputValue(), original);
  assert.deepEqual(unexpected, []);
});
