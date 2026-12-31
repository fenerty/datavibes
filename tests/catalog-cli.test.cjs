const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {run} = require("../cli/datavibes.cjs");
const manifest = require("../cli/manifest.cjs");
const {catalogMatches} = require("../src/catalog-search.js");

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dv-catalog-"));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const dir = path.join(root, "rides");
  await run(["init", dir, "--example", "rides"]);
  const file = name => path.join(dir, name);
  const write = (name, value) => fs.writeFileSync(file(name), JSON.stringify(value));
  const read = name => JSON.parse(fs.readFileSync(file(name), "utf8"));
  return {dir, file, read, write};
}

test("catalog tag targets remain exact across scopes, independent of free text",()=>{
  const columns=[["id","VARCHAR"],["Area","VARCHAR"],["price","INTEGER"]];
  const catalog=["sales","returns","forecast"].map(layer=>({layer,name:"orders",columns}));
  const annotations=[
    {table:"sales.orders",column:"id",tags:["Zone"]},
    {table:"sales.orders",column:"Area",tags:["ZONE"]},
    {table:"sales.orders",tags:["zone"]},
    {table:"returns.orders",column:"price",tags:["zone"],description:"Return amount"},
    {table:"forecast.orders",tags:["zone code"],description:"Zone"},
    {table:"forecast.orders",column:"removed",tags:["zone"]}
  ];
  const find=(text,options)=>catalogMatches({project:{annotations},catalog},text,options);
  const filter={tag:" zOnE "};
  const [sales,returns]=find("",filter);
  assert.deepEqual(sales.tagMatches,[
    {table:"sales.orders",tag:"zone"},
    {table:"sales.orders",column:"id",tag:"Zone"},
    {table:"sales.orders",column:"Area",tag:"ZONE"}
  ]);
  assert.equal(sales.column,undefined);
  assert.equal(sales.hint,"Tag · zone +2");
  assert.equal(returns.column,"price");
  const area=find("Area",filter);
  assert.deepEqual(area.map(hit=>hit.column),["Area","Area"]);
  assert.equal(area[1].hint,"Area · Tag on price · zone");
  assert.equal(find("price",filter)[0].hint,"price · Object tag · zone +2");
  assert.equal(find("sales.orders.AREA",filter)[0].column,"Area");
  assert.deepEqual(find("retURN amo",{...filter,schema:"returns"}),[returns]);
  assert.deepEqual(find("",{...filter,schema:"forecast"}),[]);
  assert.deepEqual(find("",{tag:"zon"}),[]);
  assert.equal(find("zon").length,3);
  assert.equal(find("area",{schema:"sales"})[0].column,"Area");
});

test("annotations require an explicit target and never overwrite a changed manifest", async t => {
  const {dir, read, write} = await fixture(t);
  const original = manifest.source(dir);
  const {annotations} = manifest.read(dir, original);
  const args = ["annotate", dir, "--table", "gold.ride_log"];
  for (const filter of ["--tag","--search","--schema"]) {
    await assert.rejects(run(["catalog",dir,filter,"  "]),/nonempty/);
    await assert.rejects(run(["catalog",dir,filter,"a",filter,"b"]),/repeated/);
    await assert.rejects(run(["quality",dir,filter,"a"]),/Unexpected/);
  }
  await assert.rejects(run(["catalog",dir,"--schema","missing"]),/declared schema/);
  await assert.rejects(run(args), /--file/);
  await assert.rejects(run([...args, "--file", "note.json", "--clear"]), /--clear/);
  await assert.rejects(run([...args, "--clear", "--replace"]), /--clear/);
  await assert.rejects(run(["lineage",dir,"--column","miles"]), /--table/);
  await assert.rejects(run(["lineage",dir,"--table","gold.ride_log","--column",""]), /nonempty/);
  const opts = {table:"gold.ride_log", dir, file:"note.json"};
  const catalog = [{layer:"gold", name:"ride_log", columns:[["miles","INTEGER"]]}];
  write("note.json", {description:"New description"});
  assert.throws(() => manifest.edit(opts, annotations, catalog), /already exists/);
  const replaced = manifest.edit({...opts, replace:true}, annotations, catalog);
  assert.deepEqual(replaced.find(a => a.table === opts.table && !a.column),
    {table:opts.table, description:"New description"});
  assert.throws(() => manifest.edit({...opts, replace:true, file:"../note.json"}, annotations, catalog), /relative/);
  write("note.json", {table:"silver.rides", tags:["from file"]});
  assert.throws(() => manifest.edit({...opts, replace:true}, annotations, catalog), /Unknown/);
  write("note.json", {description:""});
  assert.throws(() => manifest.edit({...opts, replace:true}, annotations, catalog), /--clear/);
  const pair=[...catalog,{layer:"silver",name:"orders",columns:[["distance","INTEGER"]]}];
  write("note.json",{primaryKey:["distance"]});
  const parent=manifest.edit({...opts,table:"silver.orders"},[],pair);
  write("note.json",{foreignKeys:[{columns:["miles"],source:"silver.orders",sourceColumns:["distance"]}]});
  const linked=manifest.edit(opts,parent,pair);
  assert.equal(linked[1].foreignKeys[0].source,"silver.orders");
  assert.throws(()=>manifest.edit({table:"silver.orders",clear:true},linked,pair),/primary key/);
  assert.deepEqual(manifest.edit({table:opts.table,clear:true},linked,pair),parent);
  const edited = {...read("datavibes.json"), name:"Newer project"};
  write("datavibes.json", edited);
  assert.throws(() => manifest.writeAnnotations(dir, original, replaced), /changed/);
  assert.deepEqual(read("datavibes.json"), edited);
});

