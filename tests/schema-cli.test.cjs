const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {run} = require("../cli/datavibes.cjs");
const {read,serialize} = require("../cli/manifest.cjs");
const {parseRecipe} = require("../src/project.js");

function orders(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"dv-order-schemas-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const manifest = {
    version:1, name:"Store orders", schemas:["bronze","silver","gold","sales","forecast"],
    inputs:[{name:"orders",file:"orders.csv"}],
    views:[{name:"sales.orders",file:"sales.sql"},{name:"bronze.totals",file:"totals.sql"}],
    checks:[{name:"Confirm total",file:"check.sql"}]
  };
  const write = (file,text)=>fs.writeFileSync(path.join(dir,file),text);
  write("datavibes.json",JSON.stringify(manifest));
  write("orders.csv","id,price\n001,25\n002,40\n");
  write("sales.sql","SELECT id, price::INT AS price FROM bronze.orders");
  write("totals.sql","SELECT sum(price) AS total FROM sales.orders");
  write("check.sql","SELECT total = 65 FROM bronze.totals");
  write("id.json",JSON.stringify({description:"Original order ID",expectations:[{type:"unique"}]}));
  return {dir,manifest,write};
}

test("manifest schemas are explicit, bounded and separate table identities by schema",async t=>{
  const {dir,manifest} = orders(t);
  const changed = updates=>read(dir,JSON.stringify({...manifest,...updates}));
  assert.throws(()=>changed({schemas:undefined}),/silver.name/);
  assert.throws(()=>changed({schemas:["sales"]}),/required schema/);
  assert.throws(()=>changed({schemas:[...manifest.schemas,"python"]}),/reserved/);
  assert.throws(()=>changed({schemas:[...manifest.schemas,"sales"]}),/exists/);
  assert.throws(()=>changed({schemas:Array(65).fill("sales")}),/64/);
  assert.throws(()=>changed({views:[{name:"unknown.orders",file:"sales.sql"}]}),/declared schema/);
  assert.throws(()=>changed({views:[{name:"bronze.orders",file:"sales.sql"}]}),/Duplicate/);
  await assert.rejects(run(["exercise",dir,"--init"]),/schemas list/);
  assert.equal(fs.existsSync(path.join(dir,"exercise.json")),false);
  await assert.rejects(run(["eval",dir,"--init","--input","bronze.totals"]),/Bronze table/);
  assert.equal(fs.existsSync(path.join(dir,"evals.json")),false);
});

test("file aliases resolve once and restricted contracts reject qualified names before staging",async t=>{
  const {dir,manifest,write}=orders(t);
  const parse=names=>read(dir,JSON.stringify({...manifest,views:[],
    inputs:names.map(name=>({name,file:"orders.csv"}))}));
  assert.throws(()=>parse(["orders","bronze.orders"]),/Duplicate name: bronze.orders/);
  assert.throws(()=>parse(["sales.orders","sales.orders"]),/Duplicate name: sales.orders/);
  assert.throws(()=>parse(["unknown.orders"]),/declared schema/);
  for (const name of ["session.orders","python.result","sales.extra.orders","unsafe/name","sales.Orders"])
    assert.throws(()=>parse([name]));
  const inputs=[{name:"silver.orders",file:"orders.csv"}];
  write("datavibes.json",JSON.stringify({...manifest,schemas:undefined,inputs,views:[],checks:[]}));
  assert.deepEqual(read(dir).sources.map(s=>[s.layer,s.name]),[["silver","orders"]]);
  assert.throws(()=>read(dir,undefined,{bareInputs:true}),/bare Bronze/);
  await assert.rejects(run(["exercise",dir,"--init"]),/bare Bronze/);
  for (const name of ["silver.orders","bronze.orders"])
    await assert.rejects(run(["eval",dir,"--init","--input",name]),/Bronze table/);
  assert.equal(fs.existsSync(path.join(dir,"evals.json")),false);
});

