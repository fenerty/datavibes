const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {run} = require("../cli/datavibes.cjs");
const {read} = require("../cli/manifest.cjs");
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
  return {dir,manifest};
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
