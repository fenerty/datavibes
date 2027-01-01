const test = require("node:test");
const {openHome}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {chromium} = require("playwright");
const {run} = require("../cli/datavibes.cjs");
const {parseRecipe} = require("../src/project.js");

function call(...args) {
  const result = spawnSync(process.execPath, [path.resolve(__dirname, "../cli/datavibes.cjs"), ...args, "--json"],
    {encoding:"utf8", timeout:90000});
  if (result.error) throw result.error;
  assert.equal(result.stderr, "");
  const answer = JSON.parse(result.stdout);
  assert.equal(result.status, answer.ok ? 0 : 1);
  return answer;
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dv-cli-"));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const dir = path.join(root, "ride-lab");
  const file = name => path.join(dir, name);
  const write = (name, value) => fs.writeFileSync(file(name), value);
  const read = name => fs.readFileSync(file(name), "utf8");
  const init = call("init", dir, "--example", "rides");
  assert.equal(init.ok, true, init.error);
  const manifest = JSON.parse(read("datavibes.json"));
  const save = change => write("datavibes.json", JSON.stringify({...manifest, ...change}));
  return {dir, file, write, read, manifest, save};
}

test("strict command and manifest contracts reject invalid or ambiguous work before execution", async t => {
  const {dir, save, manifest} = fixture(t);
  await assert.rejects(run(["init",dir]), /new directory/);
  await assert.rejects(run(["catalog",dir,"--replace"]), /Unexpected/);
  await assert.rejects(run(["query",dir,"--file","a.sql","--sql","SELECT 1"]), /exactly one/);
  await assert.rejects(run(["build",dir,"--out","a","--out","b"]), /repeated/);
  for (const [change, message] of [
    [{version:2}, /version/], [{scripts:[]}, /Unknown/], [{checks:null}, /checks/],
    [{views:[...manifest.views, manifest.views[0]]}, /Duplicate/],
    [{views:[{name:"bronze.bad",file:"bad.sql"}]}, /silver.name/],
    [{dashboards:[{...manifest.dashboards[0], filters:["ride_day","ride_day"]}]}, /Duplicate/],
    [{dashboards:[{...manifest.dashboards[0], filters:[{source:"gold.other",column:"x"}]}]}, /target/],
    [{dashboards:[{...manifest.dashboards[0], widgets:[{kind:"counter",title:"x"}]}]}, /op/],
    [{inputs:[{name:"locations",file:"users.xlsx"}]}, /CSV, TSV .*Parquet or JSON Lines/],
    [{inputs:[{name:"orders",file:"datavibes.json"}]}, /JSON Lines/]
  ]) {
    save(change);
    await assert.rejects(run(["build", dir]), message);
  }
});

test("only dedicated regular input files and explicit outputs inside the project are accepted", async t => {
  const {dir, file, save, write} = fixture(t);
  for (const outside of ["../secret.csv","/tmp/test.csv","C:/temp/x.csv","data/../a.csv","x.csv:cache.csv",
    "https://example.com/a.csv","dir\\temp.csv","//server/share.csv","con.csv","data/./rides.csv"]) {
    save({inputs:[{name:"rides", file:outside}]});
    await assert.rejects(run(["catalog",dir]), /relative/);
  }
  fs.symlinkSync(file("data"), file("alias"), process.platform === "win32" ? "junction" : "dir");
  save({inputs:[{name:"rides",file:"alias/rides.csv"}]});
  await assert.rejects(run(["catalog",dir]), /subdirectory/);
  save({});
  fs.linkSync(file("data/rides.csv"),file("link.csv"));
  await assert.rejects(run(["catalog",dir]), /regular/);
  fs.unlinkSync(file("link.csv"));
  await assert.rejects(run(["build",dir,"--out","../escape.datavibes.json"]), /relative/);
  write("input.parquet","example");
  save({inputs:[{name:"orders",file:"input.parquet"}]});
  await assert.rejects(run(["export",dir,"--out","input.parquet","--table","bronze.orders","--replace"]), /Bronze/);
});

