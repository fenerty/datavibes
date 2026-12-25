const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {run} = require("../cli/datavibes.cjs");
const {readExercise} = require("../cli/exercise.cjs");
const {readSubmission,score} = require("../cli/grade.cjs");
const {parseRecipe,maxProjectBytes,maxProjectVersion} = require("../src/project.js");

function call(...args) {
  const result = spawnSync(process.execPath,[path.resolve(__dirname,"../cli/datavibes.cjs"),...args,"--json"],
    {encoding:"utf8",timeout:180000});
  if (result.error) throw result.error;
  assert.equal(result.stderr,"");
  const answer = JSON.parse(result.stdout);
  assert.equal(result.status,answer.ok ? 0 : 1);
  return answer;
}

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"dv-training-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}

const write = (dir,file,value)=>fs.writeFileSync(path.join(dir,file),
  typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value));
const read = (dir,file)=>fs.readFileSync(path.join(dir,file),"utf8");
const table = "gold.activity";
const sample = "ride,minutes\na,7\nb,8\n";

test("exercise accepts only registered assignments and keeps their keys separate", async t=>{
  const root = workspace(t);
  const bad = path.join(root,"bad");
  for (const name of ["../daylight","toString","unknown","__proto__"]) {
    await assert.rejects(run(["exercise",bad,"--example",name]),/high-street, parcel-run, daylight/);
    assert.equal(fs.existsSync(bad),false);
  }
  for (const [example,final] of [
    ["high-street","gold.monthly_close"],
    ["parcel-run","gold.depot_board"],
    ["daylight","gold.outages"]
  ]) {
    const dir = path.join(root,example);
    const args = ["exercise",dir,"--example",example];
    await run(args);
    const {outputs,rounds} = readExercise(dir);
    assert.equal(outputs.length,4);
    assert.ok(outputs.some(o=>o.table===final));
    assert.equal(rounds.length,3);
    const paths = rounds.flat().map(s=>s.path);
    assert.equal(new Set(paths).size,paths.length);
    for (const [i,sources] of rounds.entries()) {
      for (const s of sources)
        assert.equal(path.dirname(s.path),path.join(dir,i===0 ? "data" : "private"));
    }
    const saved = paths.map(p=>fs.readFileSync(p));
    await assert.rejects(run(args),/new directory/);
    assert.deepEqual(paths.map(p=>fs.readFileSync(p)),saved);
  }
});

function instructor(root) {
  const dir = path.join(root,"PRIVATE_instructor");
  fs.mkdirSync(dir);
  write(dir,"datavibes.json",{version:1,name:"Cycling time",
    inputs:[{name:"trips",file:"PRIVATE_original.csv"}],
    views:[{name:"silver.private_clean",file:"PRIVATE_clean.sql"},{name:table,file:"PRIVATE_answer.sql"}],
    checks:[{name:"PRIVATE_check",file:"PRIVATE_check.sql"}]});
  write(dir,"PRIVATE_original.csv",sample);
  write(dir,"PRIVATE_clean.sql","SELECT minutes::BIGINT AS mins FROM bronze.trips");
  write(dir,"PRIVATE_answer.sql","SELECT sum(mins)::BIGINT AS total_minutes FROM silver.private_clean");
  write(dir,"PRIVATE_check.sql","SELECT total_minutes = 15 FROM gold.activity");
  write(dir,"solution.datavibes.json",{notes:"PRIVATE_unused"});
  const created = call("exercise",dir,"--init");
  assert.equal(created.ok,true,created.error);
  const spec = JSON.parse(read(dir,"exercise.json"));
  assert.deepEqual(spec.outputs,[{table,points:100}]);
  assert.deepEqual(spec.datasets[0].inputs,{trips:"private/trips.csv"});
  spec.datasets[0].name = "PRIVATE_weekend";
  write(dir,"exercise.json",spec);
  write(dir,"BRIEF.md","Return one row with the total minutes across every ride.");
  fs.mkdirSync(path.join(dir,"private"));
  write(dir,"private/trips.csv","ride,minutes\nPRIVATE_row,99112\n");
  return {dir,spec};
}

