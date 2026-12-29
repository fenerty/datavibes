const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {importDbt} = require("../cli/dbt.cjs");
const {relationKey,translate} = require("../cli/dbt-sql.cjs");
const {run} = require("../cli/datavibes.cjs");

const metadata = {dbt_schema_version:"https://schemas.getdbt.com/dbt/manifest/v12.json",
  invocation_id:"same-build",adapter_type:"duckdb",dbt_version:"1.12.0"};
const src = "source.market.raw.orders", first = "model.market.sales", last = "model.market.daily";
const check = "test.market.positive_values.ab123";
const relation = '"memory"."main"."sales"';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"dv-dbt-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file = name=>path.join(dir,name);
  const write = (name,data)=>fs.writeFileSync(file(name),typeof data==="string"?data:JSON.stringify(data));
  const read = name=>fs.readFileSync(file(name),"utf8");
  const doc = {version:1,name:"Shop",inputs:[{name:"receipts",file:"rows.csv"}]};
  write("datavibes.json",doc);
  write("rows.csv","code,amount\n010,9\n011,11\n");
  fs.mkdirSync(file("target"));
  function model(unique_id, dep, compiled_code) {
    const name = unique_id.split(".")[2];
    return {resource_type:"model",unique_id,name,alias:name,relation_name:'"memory"."main"."'+name+'"',
      language:"sql",compiled:true,compiled_code,config:{materialized:"view"},depends_on:{nodes:[dep]}};
  }
  const data = {metadata,sources:{[src]:{unique_id:src,relation_name:"raw.orders",description:"One source receipt."}},
    nodes:{
      [last]:model(last,first,"SELECT sum(sales.value_usd) AS amount FROM "+relation),
      [first]:{...model(first,src,"SELECT orders.code, amount::INTEGER AS value_usd FROM raw.orders"),
        tags:["money"],columns:{value_usd:{description:"Revenue in USD.",tags:["usd"]}}},
      [check]:{...model(check,first,"SELECT code FROM "+relation+" WHERE value_usd < 0"),
        resource_type:"test",config:{materialized:"test",severity:"ERROR",error_if:"!= 0",warn_if:"!= 0",fail_calc:"count(*)"}}
    }};
  const results = {metadata:{...metadata},args:{which:"build"},results:[
    {unique_id:first,status:"success"},{unique_id:last,status:"success"},{unique_id:check,status:"pass",failures:0}]};
  write("target/manifest.json",data);
  write("target/run_results.json",results);
  write("map.json",{sources:{[src]:"bronze.receipts"},models:{[last]:"gold.daily",[first]:"silver.typed_sales"}});
  const opts = {dir,file:"map.json",target:"target"};
  return {file,write,read,data,results,opts};
}

test("translate exact table references without changing quoted text, nested comments or qualifiers",()=>{
  const input = "SELECT 'order''s FROM raw.orders', \"FROM raw.orders\" -- FROM raw.orders\n"+
    "/* FROM raw.orders /* FROM raw.orders */ */ FROM \"raw\".orders JOIN read_parquet('../sales.parquet') p ON true";
  const used = new Set();
  const refs = new Map([[relationKey("raw.orders"),"bronze.rows"]]);
  const {sql,dependsOn} = translate(input,refs,{"../sales.parquet":"bronze.sales"},used);
  assert.equal(sql,input.slice(0,input.indexOf('FROM "raw"'))+'FROM bronze.rows AS "orders" JOIN bronze.sales p ON true');
  assert.deepEqual(dependsOn,["bronze.rows","bronze.sales"]);
  assert.deepEqual([...used],["../sales.parquet"]);
  for (const query of ["SELECT $$FROM raw.orders$$","SELECT 'FROM raw.orders'","SELECT * FROM raw.orders_2",
    "SELECT * FROM read_parquet('/no')","SELECT * FROM raw.orders /* unfinished","SELECT * FROM read_parquet(x)"])
    assert.throws(()=>translate(query,refs,{},new Set()));
});

