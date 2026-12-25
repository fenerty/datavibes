const fs = require("node:fs");
const path = require("node:path");
const {prepareJob} = require("./job-stage.cjs");
const {interpreter} = require("./python-process.cjs");
const {runPython} = require("./python.cjs");
const {buildDbt} = require("./dbt-build.cjs");
const {importDbt} = require("./dbt.cjs");
const {recordJob,runs} = require("./jobs.cjs");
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

// Only show failed node identifiers from the fresh build. A dbt error
// message, compiled query or stack trace can contain source values.
function reportDbtFailure(dir,report) {
  let results;
  try { ({results}=JSON.parse(files.text(dir,"target/run_results.json",16_000_000))); }
  catch { return; }
  if (!Array.isArray(results)) return;
  for (const row of results.slice(0,1024)) {
    const id=/^(model|test)\.[A-Za-z0-9_]+\.([a-z_][a-z0-9_]{0,1023})(?:\.[a-z0-9]+)?$/i.exec(row?.unique_id);
    if (id && ["error","fail"].includes(row.status)) report({kind:id[1]==="test"?"test":"dbt",
      name:id[2].slice(0,63),status:"failed",durationMs:0,
      detail:"Failed during dbt build. Review this model or test and the current inputs. No result was published."});
  }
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
      // The dbt run includes Python preparation and local verification.
      // Keep the ordinary version 8 history vocabulary.
      const response=await recordJob({dir:root,kind:"dbt",label:name,trigger:"Workspace"},async report=>{
        let task,detail,started;
        function step(kind,name,hint) {
          signal.throwIfAborted();
          task={kind,name};
          detail=hint;
          started=Date.now();
          progress(name);
        }
        function record(status) {
          report({...task,status,durationMs:Math.max(0,Date.now()-started),
            detail:status==="failed" ? (signal.aborted?"Stopped by user.":detail) : undefined});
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
                report(outcome);
                task=null;
              }
            }
          }
          step("dbt","dbt build","Check the dbt models, tests and local Python environment. The build failed or timed out.");
          stage.restoreManifest();
          try { await buildDbt({dir,executable,profile:dbt.profile,signal}); }
          catch (error) {
            if (!signal.aborted) reportDbtFailure(dir,report);
            throw error;
          }
          signal.throwIfAborted();
          record("succeeded");
          step("sql","Validate workspace","Check dbt mappings, supported SQL, catalog rules and dashboards.");
          let publishResult;
          await importDbt({dir,target:"target",file:"dbt.json",signal},report,(project,catalog)=>{
            publishResult=records=>publish(root,project,catalog,records);
          });
          signal.throwIfAborted();
          return {summary:{},publish(records){
            signal.throwIfAborted();
            result=publishResult(records);
          }};
        } catch (e) {
          if (task) record("failed");
          throw e;
        }
      });
      return {run:response.run,historySaved:response.historySaved!==false,resultId:result?.id};
    } finally {
      stage?.dispose();
    }
  }
  return {info:{name,steps,definitions,inputs,folder:path.basename(root),runs:history()},run,
    result:()=>result, fingerprint:plan.fingerprint};
}

module.exports={localJob};
