const fs = require("node:fs");
const path = require("node:path");
const {prepareJob} = require("./job-stage.cjs");
const {interpreter} = require("./python-process.cjs");
const {runPython} = require("./python.cjs");
const {buildDbt} = require("./dbt-build.cjs");
const {importDbt} = require("./dbt.cjs");
const {recordJob,runs} = require("./jobs.cjs");
const {withSession} = require("./runner.cjs");
const {executeTasks} = require("../src/job-runner.js");
const manifest = require("./manifest.cjs");
const files = require("./files.cjs");

// Results are never addressed by a path from the page or an imported run.
// The project file is the commit marker. Only publish it after all copies.
function publish(root,project,catalog,records) {
  const json=manifest.serialize({...project,jobs:{checks:project.checks,runs:records}},catalog);
  const folder=path.join(root,"runs");
  if (!fs.lstatSync(folder,{throwIfNoEntry:false})) fs.mkdirSync(folder,{mode:0o700});
  if (!fs.lstatSync(folder).isDirectory() || fs.realpathSync(folder)!==folder)
    throw Error("Use a regular runs directory.");
  const id=records[0].id, dest=path.join(folder,id);
  fs.mkdirSync(dest,{mode:0o700});
  const names=[];
  try {
    let remaining=256_000_000;
    for (const {name,format,path:src} of project.sources) {
      const file=name+"."+format;
      files.parts(file);
      const target=path.join(dest,file);
      const stat=fs.lstatSync(src);
      remaining-=stat.size;
      if (!stat.isFile() || stat.nlink!==1 || remaining<0) throw Error("Invalid result size or file.");
      fs.copyFileSync(src,target,fs.constants.COPYFILE_EXCL);
      fs.chmodSync(target,0o600);
      names.push(file);
    }
    files.publish(path.join(dest,"workspace.datavibes.json"),json,false);
    return {id,json,files:()=>names.map(file=>files.input(root,"runs/"+id+"/"+file,256_000_000))};
  } catch (err) {
    fs.rmSync(dest,{recursive:true,force:true,maxRetries:3});
    throw err;
  }
}

// Read only after the trusted process exits in a fresh target. Never copy
// messages, compiled SQL, failure values or exception output from the artifact.
function buildTasks(dir) {
  const run=JSON.parse(files.text(dir,"target/run_results.json",16_000_000));
  if (run?.args?.which!=="build" || !Array.isArray(run.results) || run.results.length>1024)
    throw Error("Expected fresh dbt build results.");
  const tasks=[],seen=new Set();
  for (const row of run.results) {
    const key=row?.unique_id;
    const id=typeof key==="string" && /^(model|test)\.[A-Za-z0-9_]+\.([a-z_][a-z0-9_]{0,1023})(?:\.[a-z0-9]+)?$/i.exec(key);
    if (!id || seen.has(key)) continue;
    seen.add(key);
    const test=id[1]==="test";
    if (!test && !["error","fail"].includes(row.status)) continue;
    const passed=test && row.status==="pass" && row.failures===0;
    const status=passed?"succeeded":["warn","skipped"].includes(row.status)?"skipped":"failed";
    const ms=typeof row.execution_time==="number" ? Math.round(row.execution_time*1000) : 0;
    const detail=status==="failed"?"Failed during dbt build. Review the model or test and the current inputs.":
      status==="skipped"?(row.status==="warn"?"dbt reported a warning. A passing test is required.":"dbt skipped this test."):undefined;
    tasks.push({kind:test?"nativeTest":"dbt",name:id[2].slice(0,63),status,
      durationMs:Number.isSafeInteger(ms) && ms>0 ? ms : 0,detail});
  }
  return tasks;
}

async function validateSql(dir,signal,report,validated) {
  const project=manifest.read(dir);
  await withSession({...project,signal,checkViews:false,redactErrors:true},async ({catalog,request})=>{
    await manifest.bindDashboards(project,request);
    const {ok}=await executeTasks({project,catalog,request,report,stopped:()=>signal.aborted});
    if (!ok) throw Error("Workspace validation failed.");
    validated(project,catalog);
  });
}

