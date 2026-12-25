const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const childProcess = require("node:child_process");
const {EventEmitter} = require("node:events");
const {buildDbt} = require("../cli/dbt-build.cjs");
const {execute, interpreter} = require("../cli/python-process.cjs");
const {init} = require("../cli/init.cjs");

async function stage(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dv-dbt-stage-"));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const dir = path.join(root, "Order lab");
  await init(dir, "jobs");
  return {dir, profile:"order_lab", executable:process.execPath};
}

test("dbt requires a trusted interpreter, a valid profile and a fresh stage", async t => {
  const opts = await stage(t);
  const spawn = t.mock.method(childProcess, "spawn", () => { throw Error("unexpected"); });
  for (const profile of [undefined, [], "x\nnew: key", "--target", "a".repeat(64)]) {
    await assert.rejects(buildDbt({...opts, profile}), /profile/);
  }
  for (const executable of [undefined, "python", path.join(opts.dir, "python.exe")]) {
    await assert.rejects(buildDbt({...opts, executable}), /trusted/);
  }
  await assert.rejects(buildDbt({...opts, signal:AbortSignal.abort()}), /cancelled/);
  fs.mkdirSync(path.join(opts.dir, "target"));
  await assert.rejects(buildDbt(opts), /build failed/);
  assert.equal(spawn.mock.callCount(), 0);
});

test("dbt uses only fixed build arguments and cleans up its private home after cancellation", async t => {
  const opts = await stage(t);
  const controller = new AbortController();
  const child = new EventEmitter();
  const spawn = t.mock.method(childProcess, "spawn", () => child);
  const result = buildDbt({...opts, signal:controller.signal});
  const [exe,args,options] = spawn.mock.calls[0].arguments;
  assert.equal(exe, opts.executable);
  assert.deepEqual(args.slice(0,5), ["-I","-B","-m","dbt.cli.main","build"]);
  assert.equal(options.cwd, opts.dir);
  assert.equal(options.shell, false);
  assert.equal(options.stdio, "ignore");
  assert.equal(options.signal, controller.signal);
  assert.ok(options.timeout > 0 && options.timeout <= 120000);
  assert.equal(options.killSignal, "SIGKILL");
  const {env} = options;
  assert.equal(env.PATH, undefined);
  assert.equal(env.PYTHON_DOTENV_DISABLED, "1");
  assert.equal(env.DO_NOT_TRACK, "1");
  assert.equal(env.DBT_UPLOAD_TO_ARTIFACTS_INGEST_API, "false");
  assert.notEqual(env.HOME, opts.dir);
  assert.equal(args[args.indexOf("--profiles-dir")+1], env.HOME);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(env.HOME,"profiles.yml"))),
    {order_lab:{target:"local",outputs:{local:{type:"duckdb",path:":memory:",threads:1}}}});
  controller.abort();
  child.emit("error", Error("PRIVATE_MARKER"));
  await Promise.resolve();
  assert.ok(fs.existsSync(env.HOME));
  child.emit("close", null);
  await assert.rejects(result, /^Error: dbt build cancelled\.$/);
  assert.equal(fs.existsSync(env.HOME), false);
});

test("an empty successful exit cannot substitute for fresh dbt artifacts", async t => {
  const opts = await stage(t);
  const child = new EventEmitter();
  t.mock.method(childProcess, "spawn", () => child);
  const result = buildDbt(opts);
  child.emit("close", 0);
  await assert.rejects(result, /build failed/);
});

const python = process.env.DV_TEST_PYTHON;
test("real dbt builds and checks the order lab without using its profile or dotenv",
  {skip:!python && "Set DV_TEST_PYTHON to a trusted dbt-duckdb environment.", timeout:180000}, async t => {
    for (const broken of [false,true]) {
      const opts = await stage(t);
      const {dir} = opts;
      opts.executable = interpreter(dir, python);
      const file = name => path.join(dir, name);
      fs.writeFileSync(file("profiles.yml"), "invalid: [");
      fs.writeFileSync(file(".env"), "DV_TEST_HIDDEN=PRIVATE_MARKER\n");
      fs.mkdirSync(file("data/python"));
      await execute({...opts, script:file("prepare.py"), output:file("data/python/orders.parquet"), inputs:[]});
      const model = file("models/order_totals.sql");
      let sql = fs.readFileSync(model,"utf8");
      if (broken) sql = sql.replace("quantity * unit_price", "unit_price");
      fs.writeFileSync(model, sql + "\n-- {{ env_var('DV_TEST_HIDDEN','clean') }}");
      if (broken) await assert.rejects(buildDbt(opts), /build failed/);
      else await buildDbt(opts);
      const results = JSON.parse(fs.readFileSync(file("target/run_results.json")));
      const {nodes} = JSON.parse(fs.readFileSync(file("target/manifest.json")));
      assert.match(nodes["model.order_lab.order_totals"].compiled_code, /-- clean/);
      assert.deepEqual(results.results.map(r=>r.status), ["success",broken?"fail":"pass"]);
      assert.equal(results.args.send_anonymous_usage_stats, false);
      assert.equal(results.args.upload_to_artifacts_ingest_api, false);
      assert.equal(fs.existsSync(results.args.profiles_dir), false);
      assert.equal(fs.existsSync(file("logs")), false);
      assert.equal(fs.readFileSync(file("profiles.yml"),"utf8"), "invalid: [");
    }
});
