const test = require("node:test");
const {openHome}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {hash, randomUUID} = require("node:crypto");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const app = pathToFileURL(path.resolve(__dirname, "../dist/datavibes.html")).href;
const title = "Snapshot </script><i id='broken-title'>Q1</i> $&";
const chartTitle = "Group totals </script> & $$";
const label = 'North </script><em id="broken-label">Ω</em> $&';
const source = "gold.private_sales";
const headers = ["private_scope","private_region","private_amount","private_note"];
const quote = value => '"' + value.replaceAll('"', '""') + '"';
const records = [
  ["PRIVATE_SELECTED",label,"10.2500","PRIVATE_RAW_A"],
  ["PRIVATE_SELECTED",label,"3.1500","PRIVATE_RAW_B"],
  ["PRIVATE_SELECTED","South","5.6789","PRIVATE_RAW_C"],
  ["PRIVATE_SELECTED","PRIVATE_CLIPPED","1.0011","PRIVATE_RAW_D"],
  ["PRIVATE_OPTION","PRIVATE_FILTERED_OUT","983740.1234","PRIVATE_RAW_E"]
];
const csv = [headers, ...records].map(row => row.map(quote).join(",")).join("\n") + "\n";

// Put a detail table before the selected cards, and an omitted chart between
// them. Neither widget indices nor filter-option results identify public data.
const base = {source, kind:"counter", title:"PRIVATE_COUNTER", measure:"private_amount", group:null,
  op:"sum", sort:"value", limit:10, width:"third", color:"teal"};
// The two charts intentionally compile to identical SQL. Their bound values
// must stay separate, and only the first chart is approved for sharing.
const datasets = ["PRIVATE_SELECTED","PRIVATE_OPTION"].map((initial,i)=>({
  name:"private_data"+i,sql:"SELECT private_region, private_amount FROM gold.private_sales WHERE private_scope=:private_period",
  parameters:[{name:"private_period",type:"text",initial}],depends:[source],
  columns:[["private_region","VARCHAR"],["private_amount","DECIMAL(16,4)"]]
}));
const design = {source, name:"PRIVATE_BOARD", datasets, filters:[{source,column:"private_scope"}], widgets:[
  {...base, kind:"table", title:"PRIVATE_DETAILS", op:"count", measure:null},
  {...base, fixedFilter:{column:"private_note", value:["PRIVATE_RAW_A","PRIVATE_RAW_B","PRIVATE_RAW_C","PRIVATE_RAW_D"]}},
  {...base, kind:"line", title:"PRIVATE_OMIT", group:"private_note"},
  ...datasets.map((d,i)=>({...base, kind:"bar", source:"dataset."+d.name, title:i?"PRIVATE_SECOND":chartTitle,
    group:"private_region", limit:2, width:"full", color:"blue"}))
]};
const project = {
  version:32, name:"PRIVATE_PROJECT", sample:false, schemas:["bronze","silver","gold"],
  inputs:[{layer:"bronze", name:"private_upload", format:"csv", columns:headers.map(name => [name,"VARCHAR"])}],
  views:[{name:"private_sales", layer:"gold", sql:
    "SELECT private_scope, private_region, private_amount::DECIMAL(16,4) AS private_amount, private_note " +
    "FROM bronze.private_upload /* PRIVATE_SQL */"}],
  workspace:{
    panel:"dashboard", selected:source, active:0, pipeline:null, others:[], chart:null,
    drafts:[{title:"PRIVATE_DRAFT", sql:"SELECT 'PRIVATE_LIVE_SQL'", original:"SELECT 'PRIVATE_ORIGINAL'"}],
    boards:{active:1, items:[
      {name:"PRIVATE_INACTIVE", source, filters:[], widgets:[{...base,title:"PRIVATE_OTHER_WIDGET"}]},
      design
    ]}
  }
};

