const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {run} = require("../cli/datavibes.cjs");

test("the jobs example scaffolds reviewed sources without executing Python or fabricating dbt artifacts", async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"dv-order-lab-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const dir=path.join(root,"order-lab");
  const read=file=>fs.readFileSync(path.join(dir,file),"utf8");
  await run(["init",dir,"--example","jobs"]);
  const project=JSON.parse(read("datavibes.json"));
  assert.deepEqual(project.inputs,[]);
  assert.deepEqual(project.views,[]);
  assert.deepEqual(project.checks,[]);
  assert.deepEqual(fs.readdirSync(path.join(dir,"data")),[]);
  for (const entry of ["target","dbt-import","datavibes.runs.json"])
    assert.equal(fs.existsSync(path.join(dir,entry)),false);
  assert.match(read("prepare.py"),/write_parquet\(sys\.argv\[1\]\)/);
  assert.match(read("profiles.yml"),/:memory:/);
  assert.match(read("dbt_project.yml"),/send_anonymous_usage_stats: false/);
  const map=JSON.parse(read("dbt.json"));
  assert.equal(map.models["model.order_lab.order_totals"],"gold.order_totals");
  assert.equal(map.parquet["data/python/orders.parquet"],"bronze.orders");
  assert.ok(read("models/order_totals.sql").includes("read_parquet('data/python/orders.parquet')"));
  assert.ok(read("tests/order_totals_match.sql").includes("ref('order_totals')"));
});