test("dbt input mappings distinguish equal short names and quote custom schemas",async t=>{
  const {read,write,opts}=fixture(t);
  const project=JSON.parse(read("datavibes.json"));
  project.schemas=["bronze","silver","gold","select"];
  project.inputs.push({name:"select.receipts",file:"current.csv"});
  write("datavibes.json",project);
  write("current.csv","code,amount\n123,42\n");
  const map=JSON.parse(read("map.json"));
  write("map.json",{...map,sources:{[src]:"silver.receipts"}});
  await assert.rejects(importDbt(opts),/Declare silver\.receipts/);
  write("map.json",{...map,sources:{[src]:"select.receipts"}});
  const tasks=[];
  await importDbt(opts,task=>tasks.push(task));
  assert.deepEqual(tasks.find(t=>t.output==="silver.typed_sales").dependsOn,["select.receipts"]);
  assert.match(read("dbt-import/silver.typed_sales.sql"),/FROM "select"\."receipts" AS "orders"/);
  const {rows}=await run(["query",opts.dir,"--sql","SELECT amount FROM gold.daily"]);
  assert.deepEqual(rows,[[42]]);
});

test("reject unmapped inputs, unsupported tests, mismatched artifacts and unsafe paths before publication",async t=>{
  const {file,write,opts,data,results} = fixture(t);
  await assert.rejects(importDbt({...opts,target:"../target"}),/relative/);
  await assert.rejects(importDbt({...opts,file:undefined}),/Map each dbt source/);
  const taskLog = [];
  write("target/run_results.json",{...results,metadata:{...metadata,invocation_id:"different"}});
  await assert.rejects(importDbt(opts),/same dbt/);
  results.results[2].status="fail";
  write("target/run_results.json",results);
  await assert.rejects(importDbt(opts,t=>taskLog.push(t)),/failed dbt/);
  assert.equal(taskLog[0].kind,"test");
  fs.unlinkSync(file("target/run_results.json"));
  for (const [edit,pattern] of [
    [n=>n[check].config.error_if=">5",/zero-failure/],
    [n=>n[check].config.limit=1,/zero-failure/],
    [n=>n[check].config.fail_calc="sum(cost)",/zero-failure/],
    [n=>n[check].config.store_failures=true,/zero-failure/],
    [n=>n[check].config.severity="WARN",/zero-failure/],
    [n=>n[first].config.materialized="incremental",/table and view/],
    [n=>n[last].language="python",/Compile all/],
    [n=>n[first].depends_on.nodes=[last],/Circular/],
    [n=>n[first].compiled_code="SELECT * FROM read_parquet('../secret.parquet')",/Map each literal/]
  ]) {
    const changed=structuredClone(data);
    edit(changed.nodes);
    write("target/manifest.json",changed);
    await assert.rejects(importDbt(opts),pattern);
    assert.equal(fs.existsSync(file("dbt-import")),false);
  }
  write("target/manifest.json",data);
  fs.symlinkSync(file("target"),file("dbt-import"),"junction");
  await assert.rejects(importDbt(opts),/Existing dbt/);
  fs.linkSync(file("target/manifest.json"),file("duplicate.json"));
  await assert.rejects(importDbt(opts),/regular/);
});