test("CLI checks and dashboard validation precede publishing and preserve the previous result", {timeout:180000}, async t => {
  const {dir, file, save, write, read, manifest} = fixture(t);
  const target = "ride-lab.datavibes.json";
  const report = call("build",dir);
  assert.equal(report.ok,true,report.error);
  assert.deepEqual(report.checks,[{name:"Five rides and 91 miles",passed:true}]);
  const original = read(target);
  assert.doesNotMatch(original, /rides\.csv|001,Mon|weekly\.sql|data\/rides/);
  assert.equal(parseRecipe(original).version,6);
  assert.match(call("build",dir).error,/already exists/);
  write("checks/weekly.sql","SELECT NULL::BOOLEAN");
  const failed = call("build",dir,"--replace");
  assert.equal(failed.ok,false);
  assert.equal(failed.checks[0].passed,false);
  assert.equal(read(target),original);
  write("checks/weekly.sql","SELECT true FROM range(2)");
  await assert.rejects(run(["validate",dir]), /exactly one BOOLEAN/);
  assert.equal((await run(["query",dir,"--sql","SELECT sum(miles) FROM gold.ride_log"])).rows[0][0],91);
  save({checks:[],dashboards:[...manifest.dashboards,
    {...manifest.dashboards[0],name:"Other",filters:["missing"]}]});
  await assert.rejects(run(["build",dir,"--replace"]), /missing/);
  assert.equal(read(target),original);
  save({checks:[],dashboards:[],annotations:[]});
  await run(["build",dir,"--replace"]);
  const updated = parseRecipe(read(target));
  assert.equal(updated.version,2);
  assert.equal(updated.workspace.panel,"editor");
  assert.equal(updated.workspace.selected,"gold.ride_log");
  assert.equal(fs.existsSync(file("data/rides.csv")),true);
});

test("a generated project reopens offline, edited Gold updates charts and survives save", {timeout:120000}, async t => {
  const {dir,file,write,read,save,manifest} = fixture(t);
  const events='{"code":"001","meta":{"note":"PRIVATE_EVENT"}}\n{"code":2,"fee":3.50}\n';
  write("data/events.NDJSON",events);
  write("data/update.jsonl",events);
  const notes='id\tnote, text\n001\t"PRIVATE\tNOTE"\n';
  write("data/notes.TAB",notes);
  write("data/latest.tsv",notes);
  write("checks/notes.sql","SELECT id = '001' AND \"note, text\" = 'PRIVATE\tNOTE' FROM bronze.notes");
  save({inputs:[...manifest.inputs,{name:"events",file:"data/events.NDJSON"},{name:"notes",file:"data/notes.TAB"}],
    checks:[...manifest.checks,{name:"Preserve tabs",file:"checks/notes.sql"}]});
  const report = await run(["build", dir]);
  const json=read("ride-lab.datavibes.json");
  assert.doesNotMatch(json,/PRIVATE|events\.NDJSON|notes\.TAB/);
  const spec=parseRecipe(json);
  assert.equal(spec.version,46);
  assert.deepEqual(spec.inputs[1],{layer:"bronze",name:"events",format:"jsonl",
    columns:[["code","VARCHAR"],["meta","VARCHAR"],["fee","VARCHAR"]]});
  assert.deepEqual(spec.inputs[2],{layer:"bronze",name:"notes",format:"tsv",
    columns:[["id","VARCHAR"],["note, text","VARCHAR"]]});
  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true, serviceWorkers:"block",acceptDownloads:true});
  const errors = [];
  page.setDefaultTimeout(18000);
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
  const dialog = page.locator("#dialog");
  const command = name => dialog.getByRole("button",{name,exact:true}).click();
  const expectBoard = async miles => {
    await page.locator("#dashboard:not([aria-busy]) .plotPoint").first().waitFor();
    assert.equal(await page.locator(".dashNumber").first().textContent(),miles);
  };
  async function open(project) {
    await openHome(page);
    await page.click("#project");
    await command("Open project");
    await dialog.locator("input").setInputFiles(project);
    await command("Review project");
    await dialog.locator('input[accept=".csv"]').setInputFiles(file("data/rides.csv"));
    await dialog.locator('input[accept=".jsonl,.ndjson"]').setInputFiles(file("data/update.jsonl"));
    await dialog.locator('input[accept=".tsv,.tab"]').setInputFiles(file("data/latest.tsv"));
    assert.doesNotMatch(await dialog.innerText(),/0 pipelines/);
    await command("Open and run");
    await dialog.waitFor({state:"hidden"});
  }
  await open(report.output);
  await expectBoard("91");
  await page.keyboard.press("Control+k");
  await dialog.getByRole("searchbox").fill("weekly");
  await dialog.locator("#matches button").filter({hasText:"gold.ride_log"}).click();
  await page.locator('#catalogTab-columns[aria-selected="true"]').waitFor();
  await page.click("#catalogTab-lineage");
  await page.getByText("Downstream views",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Edit definition",exact:true}).click();
  const sql = await page.inputValue("#sql");
  await page.fill("#sql",sql.replace("WHERE dv_status = 'accepted'","WHERE dv_status = 'accepted' AND dv_value < 15"));
  await page.click("#run");
  await page.locator("#results tbody tr").nth(2).waitFor();
  await page.click("#saveView");
  await command("Replace view");
  await dialog.waitFor({state:"hidden"});
  await page.click("#dashboards:enabled");
  await expectBoard("36");
  await page.keyboard.press("Control+s");
  const [saved] = await Promise.all([page.waitForEvent("download"), command("Download project")]);
  await saved.saveAs(file("edited.datavibes.json"));
  await open(file("edited.datavibes.json"));
  await expectBoard("36");
  assert.deepEqual(errors,[]);
});