test("pack distributes only the public assignment and grade distinguishes memorization from a solution",
  {timeout:420000}, async t=>{
    const root = workspace(t);
    const {dir} = instructor(root);
    const out = path.join(root,"learner");
    const packed = call("pack",dir,"--out",out);
    assert.equal(packed.ok,true,packed.error);
    await assert.rejects(run(["pack",dir,"--out",out]),/new learner directory/);
    const files = ["BRIEF.md","START-HERE.html","START-HERE.md","Starter.datavibes.json",
      "assignment.json","datavibes.html","datavibes.json","data"];
    assert.deepEqual(fs.readdirSync(out).sort(),files.sort());
    assert.deepEqual(fs.readdirSync(path.join(out,"data")),["trips.csv"]);
    assert.equal(read(out,"data/trips.csv"),sample);
    assert.equal(read(out,"BRIEF.md"),read(dir,"BRIEF.md"));
    assert.ok(fs.readFileSync(path.join(out,"datavibes.html")).equals(
      fs.readFileSync(path.resolve(__dirname,"../dist/datavibes.html"))));
    for (const file of files.filter(f=>f!=="data" && f!=="datavibes.html"))
      assert.doesNotMatch(read(out,file),/PRIVATE_|99112|sum\(mins\)|exercise\.json/i);
    const inputs = [{name:"trips",file:"data/trips.csv"}];
    assert.deepEqual(JSON.parse(read(out,"datavibes.json")),{version:1,name:"Cycling time",inputs,views:[]});
    const starter = parseRecipe(read(out,"Starter.datavibes.json"));
    assert.deepEqual(starter.views,[]);
    assert.deepEqual(starter.inputs.map(s=>s.name),["trips"]);
    const assignment = JSON.parse(read(out,"assignment.json"));
    assert.deepEqual(assignment.outputs,[{table,points:100,columns:[["total_minutes","BIGINT"]]}]);

    const constant = "SELECT 15 AS total_minutes";
    write(root,"submission.json",{version:1,views:[{name:table,sql:constant}]});
    const partial = call("grade",dir,"--submission",path.join(root,"submission.json"));
    assert.equal(partial.ok,false);
    assert.equal(partial.score,50,partial.error);
    assert.deepEqual(partial.tables,[{table,points:100,earned:50,sample:"passed",privatePassed:0,passed:false}]);

    // The learner edits their copy of the sample and checks. Neither can
    // change the instructor's bindings or the independent scoring contract.
    write(out,"data/trips.csv","ride,minutes\nx,999\n");
    write(out,"answer.sql","SELECT sum(CAST(minutes AS INTEGER)) AS total_minutes FROM bronze.trips");
    write(out,"datavibes.json",{version:1,inputs,views:[{name:table,file:"answer.sql"}],
      checks:[{name:"Ignored",file:"missing.sql"}]});
    const solved = call("grade",dir,"--submission",out);
    assert.equal(solved.ok,true,solved.error);
    assert.equal(solved.score,100);
    assert.equal(solved.tables[0].privatePassed,1);
    assert.doesNotMatch(JSON.stringify([partial,solved]),/PRIVATE_|99112|SELECT|minutes|\.sql/i);
  });

