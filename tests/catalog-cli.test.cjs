const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {run} = require("../cli/datavibes.cjs");
const manifest = require("../cli/manifest.cjs");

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

test("annotations require an explicit target and never overwrite a changed manifest", async t => {
  const {dir, read, write} = await fixture(t);
  const original = manifest.source(dir);
  const {annotations} = manifest.read(dir, original);
  const args = ["annotate", dir, "--table", "gold.ride_log"];
  await assert.rejects(run(args), /--file/);
  await assert.rejects(run([...args, "--file", "note.json", "--clear"]), /--clear/);
  await assert.rejects(run([...args, "--clear", "--replace"]), /--clear/);
  await assert.rejects(run(["lineage",dir,"--table","gold.ride_log"]), /--column/);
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
  const edited = {...read("datavibes.json"), name:"Newer project"};
  write("datavibes.json", edited);
  assert.throws(() => manifest.writeAnnotations(dir, original, replaced), /changed/);
  assert.deepEqual(read("datavibes.json"), edited);
});

test("agents can read column origins, apply a rule beyond the preview, diagnose and repair it", {timeout:180000}, async t => {
  const {dir, file, read, write} = await fixture(t);
  const {catalog, annotations} = await run(["catalog",dir,"--table","gold.ride_log"]);
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].name,"ride_log");
  assert.ok(annotations.every(a => a.table === "gold.ride_log"));
  assert.ok(annotations.find(a => a.column === "miles").tags.includes("miles"));
  const {lineage} = await run(["lineage",dir,"--table","gold.ride_log","--column","miles"]);
  assert.equal(lineage.complete, true);
  assert.deepEqual(lineage.upstream.map(({table,column,depth}) => [table,column,depth]),
    [["silver.rides","dv_value",1],["bronze.rides","miles",2]]);
  const explained = await run(["quality",dir,"--show-sql"]);
  assert.ok(explained.quality.every(r => r.sql && !("rows" in r)));
  assert.match(explained.quality.find(r => r.type === "range").exceptionsSql, /"miles" < 0/);
  const built = await run(["build",dir]);
  assert.equal(built.quality.length, 5);
  assert.ok(built.quality.every(r => r.passed));
  const snapshot = read("rides.datavibes.json");
  assert.equal(snapshot.version, 6);
  assert.deepEqual(snapshot.annotations, read("datavibes.json").annotations);
  assert.doesNotMatch(JSON.stringify(snapshot), /"lineage"|"failed"|"passed"/);

  const original = read("datavibes.json");
  fs.writeFileSync(file("data/lookup.csv"), "id\n" +
    Array.from({length:202}, (_,i) => i === 201 ? "200" : String(i)).join("\n") + "\n");
  original.inputs.push({name:"lookup",file:"data/lookup.csv"});
  write("datavibes.json", original);
  const target = ["--table","bronze.lookup","--column","id"];
  write("note.json", {description:"Lookup key", tags:["id"], expectations:[{type:"unique"}]});
  const edited = await run(["annotate",dir,...target,"--file","note.json"]);
  assert.equal(edited.annotation.column, "id");
  const failed = spawnSync(process.execPath, [path.resolve(__dirname, "../cli/datavibes.cjs"),
    "quality",dir,"--table","bronze.lookup","--json","--show-sql"], {encoding:"utf8", timeout:90000});
  assert.equal(failed.status,1,failed.stderr);
  const report = JSON.parse(failed.stdout);
  assert.equal(report.ok,false);
  assert.equal(report.quality.length,1);
  const [{sql, exceptionsSql, ...counts}] = report.quality;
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