async function exportSnapshot(browser, file, unexpected) {
  const context = await browser.newContext({offline:true, serviceWorkers:"block", acceptDownloads:true});
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  context.on("request", r => {
    if (r.url() !== app && !/^(blob:|edge:\/\/(downloads-hub|fileicon|resources)\/)/.test(r.url()))
      unexpected.push(r.url());
  });
  page.on("pageerror", e => unexpected.push(e.message));
  page.on("console", m => {
    if (m.type() === "error" || /private_/i.test(m.text())) unexpected.push(m.text());
  });
  const dialog = page.locator("#dialog");
  const command = name => dialog.getByRole("button", {name, exact:true}).click();
  const picker = dialog.locator('input[type="file"]');
  await openHome(page,app);
  await page.locator("#project").click();
  await command("Open project");
  await picker.setInputFiles({
    name:"PRIVATE_WORKSPACE.datavibes.json", mimeType:"application/json", buffer:Buffer.from(JSON.stringify(project))
  });
  await command("Review project");
  await dialog.getByText(/bronze\.private_upload.*CSV/).first().waitFor();
  await picker.setInputFiles({name:"PRIVATE_RECORDS.csv", mimeType:"text/csv", buffer:Buffer.from(csv)});
  await command("Open and run");
  // The counter already excludes the last row before any shared filter.
  await page.locator("#dashboard .dashNumber").filter({hasText:/^20\.08$/}).waitFor();
  assert.equal(await page.locator("#dashboard tbody tr").count(), 5);
  await page.locator("#dashFilters select").selectOption({label:"PRIVATE_SELECTED"});
  await page.locator("#dashboard:not([aria-busy])").waitFor();
  await page.locator("#dashboard .dashNumber").filter({hasText:/^20\.08$/}).waitFor();
  assert.equal(await page.locator("#dashboard tbody tr").count(), 4);
  assert.ok((await page.locator("#dashboard tbody").innerText()).includes("PRIVATE_RAW_A"));
  await page.locator('#dashboard [data-widget="4"] .plotPoint').first().waitFor();
  assert.equal(await page.locator('#dashboard [data-widget="3"] .plotPoint').count(),2);
  assert.equal(await page.locator('#dashboard [data-widget="4"] .plotPoint').count(),1);

  await page.locator("#dashExport").click();
  await dialog.getByRole("heading", {name:"Export dashboard", exact:true}).waitFor();
  await dialog.getByLabel("Dashboard title").fill(title);
  const choices = dialog.locator(".shareChoice");
  assert.equal(await choices.count(), 4);
  for (const choice of await choices.all()) assert.ok(await choice.getByRole("checkbox").isChecked());
  await choices.nth(0).getByRole("textbox").fill("Published total");
  await choices.nth(1).getByRole("checkbox").uncheck();
  await choices.nth(3).getByRole("checkbox").uncheck();
  assert.equal(await choices.nth(2).getByRole("textbox").inputValue(), chartTitle);
  await command("Review export");
  await dialog.getByRole("button", {name:"Download HTML", exact:true}).waitFor();
  assert.equal(await dialog.locator("details[open]").count(), 1);
  const review = await dialog.innerText();
  assert.match(review,/Widget filter · Published total · private_note = PRIVATE_RAW_A/);
  assert.ok(review.includes("Saved dataset parameters · "+chartTitle));
  for (const text of [title, "Published total", chartTitle, label, "South", "20.0800", "13.4000", "5.6789"])
    assert.ok(review.includes(text), "Missing from review: " + text);
  assert.equal(await dialog.locator("#broken-label, #broken-title").count(), 0);
  const [download] = await Promise.all([page.waitForEvent("download"), command("Download HTML")]);
  assert.match(download.suggestedFilename(), /\.html$/i);
  assert.doesNotMatch(download.suggestedFilename(), /private_/i);
  await download.saveAs(file);
  await context.close();
}

