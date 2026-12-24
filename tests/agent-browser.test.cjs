const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const app = pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href;
const response = request => ({
  version:1, request,
  createDashboard:{
    source:"G1", title:"Distance report", filters:["F1"],
    widgets:[
      {kind:"counter", op:"sum", measure:"F2", title:"Distance"},
      {kind:"counter", op:"count", title:"Rides"},
      {kind:"line", op:"sum", measure:"F2", group:"F1", title:"By day", sort:"label"}
    ]
  }
});

test("agent handoff discloses only reviewed descriptions and produces a locally previewed editable dashboard",
  {timeout:120000}, async t => {
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const context = await browser.newContext({offline:true, serviceWorkers:"block", acceptDownloads:true});
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const unexpected = [];
  context.on("request", r => {
    if (r.url() !== app && !/^(blob:|edge:\/\/(downloads-hub|fileicon|resources)\/)/.test(r.url()))
      unexpected.push(r.url());
  });
  page.on("websocket", socket => unexpected.push(socket.url()));
  page.on("pageerror", e => unexpected.push(e.message));
  page.on("console", m => {
    if (m.type()==="error" || /PRIVATE_|1 Mon|ride_log|Ride distance/.test(m.text())) unexpected.push(m.text());
  });
  // Count worker queries without retaining their contents. Neither preparing a
  // request nor receiving or rejecting a reply should run a data query.
  await page.addInitScript(() => {
    const send=Worker.prototype.postMessage;
    window.queryCount=0;
    Worker.prototype.postMessage=function(...args) {
      if (args[0]?.op==="run") window.queryCount++;
      return send.apply(this,args);
    };
  });
  const queries=()=>page.evaluate(()=>window.queryCount);
  const dialog=page.locator("#dialog");
  const board=page.locator("#dashboard");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const names=()=>board.locator(".dashName option").allTextContents();
  const ready=()=>page.locator("#dashboard:not([aria-busy]) .dashNumber").first().waitFor();
  const reply=dialog.getByLabel("Agent response",{exact:true});
  const request=dialog.getByLabel("Request for your agent",{exact:true});
  const error=dialog.locator("#error:visible");
  await page.goto(app);
  await page.locator("#lesson").waitFor();
  await page.locator("#dashboards").click();
  await ready();
  const baseline=await queries();
  assert.ok(baseline>0);
  await board.getByRole("button",{name:"New dashboard",exact:true}).click();
  await dialog.getByLabel("Gold table").selectOption("gold.ride_log");
  await command("Design with agent");
  assert.equal(await dialog.locator("input:checked").count(),0);
  await command("Review request");
  assert.match(await error.innerText(),/Describe/);
  await command("Use cycling example");
  await command("Review request");
  const first=JSON.parse(await request.inputValue());
  assert.deepEqual(first.fields,[
    {id:"F1",type:"category",description:"Day of week in riding order"},
    {id:"F2",type:"number",description:"Ride distance",unit:"mi"}
  ]);
  await command("Back");
  // The synthetic question uses the word "miles", also a local column.
  // Change it to prove that local identifiers are never inserted for us.
  const goal="Show my weekly travel by day.";
  await dialog.getByLabel("What do you want to learn?").fill(goal);
  const id=dialog.getByRole("checkbox",{name:"Include ride_id",exact:true});
  await id.check();
  await dialog.getByLabel("Description for ride_id").fill("PRIVATE_DROPPED");
  await id.uncheck();
  await command("Review request");
  assert.equal(await request.isEditable(),false);
  const visible=await request.inputValue();
  const [outgoing]=await Promise.all([page.waitForEvent("download"),command("Download JSON")]);
  assert.equal(outgoing.suggestedFilename(),"dashboard-request.json");
  assert.equal(fs.readFileSync(await outgoing.path(),"utf8"),visible);
  const packet=JSON.parse(visible);
  assert.notEqual(packet.request,first.request);
  assert.match(packet.request,/^[a-f0-9-]{36}$/);
  assert.match(packet.instructions,/field IDs/);
  assert.deepEqual(packet,{
    version:1,request:packet.request,source:"G1",goal,oneRow:"One accepted ride",
    fields:first.fields,instructions:first.instructions,
    example:{version:1,request:packet.request,createDashboard:{source:"G1",title:"Overview",widgets:[
      {kind:"counter",op:"count",title:"Total rows"},
      {kind:"bar",op:"count",group:"F1",title:"Rows by group"}
    ]}}
  });
  assert.doesNotMatch(visible,/PRIVATE_|ride_log|miles|ride_day|ride_id|distance_band|1 Mon|Under 15 mi|Cycling overview|SELECT |gold\.|bronze\./i);

  async function reject(proposal,pattern) {
    await reply.fill(JSON.stringify(proposal));
    await command("Preview dashboard");
    assert.match(await error.innerText(),pattern);
    assert.equal(await dialog.locator(".agentGrid").count(),0);
    assert.equal(await queries(),baseline);
  }
  await reject(response(first.request),/different request/);
  const unauthorized=response(packet.request);
  unauthorized.createDashboard.filters=["ride_id"];
  await reject(unauthorized,/field ID/);
  const scripted=response(packet.request);
  scripted.createDashboard.sql="SELECT 'PRIVATE_QUERY'";
  await reject(scripted,/supported properties/);

  const pasted=JSON.stringify(response(packet.request));
  // A failed file replacement must not leave an old response ready to run.
  await reply.fill(pasted);
  const [empty]=await Promise.all([page.waitForEvent("filechooser"),command("Choose JSON file")]);
  await empty.setFiles({name:"empty.json",mimeType:"application/json",buffer:Buffer.alloc(0)});
  assert.match(await error.innerText(),/readable JSON/);
  assert.equal(await reply.inputValue(),"");
  await command("Preview dashboard");
  assert.match(await error.innerText(),/Paste only/);
  assert.equal(await queries(),baseline);

  // Review a pasted proposal first, then go back and load a JSON file.
  await reply.fill(pasted);
  assert.equal(await queries(),baseline);
  await command("Preview dashboard");
  await dialog.locator(".agentGrid .plotPoint").first().waitFor();
  assert.deepEqual(await dialog.locator(".dashNumber").allTextContents(),["91","5"]);
  assert.deepEqual(await names(),["Cycling overview"]);
  const previewQueries=await queries();
  assert.ok(previewQueries>baseline);
  await dialog.getByText("Check field mapping").click();
  assert.match(await dialog.innerText(),/F2 → miles\s*Ride distance \(mi\)/);
  const chart=dialog.locator(".agentGrid article").last();
  await chart.locator(".agentSQL summary").click();
  const sql=await chart.locator("pre").innerText();
  assert.match(sql,/sum\(g\."miles"\)[\s\S]*FROM "gold"\."ride_log"[\s\S]*GROUP BY g\."ride_day"/);
  assert.deepEqual(await chart.locator("tbody td").allTextContents(),
    ["1 Mon","30","2 Tue","25","4 Thu","13","6 Sat","10","7 Sun","13"]);
  await command("Back");
  assert.equal(await reply.inputValue(),pasted);
  const revised=response(packet.request);
  revised.createDashboard.title="Updated proposal";
  const content=JSON.stringify(revised);
  const [chooser]=await Promise.all([page.waitForEvent("filechooser"),command("Choose JSON file")]);
  await chooser.setFiles({name:"PRIVATE_REPLY.json",mimeType:"application/json",buffer:Buffer.from(content)});
  await page.waitForFunction(value=>document.getElementById("agentResponse")?.value===value,content);
  assert.equal(await queries(),previewQueries);
  await command("Preview dashboard");
  const title=dialog.getByLabel("Dashboard name");
  assert.equal(await title.inputValue(),"Updated proposal");
  assert.deepEqual(await names(),["Cycling overview"]);
  await title.fill("My distances");
  await command("Add dashboard");
  await ready();
  assert.deepEqual(await names(),["Cycling overview","My distances"]);
  assert.deepEqual(await board.locator(".dashNumber").allTextContents(),["91","5"]);
  await board.locator("#dashFilters select").selectOption({label:"4 Thu"});
  await ready();
  assert.deepEqual(await board.locator(".dashNumber").allTextContents(),["13","1"]);
  await board.getByRole("button",{name:"Reset filters",exact:true}).click();
  await ready();
  await page.locator("#dashEdit").click();
  await board.getByRole("button",{name:"Edit Distance",exact:true}).click();
  const inspector=page.locator("#dashInspector");
  await inspector.getByLabel("Calculation").selectOption("avg");
  await ready();
  await inspector.getByLabel("Widget title").fill("Mean distance");
  await page.locator("#dashEdit").click();
  assert.deepEqual(await board.locator(".dashNumber").allTextContents(),["18.2","5"]);

  await page.keyboard.press("Control+s");
  const [project]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const text=fs.readFileSync(await project.path(),"utf8");
  for (const privateText of [packet.request,first.request,goal,packet.oneRow,...packet.fields.map(f=>f.description)])
    assert.ok(!text.includes(privateText));
  assert.doesNotMatch(text,/PRIVATE_|createDashboard|Updated proposal|agentResponse|instructions/);
  const {boards}=JSON.parse(text).workspace;
  assert.equal(boards.active,1);
  const saved=boards.items[1];
  assert.equal(saved.name,"My distances");
  assert.deepEqual(saved.filters,[{source:"gold.ride_log",column:"ride_day"}]);
  assert.deepEqual(saved.widgets.map(w=>[w.title,w.op,w.measure,w.group]),[
    ["Mean distance","avg","miles",null],["Rides","count",null,null],["By day","sum","miles","ride_day"]
  ]);
  assert.equal(saved.exportSettings,undefined);
  assert.equal(page.url(),app);
  assert.deepEqual(await page.evaluate(async()=>[
    localStorage.length,sessionStorage.length,(await indexedDB.databases()).length,(await caches.keys()).length
  ]),[0,0,0,0]);
  assert.deepEqual(unexpected,[]);
});