test("compile in dependency order, bind metadata, expose exceptions and protect edits on reimport",{timeout:90000},async t=>{
  const {file,read,write,opts} = fixture(t);
  const log=[];
  const result = await importDbt(opts,item=>log.push(item));
  assert.equal(result.matchedRun,true);
  assert.equal(result.reused,false);
  assert.deepEqual(result.outputs,["silver.typed_sales","gold.daily","gold.positive_values_exceptions"]);
  assert.deepEqual(log.filter(x=>x.kind==="dbt").map(x=>x.output),result.outputs.slice(0,2));
  assert.deepEqual(log.find(x=>x.kind==="test").dependsOn,["silver.typed_sales"]);
  assert.ok(log.every(x=>x.status==="succeeded"));
  const doc = JSON.parse(read("datavibes.json"));
  assert.equal(doc.annotations.find(a=>a.column==="value_usd").description,"Revenue in USD.");
  assert.deepEqual(doc.annotations.find(a=>a.table==="silver.typed_sales" && !a.column).tags,["money"]);
  assert.match(read(doc.checks[0].file),/NOT EXISTS/);
  // Keep an existing workspace's order and leave its own SQL alone.
  write("local.sql","SELECT * FROM gold.daily");
  const ordered = [{name:"silver.local",file:"local.sql"},...doc.views.toReversed()];
  const original = JSON.stringify({...doc,views:ordered},null,2)+"\n";
  write("datavibes.json",original);
  const repeat = await run(["dbt",opts.dir,"--target",opts.target,"--file",opts.file]);
  assert.equal(repeat.reused,true);
  assert.equal(repeat.run.kind,"dbt");
  assert.equal(repeat.run.tasks.find(x=>x.kind==="test").status,"succeeded");
  assert.equal(repeat.run.tasks.find(x=>x.output==="silver.local").kind,"sql");
  assert.equal(read("datavibes.json"),original);
  const built = await run(["build",opts.dir]);
  const project = JSON.parse(fs.readFileSync(built.output,"utf8"));
  assert.deepEqual(project.views.map(v=>v.layer+"."+v.name),ordered.map(v=>v.name));
  assert.equal(project.views.at(-1).sql.includes('bronze.receipts AS "orders"'),true);
  assert.equal(project.views[1].sql.includes("silver.typed_sales"),true);
  assert.doesNotMatch(JSON.stringify(project),/same-build|rows\.csv|target\/manifest|010,9/);
  const remapped = structuredClone(ordered);
  [remapped[1].file,remapped[2].file] = [remapped[2].file,remapped[1].file];
  write("datavibes.json",{...doc,views:remapped});
  await assert.rejects(importDbt(opts),/compare your edits/);
  assert.equal(read("local.sql"),"SELECT * FROM gold.daily");
  write("datavibes.json",original);
  write(doc.views[0].file,"SELECT 1 AS revised");
  await assert.rejects(importDbt(opts),/compare your edits/);
  assert.equal(read(doc.views[0].file),"SELECT 1 AS revised");
  assert.equal(fs.existsSync(file("dbt-import")),true);
});

test("dbt can map a Silver model to a Gold parent but only through explicit dependencies",async t=>{
  const {file,read,write,opts,data} = fixture(t);
  const original = JSON.parse(read("datavibes.json"));
  const project = {...original,schemas:["bronze","silver","gold"],
    views:[{name:"bronze.copy",file:"copy.sql"}]};
  write("copy.sql","SELECT * FROM bronze.receipts");
  write("datavibes.json",project);
  const models = {[last]:"silver.orders",[first]:"gold.orders"};
  write("map.json",{sources:{[src]:"bronze.copy"},models});
  await assert.rejects(importDbt(opts),/Declare bronze.copy/);
  write("map.json",{sources:{[src]:"bronze.receipts"},models});
  const changed = structuredClone(data);
  changed.nodes[last].compiled_code += " CROSS JOIN bronze.copy";
  write("target/manifest.json",changed);
  await assert.rejects(importDbt(opts),/dependencies differ/);
  assert.equal(fs.existsSync(file("dbt-import")),false);
  assert.deepEqual(JSON.parse(read("datavibes.json")),project);

  write("target/manifest.json",data);
  const log = [];
  await importDbt(opts,item=>log.push(item));
  assert.deepEqual(log.filter(t=>t.kind==="dbt").map(t=>[t.output,t.dependsOn]),[
    ["gold.orders",["bronze.receipts"]],["silver.orders",["gold.orders"]]
  ]);
  assert.equal(log.find(t=>t.kind==="test").status,"succeeded");
});

test("a test that passed in dbt can fail on current inputs without changing the project",{timeout:90000},async t=>{
  const {file,write,read,opts,data}=fixture(t);
  const original = read("datavibes.json");
  const log=[];
  write("rows.csv","code,amount\nPRIVATE_ROW,-1\n");
  await assert.rejects(importDbt(opts,item=>log.push(item)),/Failed local dbt tests/);
  assert.equal(log.find(item=>item.kind==="test").status,"failed");
  assert.doesNotMatch(JSON.stringify(log),/PRIVATE_ROW|rows\.csv|value_usd/);
  assert.equal(read("datavibes.json"),original);
  assert.equal(fs.existsSync(file("dbt-import")),false);
  data.nodes[first].compiled_code="SELECT code, 1 AS value_usd FROM raw.orders UNION ALL SELECT * FROM read_csv('blocked.csv')";
  write("target/manifest.json",data);
  await assert.rejects(importDbt(opts),/Could not bind the imported project/);
  assert.equal(read("datavibes.json"),original);
  assert.equal(fs.existsSync(file("dbt-import")),false);
});
