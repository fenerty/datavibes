const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {randomUUID} = require("node:crypto");
const {run} = require("../cli/datavibes.cjs");
const {createShortcut} = require("../cli/shortcut.cjs");
const {localJob} = require("../cli/local-job.cjs");

const windows = process.platform === "win32";
const ext = windows ? ".cmd" : ".command";
const dist = path.resolve(__dirname,"../dist");

async function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(),"dv-shortcut-"));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const dir = path.join(base,"Order lab (week 2)");
  await run(["init",dir,"--example","jobs"]);
  const env = path.join(base,"Trusted env");
  fs.mkdirSync(env);
  // Empty executable placeholder. The tests never open or run a shortcut.
  const python = path.join(env,windows ? "python.exe" : "python3");
  fs.writeFileSync(python,"",{mode:0o700});
  const out = "Start orders "+randomUUID()+ext;
  const output = path.join(dist,out);
  assert.equal(fs.existsSync(output),false);
  t.after(()=>fs.rmSync(output,{force:true}));
  return {dir,trust:true,python,out};
}

test("a shortcut contains only fixed local launch arguments and the reviewed job fingerprint",async t=>{
  const opts = await fixture(t);
  const {dir,python,out} = opts;
  const file = path.join(dir,"datavibes.job.json");
  const job = JSON.parse(fs.readFileSync(file));
  job.name = "Private label %USERPROFILE% $(echo sensitive)";
  fs.writeFileSync(file,JSON.stringify(job));
  const {fingerprint} = localJob(opts);
  const {output} = await run(["shortcut",dir,"--trust","--python",python,"--out",out]);
  assert.equal(output,path.join(dist,out));
  const script = fs.readFileSync(output,"utf8");
  const q = s => windows ? '"'+s+'"' : "'"+s.replaceAll("'","'\\''")+"'";
  const cli = path.resolve(__dirname,"../cli/datavibes.cjs");
  const command = q(process.execPath)+" "+q(cli)+" launch "+q(fs.realpathSync(dir))+
    " --trust --python "+q(python)+" --pin "+fingerprint;
  if (windows) {
    assert.equal(script,"@echo off\r\nsetlocal DisableDelayedExpansion\r\n"+command+
      "\r\nif not errorlevel 1 exit /b 0\r\npause\r\nexit /b 1\r\n");
  } else {
    assert.equal(script,"#!/bin/sh\nexec "+command+"\n");
    assert.equal(fs.statSync(output).mode & 0o777,0o700);
  }
  assert.throws(()=>createShortcut(opts),/already exists/);
  assert.equal(fs.readFileSync(output,"utf8"),script);
  fs.appendFileSync(path.join(dir,"prepare.py"),"\n# change");
  assert.throws(()=>localJob({...opts,pin:fingerprint}),/changed/);
  assert.equal(fs.existsSync(path.join(dir,"datavibes.runs.json")),false);
});

test("an omitted Python argument is resolved once, before the shortcut is written",async t=>{
  const {dir,python,out} = await fixture(t);
  const previous = process.env.PATH;
  try {
    process.env.PATH = path.dirname(python);
    const {output} = createShortcut({dir,out,trust:true});
    assert.ok(fs.readFileSync(output,"utf8").includes(python));
  } finally {
    if (previous === undefined) delete process.env.PATH;
    else process.env.PATH = previous;
  }
});

test("shortcuts reject untrusted jobs, interpreter substitution and unsafe output names",async t=>{
  const opts = await fixture(t);
  const {dir,python,out} = opts;
  await assert.rejects(run(["shortcut",dir,"--out",out]),/trust/);
  assert.throws(()=>createShortcut({...opts,trust:false}),/trust/);
  for (const name of ["","../bad"+ext,"a/b"+ext,"a\\b"+ext,"bad&whoami"+ext,"a%path%"+ext,
      "bad\n"+ext,"NUL"+ext,"orders.html",windows?"test.command":"test.cmd"])
    assert.throws(()=>createShortcut({...opts,out:name}));
  const inside = path.join(dir,path.basename(python));
  fs.copyFileSync(python,inside);
  assert.throws(()=>createShortcut({...opts,python:inside}),/outside/);
  assert.throws(()=>createShortcut({...opts,python:"python"}),/outside/);
  assert.equal(fs.existsSync(path.join(dist,out)),false);
});

test("shell metacharacters in project paths cannot alter launch arguments",async t=>{
  const opts = await fixture(t);
  const parent = path.dirname(opts.dir);
  if (windows) {
    let before = opts.dir;
    for (const name of ["a%TEMP%b","a&whoami","foo!var!","caret^","非ascii"]) {
      const dir = path.join(parent,name);
      fs.renameSync(before,dir);
      assert.throws(()=>createShortcut({...opts,dir}),/simple local Windows/);
      before = dir;
    }
  } else {
    const dir = path.join(parent,"A's $(echo text)");
    fs.renameSync(opts.dir,dir);
    const {output} = createShortcut({...opts,dir});
    assert.ok(fs.readFileSync(output,"utf8").includes("A'\\''s $(echo text)' --trust"));
  }
});
