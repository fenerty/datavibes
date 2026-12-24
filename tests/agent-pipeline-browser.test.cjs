const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

const app = pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href;
const proposal = request => ({
  version:1, request,
  createPipeline:{
    source:"B1",
    silver:{conversions:[{field:"F3",type:"number"}],dedup:{key:"F1",measure:"F3"}},
    gold:{operation:"sum",measure:"F3",group:"F2",period:"none"},
    dashboard:{
      title:"Travel by day",filters:["group"],
      widgets:[
        {kind:"counter",op:"sum",measure:"metric",title:"Distance"},
        {kind:"counter",op:"sum",measure:"valid",title:"Rides"},
        {kind:"bar",op:"sum",measure:"metric",group:"group",sort:"label",title:"By day"}
      ]
    }
  }
});

test("review an offline pipeline proposal, cancel safely, then add and reopen native steps and a dashboard",
  {timeout:120000}, async t => {
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const context = await browser.newContext({offline:true,serviceWorkers:"block",acceptDownloads:true});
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
    if (m.type()==="error" || /PRIVATE_|rides_a|ride_id|003,Thu/.test(m.text())) unexpected.push(m.text());
  });
  // Count every engine message, including startup of a candidate session.
  // No response content or query text is retained by this probe.
  await page.addInitScript(() => {
    const send=Worker.prototype.postMessage;
    window.messages=0;
    Worker.prototype.postMessage=function(...args) {
      window.messages++;
      return send.apply(this,args);
    };
  });
  const messages=()=>page.evaluate(()=>window.messages);
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const click=selector=>page.locator(selector).click();
  const board=page.locator("#dashboard");
  const ready=()=>page.locator("#dashboard:not([aria-busy]) .dashNumber").first().waitFor();
  const counts=async expected=>{
    await ready();
    assert.deepEqual(await board.locator(".dashNumber").allTextContents(),expected);
  };
  const storage=async()=>{
    assert.equal(page.url(),app);
    assert.deepEqual(await page.evaluate(async()=>[
      localStorage.length,sessionStorage.length,(await indexedDB.databases()).length,(await caches.keys()).length
    ]),[0,0,0,0]);
  };
  async function snapshot() {
    await page.keyboard.press("Control+s");
    const text=await dialog.locator(".projectReview pre").textContent();
    await click("#close");
    return JSON.parse(text);
  }
  await page.goto(app);
  await page.locator("#lesson").waitFor();
  // Keep an existing board so a successful handoff must be additive.
  await click("#dashboards");
  await counts(["91","5","18.2"]);
  await click("#pipeline");
  await page.locator("#next:enabled").waitFor();
  const before=await snapshot();
  const sourceSQL=await page.locator("#sql").inputValue();
  assert.match(sourceSQL,/rides_a[\s\S]*UNION ALL BY NAME[\s\S]*rides_b/);
  const response=dialog.locator("#agentResponse");
  const goal="Show weekly travel by day and count each trip once.";
  const oneRow="One exported trip";
  const fields=[
    {id:"F1",type:"category",description:"Unique trip identifier"},
    {id:"F2",type:"category",description:"Day of travel"},
    {id:"F3",type:"category",description:"Distance traveled",unit:"mi"}
  ];
  async function describe(edit=false) {
    await click("#designPipeline");
    await dialog.getByRole("heading",{name:"Design pipeline with agent",exact:true}).waitFor();
    await command("Use cycling example");
    assert.equal(await dialog.locator("input:checked").count(),3);
    // Replace the user's wording to distinguish intentional disclosures
    // from any automatic inclusion of column names or provenance.
    if (edit) {
      await dialog.getByLabel("What do you want to learn?").fill(goal);
      await dialog.getByLabel("One row represents").fill(oneRow);
      for (const [i,key] of ["ride_id","weekday","miles"].entries()) {
        await dialog.getByLabel("Description for "+key).fill(fields[i].description);
        await dialog.getByLabel("Unit for "+key).fill(fields[i].unit || "");
      }
    }
    await command("Review request");
    const request=dialog.locator("#agentRequest");
    assert.equal(await request.isEditable(),false);
    return JSON.parse(await request.inputValue());
  }
  async function preview(packet,sample=false) {
    const baseline=await messages();
    if (sample) {
      await command("Use sample reply");
      assert.equal(JSON.parse(await response.inputValue()).request,packet.request);
    } else await response.fill(JSON.stringify(proposal(packet.request)));
    assert.equal(await messages(),baseline);
    await command("Preview pipeline");
    await dialog.locator(".agentGrid .plotPoint").first().waitFor();
    assert.ok(await messages()>baseline);
    assert.deepEqual(await dialog.locator(".dashNumber").allTextContents(),["91","5"]);
  }
  const first=await describe();
  await preview(first,true);
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  assert.deepEqual(await snapshot(),before);
  assert.equal(await page.locator("#sql").inputValue(),sourceSQL);
  assert.equal(await page.locator("#results tbody tr").count(),6);

  const packet=await describe(true);
  assert.equal(await dialog.getByRole("button",{name:"Use sample reply"}).count(),0);
  assert.notEqual(packet.request,first.request);
  assert.match(packet.request,/^[a-f0-9-]{36}$/);
  assert.match(packet.instructions,/field IDs/);
  assert.deepEqual(packet,{
    version:1,request:packet.request,source:"B1",goal,oneRow,fields,instructions:first.instructions,
    example:{version:1,request:packet.request,createPipeline:{
      source:"B1",silver:{conversions:[]},gold:{operation:"count",group:"F2"},
      dashboard:{title:"Overview",widgets:[
        {title:"Total records",kind:"counter",op:"sum",measure:"metric"},
        {title:"Records by group",kind:"bar",op:"sum",measure:"metric",group:"group"}
      ]}
    }}
  });
  const reviewed=await dialog.locator("#agentRequest").inputValue();
  const [outgoing]=await Promise.all([page.waitForEvent("download"),command("Download JSON")]);
  assert.equal(outgoing.suggestedFilename(),"pipeline-request.json");
  assert.equal(fs.readFileSync(await outgoing.path(),"utf8"),reviewed);
  assert.doesNotMatch(reviewed,/rides_[ab]|ride_id|weekday|miles|dv_input|weekly_miles|Cycling overview|\bThu\b|SELECT |bronze\./i);
  const baseline=await messages();
  async function reject(reply,pattern) {
    await response.fill(JSON.stringify(reply));
    await command("Preview pipeline");
    assert.match(await dialog.locator("#error:visible").innerText(),pattern);
    assert.equal(await dialog.locator(".pipelineReview,.agentGrid").count(),0);
    assert.equal(await messages(),baseline);
  }
  await reject(proposal(first.request),/different request/);
  const unauthorized=proposal(packet.request);
  unauthorized.createPipeline.silver.dedup.key="ride_id";
  await reject(unauthorized,/field ID/);
  const scripted=proposal(packet.request);
  scripted.createPipeline.gold.sql="SELECT 'PRIVATE_QUERY'";
  await reject(scripted,/supported properties/);
  const badChart=proposal(packet.request);
  badChart.createPipeline.dashboard.widgets[0].measure="F3";
  await reject(badChart,/field ID/);
  const excluded=proposal(packet.request);
  excluded.createPipeline.dashboard.widgets[0].measure="invalid";
  await reject(excluded,/excludes invalid amounts/);
  // Send both clicks in one browser task so the stop always happens
  // during candidate startup, before even a fast worker can respond.
  const pasted=JSON.stringify(proposal(packet.request));
  await response.fill(pasted);
  await dialog.getByRole("button",{name:"Preview pipeline"}).evaluate(button=>{
    button.click();
    document.querySelector('#dialog [role=status] button').click();
  });
  assert.match(await dialog.locator("#error:visible").innerText(),/Stopped/);
  assert.equal(await messages(),baseline+1);
  assert.equal(await response.inputValue(),pasted);
  await preview(packet);
  await command("Back");
  assert.equal(await response.inputValue(),pasted);
  assert.equal(await dialog.locator("#agentRequest").inputValue(),reviewed);
  await preview(packet);
  await dialog.getByText("Check field mapping").click();
  assert.match(await dialog.innerText(),/F3 → miles\s*Distance traveled \(mi\)/);
  const review=dialog.locator(".pipelineReview");
  async function stage(layer,pattern) {
    const step=review.locator(".pipelineStage."+layer);
    const header=step.locator("summary");
    assert.match(await header.textContent(),pattern);
    await header.click();
    const sql=await step.locator("pre").innerText();
    await header.click();
    return sql;
  }
  assert.equal(await stage("bronze",/Append 2 tables.*6 rows/),sourceSQL);
  const silverSQL=await stage("silver",/6 rows.*Check ride_id.*5 accepted.*1 repeat/);
  assert.match(silverSQL,/PARTITION BY dv_key[\s\S]*WHEN dv_copy > 1 THEN 'repeat'/);
  const goldSQL=await stage("gold",/Sum miles by weekday.*accepted only.*5 rows/);
  assert.match(goldSQL,/WHERE dv_status = 'accepted'[\s\S]*sum\(dv_amount\) AS total[\s\S]*GROUP BY 1/);
  const chart=dialog.locator(".agentGrid article").last();
  await chart.locator(".agentSQL summary").click();
  assert.match(await chart.locator("pre").innerText(),/sum\(g\."total"\)[\s\S]*FROM "gold"\.[\s\S]*GROUP BY g\."weekday"/);
  assert.deepEqual(await chart.locator("tbody td").allTextContents(),
    ["Mon","30.000000","Sat","10.000000","Sun","13.000000","Thu","13.000000","Tue","25.000000"]);

  await command("Add pipeline and dashboard");
  await counts(["91","5"]);
  assert.deepEqual(await board.locator(".dashName option").allTextContents(),["Cycling overview","Travel by day"]);
  await board.locator("#dashFilters select").selectOption({label:"Thu"});
  await counts(["13","1"]);
  await page.keyboard.press("Control+s");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const text=fs.readFileSync(await download.path(),"utf8");
  for (const privateText of [first.request,packet.request,packet.goal,packet.oneRow,...packet.fields.map(f=>f.description)])
    assert.ok(!text.includes(privateText));
  assert.doesNotMatch(text,/PRIVATE_|createPipeline|agentResponse|instructions|003,Thu/);
  const saved=JSON.parse(text);
  assert.equal(saved.version,4);
  assert.deepEqual(saved.views.slice(0,-2),before.views);
  assert.deepEqual(saved.workspace.drafts,before.workspace.drafts);
  assert.deepEqual(saved.workspace.boards.items[0],before.workspace.boards.items[0]);
  assert.equal(saved.workspace.panel,"dashboard");
  assert.equal(saved.workspace.boards.active,1);
  assert.equal(saved.workspace.pipeline.index,2);
  const [source,prepare,summary]=saved.workspace.pipeline.steps;
  assert.deepEqual([source.customSql,prepare.customSql,summary.customSql],[null,null,null]);
  assert.equal(source.mode,"append");
  assert.equal(prepare.checking,true);
  assert.deepEqual(prepare.dedup,{key:"ride_id",measure:"miles"});
  assert.equal(prepare.columns.find(c=>c.name==="miles").type,"number");
  assert.deepEqual([summary.operation,summary.group,summary.checked],["sum","weekday",true]);
  const [silver,gold]=saved.views.slice(-2);
  assert.equal(silver.sql,silverSQL);
  assert.equal(gold.sql,goldSQL);
  assert.equal(prepare.saved,"silver."+silver.name);
  assert.equal(summary.saved,"gold."+gold.name);
  const added=saved.workspace.boards.items[1];
  assert.equal(added.source,summary.saved);
  assert.deepEqual(added.filters,[{source:summary.saved,column:"weekday"}]);
  assert.deepEqual(added.widgets.map(w=>w.measure),["total","valid_count","total"]);
  await storage();

  // A fresh page has only the project download and built-in source files.
  // The temporary Thursday selection and the request should be gone.
  await page.reload();
  await page.locator("#lesson").waitFor();
  await click("#project");
  await command("Open project");
  await dialog.locator("input[type=file]").setInputFiles({
    name:download.suggestedFilename(),mimeType:"application/json",buffer:Buffer.from(text)
  });
  await command("Review project");
  await command("Open and run");
  await counts(["91","5"]);
  await click("#dashEdit");
  await board.getByRole("button",{name:"Edit Distance",exact:true}).click();
  await page.locator("#dashInspector").getByLabel("Calculation").selectOption("avg");
  await counts(["18.2","5"]);
  await click("#dashEdit");
  await click("#pipeline");
  await page.locator("#next:enabled").waitFor();
  assert.equal(await page.locator("#sql").inputValue(),gold.sql);
  const settings=page.locator("#settings");
  if (!await settings.isVisible()) await click("#toggleSettings");
  const group=settings.getByRole("combobox",{name:"Group by",exact:true});
  assert.equal(await group.inputValue(),"weekday");
  await settings.getByLabel("Calculation").selectOption("avg");
  await group.selectOption("");
  await click("#run");
  await page.locator("#next:enabled").waitFor();
  assert.match(await page.locator("#answer strong").innerText(),/^18\.2 /);
  await click("#steps .silver");
  await page.locator("#next:enabled").waitFor();
  assert.equal(await page.locator("#sql").inputValue(),silver.sql);
  assert.deepEqual(await page.locator("#statuses button").allTextContents(),["All rows · 6","5 accepted","1 repeat"]);
  if (!await settings.isVisible()) await click("#toggleSettings");
  assert.equal(await settings.getByLabel("Record key").inputValue(),"ride_id");
  assert.equal(await settings.getByLabel("Numeric measure").inputValue(),"miles");
  await storage();
  assert.deepEqual(unexpected,[]);
});