function localJob({dir,python,trust,pin}) {
  if (trust!==true) throw Error("Review this job and launch with --trust.");
  const plan=prepareJob(dir);
  if (pin!==undefined && (!pin || pin!==plan.fingerprint))
    throw Error("The job has changed. Review the definitions before creating a new shortcut.");
  const root=fs.realpathSync(dir);
  const executable=interpreter(root,python);
  const {name,python:steps,dbt,definitions,inputs}=plan;
  let result;
  const history=()=>runs({dir:root}).runs;

  async function run(signal,progress) {
    let stage;
    try {
      const response=await recordJob({dir:root,kind:dbt?"dbt":"python",label:name,trigger:"Workspace"},async log=>{
        let task,detail,started,failed=false;
        function report(item) {
          if (item.status==="failed") failed=true;
          log(item);
        }
        const native=item=>report({...item,revision:plan.fingerprint});
        function step(kind,name,hint) {
          signal.throwIfAborted();
          task={kind,name,...(kind==="sql"?{}:{revision:plan.fingerprint})};
          detail=hint;
          started=Date.now();
          progress(name);
        }
        function record(status) {
          report({...task,status,durationMs:Math.max(0,Date.now()-started),
            detail:status==="failed" ? (signal.aborted?"Stopped by user.":detail) : undefined});
          task=null;
        }
        try {
          step("sql","Prepare inputs","Check source files and available space. Review changed definitions and reopen Jobs.");
          stage=plan.stage();
          const {dir}=stage;
          for (const {file,table,format,inputs} of steps) {
            step("python","Prepare "+table,"Check the trusted script, interpreter and inputs.");
            let outcome;
            try {
              await runPython({dir,python:executable,trust:true,file,table,format,
                input:inputs.join(",") || undefined,signal}, item=>{outcome=item;});
            } finally {
              if (outcome) {
                if (signal.aborted) Object.assign(outcome,{status:"failed",detail:"Stopped by user."});
                else if (outcome.status==="succeeded") outcome.detail="Prepared "+format.toUpperCase()+" in the temporary job directory.";
                native(outcome);
                task=null;
              }
            }
          }
          step("sql","Restore workspace","Check the approved inputs, generated files and SQL definitions.");
          stage.restoreManifest();
          let tasks=[];
          if (dbt) {
            step("dbt","dbt build","Check the dbt models, tests and local Python environment. The build failed or timed out.");
            try {
              await buildDbt({dir,executable,profile:dbt.profile,signal,onResults:()=>{tasks=buildTasks(dir);}});
              signal.throwIfAborted();
              record("succeeded");
            } catch (error) {
              record("failed");
              throw error;
            } finally {
              if (!signal.aborted) for (const item of tasks) native(item);
            }
          }
          step("sql","Validate workspace",dbt?"Check dbt mappings, test results and workspace SQL.":
            "Check the workspace SQL, catalog expectations and dashboards.");
          let publishResult;
          function validated(project,catalog) {
            publishResult=records=>publish(root,project,catalog,records);
          }
          if (dbt) {
            if (tasks.some(item=>item.status!=="succeeded")) throw Error("Resolve failed or incomplete dbt results.");
            await importDbt({dir,target:"target",file:"dbt.json",signal},report,validated);
          } else await validateSql(dir,signal,report,validated);
          signal.throwIfAborted();
          return {summary:{},publish(records){
            signal.throwIfAborted();
            result=publishResult(records);
          }};
        } catch (e) {
          if (task && !failed) record("failed");
          throw e;
        }
      });
      return {run:response.run,historySaved:response.historySaved!==false,resultId:result?.id};
    } finally {
      stage?.dispose();
    }
  }
  return {info:{name,steps,dbt:!!dbt,fingerprint:plan.fingerprint,definitions,inputs,folder:path.basename(root),runs:history()},run,
    result:()=>result, fingerprint:plan.fingerprint};
}

module.exports={localJob};