test("the CLI maps same-named files across schemas, runs SQL jobs and replays qualified checks",async t=>{
  const {dir,manifest,write}=orders(t);
  const schemas=[...manifest.schemas,"returns","select"];
  const inputs=[{name:"sales.orders",file:"orders.csv"},{name:"returns.orders",file:"refunds.csv"},
    {name:"select.orders",file:"codes.csv"},...manifest.inputs];
  const views=[{name:"sales.net",file:"net.sql"}];
  write("refunds.csv","id,reason\n002,late\n");
  write("codes.csv","id\n001\n");
  write("net.sql",'SELECT s.id, s.price FROM sales.orders s LEFT JOIN "returns".orders r USING (id) JOIN "select".orders c USING (id) WHERE r.id IS NULL');
  write("check.sql","SELECT count(*) = 1 AND min(id) = '001' FROM sales.net");
  write("datavibes.json",JSON.stringify({...manifest,schemas,inputs,views}));
  const note=await run(["annotate",dir,"--table","returns.orders","--column","id","--file","id.json"]);
  assert.equal(note.table,"returns.orders");
  const validation=await run(["validate",dir,"--json"]);
  assert.equal(validation.checks[0].passed,true);
  assert.equal(validation.quality[0].passed,true);
  const output=await run(["run",dir,"--out","net.datavibes.json","--json"]);
  assert.equal(output.run.status,"succeeded",output.error);
  const project=parseRecipe(fs.readFileSync(output.output,"utf8"));
  assert.equal(project.version,24);
  assert.deepEqual(project.inputs.map(s=>s.layer),["sales","returns","select","bronze"]);
  assert.deepEqual(project.inputs.map(s=>s.columns.length),[2,2,1,2]);
  const net=project.jobs.runs[0].tasks.find(t=>t.output==="sales.net");
  assert.deepEqual(net.dependsOn.sort(),["returns.orders","sales.orders","select.orders"]);
  await run(["eval",dir,"--init","--table","returns.orders"]);
  const replay=await run(["eval",dir,"--json"]);
  assert.equal(replay.ok,true,replay.error);
});

test("a CLI job binds forward references by qualified name and opens the author's last view",async t=>{
  const {dir,manifest,write} = orders(t);
  const views = [{name:"silver.orders",file:"summary.sql"},{name:"gold.orders",file:"sales.sql"}];
  const annotations = [{table:"gold.orders",column:"id",expectations:[{type:"unique"}]}];
  write("datavibes.json",JSON.stringify({...manifest,schemas:undefined,views,annotations}));
  write("summary.sql","SELECT sum(price) AS total FROM gold.orders");
  write("check.sql","SELECT total = 65 FROM silver.orders");
  const result = await run(["run",dir,"--out","report.datavibes.json","--json"]);
  assert.equal(result.run.status,"succeeded",result.error);
  const spec = parseRecipe(fs.readFileSync(result.output,"utf8"));
  assert.deepEqual(spec.views.map(v=>v.layer+"."+v.name),views.map(v=>v.name));
  assert.equal(spec.workspace.selected,"gold.orders");
  assert.equal(spec.workspace.drafts[0].target,"gold.orders");
  const tasks = spec.jobs.runs[0].tasks;
  assert.deepEqual(tasks.filter(t=>t.kind==="sql").map(t=>[t.output,t.dependsOn]),[
    ["bronze.orders",[]],["gold.orders",["bronze.orders"]],["silver.orders",["gold.orders"]]
  ]);
  assert.equal(tasks.find(t=>t.kind==="quality").status,"succeeded");
  assert.deepEqual(tasks.find(t=>t.kind==="check").dependsOn,["silver.orders"]);
  const saved = fs.readFileSync(result.output,"utf8");
  write("sales.sql","SELECT * FROM silver.orders");
  await assert.rejects(run(["build",dir,"--replace","--out","report.datavibes.json"]),/Dependency cycle/);
  assert.equal(fs.readFileSync(result.output,"utf8"),saved);
});

test("CLI schemas, checks, kind and annotations survive catalog, validate, build and run",async t=>{
  const {dir,manifest} = orders(t);
  const report = await run(["catalog",dir]);
  assert.deepEqual(report.schemas,manifest.schemas);
  assert.deepEqual(report.catalog.map(t=>[t.layer,t.name,t.kind]),[
    ["bronze","orders","table"],["sales","orders","view"],["bronze","totals","view"]
  ]);
  await run(["annotate",dir,"--table","sales.orders","--column","id","--file","id.json"]);
  const valid = await run(["validate",dir]);
  assert.equal(valid.checks[0].passed,true);
  assert.equal(valid.quality[0].passed,true);
  for (const command of ["build","run"]) {
    const result = await run([command,dir,"--out",command+".datavibes.json"]);
    assert.notEqual(result.ok,false,result.error);
    const spec = parseRecipe(fs.readFileSync(result.output,"utf8"));
    assert.equal(spec.version,23);
    assert.deepEqual(spec.schemas,manifest.schemas);
    assert.equal(spec.annotations[0].table,"sales.orders");
    assert.equal(spec.workspace.selected,"bronze.totals");
    if (command === "run") assert.equal(spec.jobs.runs[0].status,"succeeded");
  }
});