test("profiles require an exact target and reveal values only on request", {timeout:120000}, async t => {
  const {dir,file,read,write} = await fixture(t);
  const table = "gold.ride_log";
  const args = ["profile",dir,"--table",table,"--column","miles"];
  await assert.rejects(run(["profile",dir,"--column","miles"]),/--table/);
  await assert.rejects(run(["profile",dir,"--table",table]),/--column/);
  await assert.rejects(run(["catalog",dir,"--show-values"]),/Unexpected/);
  await assert.rejects(run([...args,"--show-values","--show-values"]),/repeated/);
  await assert.rejects(run(["profile",dir,"--table",table,"--column","Miles"]),/supported column/);
  await assert.rejects(run(["profile",dir,"--table","gold.missing","--column","miles"]),/qualified table/);
  // An unrelated view that fails at execution must not block profiling a good
  // column. Inspecting the bad column must not echo the offending input.
  const doc = read("datavibes.json");
  doc.views.push({name:"gold.bad",file:"gold/bad.sql"});
  fs.writeFileSync(file("gold/bad.sql"),"SELECT cast(weekday AS INTEGER) AS invalid FROM bronze.rides");
  write("datavibes.json",doc);
  const counts = {total:5,missing:0,distinct:4};
  const report = await run(args);
  assert.deepEqual(report,{version:report.version,table,column:"miles",profile:counts});
  const values = await run([...args,"--show-values"]);
  assert.deepEqual(values.profile,{...counts,minimum:"10",maximum:"30",values:[
    {label:"13",count:2},{label:"10",count:1},{label:"25",count:1},{label:"30",count:1}
  ]});
  const failed = spawnSync(process.execPath, [path.resolve(__dirname,"../cli/datavibes.cjs"),
    "profile",dir,"--table","gold.bad","--column","invalid","--json"],{encoding:"utf8",timeout:60000});
  assert.equal(failed.status,1,failed.stderr);
  assert.equal(JSON.parse(failed.stdout).ok,false);
  assert.doesNotMatch(failed.stdout+failed.stderr,/Mon|Tue|Thu|Sat|Sun|Conversion Error/);
});