test("exercise validates the instructor contract before creating a learner copy", async t=>{
  const root = workspace(t);
  const {dir,spec} = instructor(root);
  await assert.rejects(run(["exercise",dir,"--init"]),/already exist/);
  await assert.rejects(run(["exercise",dir,"--init","--example","high-street"]),/--init/);
  await assert.rejects(run(["grade",dir]),/--submission/);
  await assert.rejects(run(["pack",dir]),/--out/);
  const dataset = inputs=>({datasets:[{name:"Comparison",inputs}]});
  for (const change of [
    {unexpected:true}, {outputs:[]}, {outputs:[{table,points:99}]},
    {outputs:[{table,points:50},{table,points:50}]}, {outputs:[{table:"bronze.trips",points:100}]},
    {datasets:[]}, {datasets:[...spec.datasets,...spec.datasets]}, dataset({}), dataset({trips:"../outside.csv"}),
    dataset({trips:"private/trips.parquet"}), dataset({trips:"PRIVATE_original.csv"})
  ]) {
    write(dir,"exercise.json",{...spec,...change});
    assert.throws(()=>readExercise(dir));
  }
  write(dir,"exercise.json",spec);
  write(dir,"private/trips.csv","ride,minutes,unexpected\nx,8,y\n");
  const out = path.join(root,"invalid");
  await assert.rejects(run(["pack",dir,"--out",out]),/same input and reference output schemas/);
  assert.equal(fs.existsSync(out),false);
  write(dir,"private/trips.csv","ride,minutes\nx,8\n");
  write(dir,"PRIVATE_answer.sql","SELECT sum(42::INTEGER) FROM silver.private_clean");
  await assert.rejects(run(["pack",dir,"--out",out]),/public column names with AS/);
  assert.equal(fs.existsSync(out),false);
});

test("only ordered view SQL can enter grading from a browser save, single file, or project directory", t=>{
  const root = workspace(t);
  const file = path.join(root,"solution.json");
  const views = [{layer:"silver",name:"clean",sql:"SELECT 5 AS n"},
    {layer:"gold",name:"activity",sql:"SELECT n FROM silver.clean"}];
  write(root,"solution.json",{version:7,views,workspace:{drafts:[{sql:"SELECT 0"}]},inputs:[{file:"../ignore.csv"}]});
  assert.deepEqual(readSubmission(file),views);
  const notebook = {name:"Rough work",active:0,cells:[{type:"sql",source:"SELECT unfinished +"}]};
  write(root,"solution.json",{version:9,views,workspace:{notebook}});
  assert.deepEqual(readSubmission(file),views);
  const drafts = [{title:"Not a view",folder:0,original:"SELECT 1",sql:"SELECT unfinished +"}];
  const organizer = {current:0,folders:[],notebooks:[{...notebook,name:"Second draft"}]};
  write(root,"solution.json",{version:10,views,workspace:{notebook,organizer,drafts}});
  assert.deepEqual(readSubmission(file),views);
  const entry = {name:table,sql:"SELECT 1"};
  for (const invalid of [
    "{", Buffer.from([0xff]), " ".repeat(maxProjectBytes+1), {version:maxProjectVersion+1,views}, {version:1},
    {version:1,views:Array(1025).fill(entry)}, {version:1,views:[entry,views[1]]},
    ...[{file:"helper.sql"},{name:"bronze.x"},{name:"gold.bad/name"},{sql:" "},{sql:"a".repeat(16001)},
      {sql:"SELECT\0 1"}].map(change=>({version:1,views:[{...entry,...change}]}))
  ]) {
    write(root,"solution.json",invalid);
    assert.throws(()=>readSubmission(file));
  }
  const dir = path.join(root,"submission");
  fs.mkdirSync(dir);
  write(root,"outside.sql","SELECT 8");
  fs.linkSync(path.join(root,"outside.sql"),path.join(dir,"linked.sql"));
  for (const file of ["../outside.sql","linked.sql","solution.json","https://example.org/a.sql"]) {
    write(dir,"datavibes.json",{version:1,views:[{name:table,file}]});
    assert.throws(()=>readSubmission(dir),/submission view 1/);
  }
});

test("scoring weights each table across all rounds and rejects incomplete verdicts", ()=>{
  const spec = {title:"Totals",outputs:[{table,points:70},{table:"silver.rides",points:30}]};
  const round = (a,b)=>[{table,status:a},{table:"silver.rides",status:b}];
  const sample = round("passed","passed");
  const result = score(spec,[sample,round("passed","wrong_rows"),round("wrong_schema","missing_output")]);
  assert.equal(result.ok,false);
  assert.equal(result.score,56.67);
  assert.deepEqual(result.tables.map(t=>t.privatePassed),[1,0]);
  for (const rounds of [[],[sample],[sample,[]],[sample,round("passed","unknown")],[sample,[...sample].reverse()]])
    assert.throws(()=>score(spec,rounds),/Incomplete grading result/);
});