function inspectFile(file) {
  const html = fs.readFileSync(file, "utf8");
  for (const name of ["LICENSE","assets/dm-sans-license.md"]) {
    const notice=fs.readFileSync(path.resolve(__dirname,"..",name),"utf8").replaceAll("\r\n","\n");
    assert.ok(html.includes(notice),"Missing viewer notice for "+name);
  }
  assert.ok(!/private_|983740\.1234|DuckDB|WebAssembly|\.wasm\b|CREATE VIEW|SELECT private/i.test(html),
    "The file contains a private marker, query, or runtime");
  const scripts = Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi));
  assert.equal(scripts.length, 2);
  const data = scripts.find(([,attrs]) => /\bid=["']snapshot["']/.test(attrs));
  assert.ok(data);
  assert.match(data[1], /application\/json/);
  assert.doesNotMatch(data[2], /<\/script/i);
  const code = scripts.find(script => script !== data)[2];
  assert.ok(html.includes("'sha256-" + hash("sha256", code, "base64") + "'"), "Missing viewer script hash");
  assert.ok(html.includes("default-src 'none'"));
  const payload = JSON.parse(data[2]);
  assert.ok(Number.isFinite(Date.parse(payload.created)));
  // The total includes the third group's 1.0011 even though only the top
  // two groups are approved for disclosure on the chart.
  assert.deepEqual(payload, {
    title, created:payload.created, filtered:true, driver:null, choices:[],
    views:[[
      {title:"Published total", kind:"counter", width:"third", color:"teal", order:"value",
        clipped:false, filtered:true, rows:[["20.0800"]]},
      {title:chartTitle, kind:"bar", width:"full", color:"blue", order:"value",
        clipped:true, filtered:true, rows:[[label,"13.4000"],["South","5.6789"]]}
    ]]
  });
  return payload;
}

test("an offline dashboard download discloses only reviewed summaries and inert text",
  {timeout:100000}, async t => {
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const file = path.join(os.tmpdir(), "datavibes-viewer-" + randomUUID() + ".html");
  t.after(() => { if (fs.existsSync(file)) fs.unlinkSync(file); });
  const unexpected = [];
  await exportSnapshot(browser, file, unexpected);
  const payload = inspectFile(file);

  // Open the actual download after the entire authoring context is gone.
  const context = await browser.newContext({offline:true, serviceWorkers:"block"});
  const viewer = await context.newPage();
  viewer.setDefaultTimeout(15000);
  const url = pathToFileURL(file).href;
  context.on("request", r => { if (r.url() !== url) unexpected.push(r.url()); });
  context.on("serviceworker", w => unexpected.push(w.url()));
  viewer.on("worker", w => unexpected.push(w.url()));
  viewer.on("websocket", socket => unexpected.push(socket.url()));
  viewer.on("pageerror", e => unexpected.push(e.message));
  viewer.on("console", m => { if (m.type() === "error") unexpected.push(m.text()); });
  await viewer.goto(url);
  assert.deepEqual(JSON.parse(await viewer.locator("#snapshot").textContent()), payload);
  assert.match(await viewer.locator("#date").innerText(),/Filtered at export/);
  assert.match(await viewer.locator(".dashFoot").first().innerText(),/Filtered at export/);
  assert.equal(await viewer.locator(".dashNumber").innerText(), "20.08");
  const marks = viewer.locator(".plotPoint");
  await marks.first().waitFor();
  assert.equal(await marks.count(), 2);
  await marks.first().press("Enter");
  assert.equal(await marks.first().getAttribute("aria-pressed"), "true");
  assert.ok((await viewer.locator("body").innerText()).includes(title));
  assert.ok((await viewer.locator(".dashFoot").last().textContent()).includes(label));
  await viewer.getByRole("button", {name:/^Values for /}).click();
  assert.deepEqual(await viewer.locator(".shareValues tbody td").allTextContents(),
    [label, "13.4000", "South", "5.6789"]);
  assert.equal(await viewer.locator('#broken-label, #broken-title, input[type="file"], script[src]').count(), 0);
  assert.equal(viewer.url(), url);
  assert.deepEqual(await viewer.evaluate(async () => [
    localStorage.length, sessionStorage.length, (await indexedDB.databases()).length, (await caches.keys()).length
  ]), [0, 0, 0, 0]);
  assert.deepEqual(unexpected, []);
});