test("agents can read column origins, apply a rule beyond the preview, diagnose and repair it", {timeout:180000}, async t => {
  const {dir, file, read, write} = await fixture(t);
  // Both bronze.rides and gold.ride_log match this label and text.
  const {catalog, annotations, tagMatches} = await run(["catalog",dir,"--table","gold.ride_log",
    "--tag"," CYCLING ","--search","ride","--json"]);
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].name,"ride_log");
  assert.ok(annotations.every(a => a.table === "gold.ride_log"));
  assert.ok(annotations.find(a => a.column === "miles").tags.includes("miles"));
  assert.deepEqual(tagMatches,[{table:"gold.ride_log",tag:"cycling"}]);
  const {lineage} = await run(["lineage",dir,"--table","gold.ride_log","--column","miles"]);
  assert.equal(lineage.complete, true);
  assert.deepEqual(lineage.upstream.map(({table,column,depth}) => [table,column,depth]),
    [["silver.rides","dv_value",1],["bronze.rides","miles",2]]);
  assert.deepEqual(lineage.boundaries,["bronze.rides"]);
  assert.deepEqual(lineage.checks.map(r=>r.type),["not_null","range"]);
  assert.deepEqual(lineage.charts.map(w=>w.title),
    ["Total miles","Miles per ride","Miles by riding day","Ride details"]);
  const overview = await run(["lineage",dir,"--table","bronze.rides"]);
  assert.deepEqual(overview.lineage.downstream.map(r=>[r.table,r.depth]),[["silver.rides",1],["gold.ride_log",2]]);
  assert.equal(overview.lineage.checks.length,5);
  assert.equal(overview.lineage.charts.length,8);
  assert.ok(overview.lineage.charts.every(w=>w.scope==="table" && w.depth===2));
  const explained = await run(["quality",dir,"--show-sql"]);
  assert.ok(explained.quality.every(r => r.sql && !("rows" in r)));
  assert.match(explained.quality.find(r => r.type === "range").exceptionsSql, /"miles" < 0/);
  const built = await run(["build",dir]);
  assert.equal(built.quality.length, 5);
  assert.ok(built.quality.every(r => r.passed));
  const snapshot = read("rides.datavibes.json");
  assert.equal(snapshot.version, 6);
  assert.deepEqual(snapshot.annotations, read("datavibes.json").annotations);
  const {catalogImpact} = require("../src/catalog-impact.js");
  const model = await run(["catalog",dir]);
  assert.deepEqual(catalogImpact({...model,boards:snapshot.workspace.boards},"gold.ride_log","miles"),lineage);
  assert.deepEqual(catalogImpact({...model,boards:snapshot.workspace.boards},"bronze.rides"),overview.lineage);
  assert.doesNotMatch(JSON.stringify(snapshot), /"lineage"|"failed"|"passed"/);

  const original = read("datavibes.json");
  fs.writeFileSync(file("data/lookup.csv"), "id\n" +
    Array.from({length:202}, (_,i) => i === 201 ? "200" : String(i)).join("\n") + "\n");
  original.inputs.push({name:"lookup",file:"data/lookup.csv"});
  original.annotations.push({table:"bronze.lookup",primaryKey:["id"]});
  write("datavibes.json", original);
  const keys=await run(["check-keys",dir,"--table","bronze.lookup"]);
  assert.equal(keys.passed,false);
  assert.deepEqual(keys.checks,[{table:"bronze.lookup",primaryKey:["id"],rows:202,failed:2,incomplete:0}]);
  original.annotations.pop();
  write("datavibes.json",original);
  const target = ["--table","bronze.lookup","--column","id"];
  // A passed refresh requirement must never excuse another failed CLI check.
  const expectations=[{type:"unique"},{type:"not_null",blockRefresh:true}];
  write("note.json", {description:"Lookup key", tags:["id"], expectations});
  const edited = await run(["annotate",dir,...target,"--file","note.json"]);
  assert.equal(edited.annotation.column, "id");
  assert.deepEqual(edited.annotation.expectations,expectations);
  const failed = spawnSync(process.execPath, [path.resolve(__dirname, "../cli/datavibes.cjs"),
    "quality",dir,"--table","bronze.lookup","--json","--show-sql"], {encoding:"utf8", timeout:90000});
  assert.equal(failed.status,1,failed.stderr);
  const report = JSON.parse(failed.stdout);
  assert.equal(report.ok,false);
  assert.equal(report.quality.length,2);
  const [{sql, exceptionsSql, ...counts},required] = report.quality;
  assert.equal(required.blockRefresh,true);
  assert.equal(required.passed,true);
  assert.deepEqual(counts,{table:"bronze.lookup",column:"id",type:"unique",failed:2,total:202,passed:false});
  assert.match(sql,/count\(\*\)/);
  assert.deepEqual((await run(["query",dir,"--sql",exceptionsSql])).rows,[["200"],["200"]]);
  assert.equal((await run(["build",dir,"--replace"])).ok, false);
  assert.deepEqual(read("rides.datavibes.json"), snapshot);
  const exported = await run(["export",dir,"--table","gold.ride_log","--out","blocked.parquet"]);
  assert.equal(exported.ok,false);
  assert.equal(fs.existsSync(file("blocked.parquet")),false);
  // Simulate a schema edit. The stale target must still be removable.
  fs.writeFileSync(file("data/lookup.csv"), "code\n001\n");
  await assert.rejects(run(["validate",dir]), /id/);
  assert.equal((await run(["annotate",dir,...target,"--clear"])).annotation, null);
  assert.deepEqual(read("datavibes.json"), original);
  assert.ok((await run(["validate",dir])).quality.every(item => item.passed));
});