test("a manifest can open straight to a dashboard on a single file with no views",t=>{
  const {dir,manifest}=orders(t);
  for (const layer of ["bronze","silver","gold"]) {
    const source=layer+".orders";
    const board={name:"Orders",source,filters:["id"],widgets:[{title:"Records",kind:"counter",op:"count"}]};
    const inputs=[{name:layer==="bronze"?"orders":source,file:"orders.csv"}];
    const project=read(dir,JSON.stringify({version:1,name:manifest.name,inputs,dashboards:[board]}));
    const catalog=[{layer,name:"orders",kind:"table",columns:[["id","VARCHAR"],["price","VARCHAR"]],depends:[]}];
    const spec=parseRecipe(serialize(project,catalog));
    assert.equal(spec.version,26);
    assert.equal(spec.workspace.selected,source);
    assert.equal(spec.workspace.boards.items[0].filters[0].source,source);
    assert.deepEqual(spec.views,[]);
  }
});

test("v1 dashboards and mapped filters use qualified catalog names including a real dataset schema",async t=>{
  const {dir,manifest,write}=orders(t);
  const schemas=[...manifest.schemas,"dataset"];
  const inputs=[...manifest.inputs,{name:"dataset.orders",file:"recent.csv"}];
  write("recent.csv","id,price\n002,40\n");
  const layout={name:"Store totals",source:"dataset.orders",widgets:[
    {kind:"counter",title:"Recent",op:"count"},
    {kind:"counter",title:"All",op:"count",source:"bronze.orders"},
    {kind:"counter",title:"Revenue",op:"sum",measure:"price",source:"sales.orders"}
  ],filters:[{source:"bronze.orders",column:"id",initial:"002",mappings:[
    {source:"dataset.orders",column:"id"},{source:"sales.orders",column:"id"}
  ]}]};
  const definition=board=>JSON.stringify({...manifest,schemas,inputs,dashboards:[board]});
  for (const source of ["orders","catalog:dataset.orders","session.orders","python.result","memory.dataset.orders"])
    assert.throws(()=>read(dir,definition({name:"Test",source,widgets:[layout.widgets[0]]})),/dashboard source/);
  assert.throws(()=>read(dir,definition({...layout,datasets:[]})),/dashboard datasets/);
  write("datavibes.json",definition(layout));
  const output=await run(["build",dir,"--out","dashboard.datavibes.json","--json"]);
  assert.equal(output.dashboards,1);
  const spec=parseRecipe(fs.readFileSync(output.output,"utf8"));
  assert.equal(spec.version,26);
  const board=spec.workspace.boards.items[0];
  assert.equal(board.source,"catalog:dataset.orders");
  assert.deepEqual(board.widgets.map(w=>w.source),["catalog:dataset.orders","bronze.orders","sales.orders"]);
  assert.deepEqual(board.filters[0].mappings.map(m=>m.source),["catalog:dataset.orders","sales.orders"]);
  assert.equal(spec.workspace.selected,"dataset.orders");
  assert.equal(spec.workspace.drafts[0].target,"dataset.orders");
  assert.equal((await run(["eval",dir,"--init"])).table,"dataset.orders");
  // The private source can read the identically named catalog table.
  layout.datasets=[{name:"orders",sql:"SELECT id, total FROM dataset.orders CROSS JOIN bronze.totals"}];
  layout.widgets.push({kind:"counter",title:"Filtered total",source:"dataset:orders",op:"sum",measure:"total"});
  layout.filters[0].mappings.push({source:"dataset:orders",column:"id"});
  write("datavibes.json",definition(layout));
  const result=await run(["lineage",dir,"--table","dataset.orders","--json"]);
  assert.deepEqual(result.lineage.charts.map(c=>c.via),["dataset.orders","dataset.orders","dataset.orders"]);
  assert.doesNotMatch(JSON.stringify(result.lineage),/CROSS JOIN|recent\.csv/);
  const job=await run(["run",dir,"--out","job.datavibes.json","--json"]);
  assert.equal(job.run.status,"succeeded",job.error);
  const task=job.run.tasks.find(t=>t.kind==="dashboard");
  assert.deepEqual(task.dependsOn.sort(),["bronze.orders","bronze.totals","dataset.orders","sales.orders"]);
  const saved=parseRecipe(fs.readFileSync(job.output,"utf8")).workspace.boards.items[0];
  assert.equal(saved.widgets[0].source,"catalog:dataset.orders");
  assert.equal(saved.widgets[3].source,"dataset.orders");
  assert.deepEqual(saved.datasets[0].depends.sort(),["bronze.totals","dataset.orders"]);
});
