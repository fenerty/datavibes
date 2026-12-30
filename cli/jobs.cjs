const fs = require("node:fs");
const path = require("node:path");
const files = require("./files.cjs");
const manifest = require("./manifest.cjs");
const {withSession} = require("./runner.cjs");
const {executeTasks} = require("../src/job-runner.js");
const {readHistory, addRun, startRun, maxHistoryBytes} = require("../src/job-model.js");

const history = "datavibes.runs.json";
const lock = ".datavibes-job.lock";

function source(dir) {
  if (!fs.lstatSync(path.join(dir,history),{throwIfNoEntry:false})) return null;
  return files.text(dir,history,maxHistoryBytes);
}
function read(text) {
  if (text===null) return [];
  try { return readHistory(JSON.parse(text)); }
  catch { throw Error("Invalid datavibes.runs.json. Keep the file for review and use a clean job directory."); }
}
function runs({dir,id}) {
  const records=read(source(dir));
  if (id===undefined) return {runs:records};
  const run=records.find(r=>r.id===id);
  if (!run) throw Error("No recorded run has that ID.");
  return {run};
}

async function sqlJob(opts,report) {
  const {dir,out,replace}=opts;
  const project=manifest.read(dir);
  const dest=files.output(dir,out ?? path.basename(dir)+".datavibes.json",".datavibes.json",replace,project.sources);
  const {sources,views,schemas}=project;
  return withSession({sources,views,schemas,checkViews:false,redactErrors:true},async ({catalog,request,version})=>{
    await manifest.bindDashboards(project,request);
    const results=await executeTasks({project,catalog,request,report});
    const summary={...results,version,inputs:sources.length,views:views.length,dashboards:project.boards?.items.length ?? 0};
    if (!results.ok) return {summary:{...summary,error:"Job failed. Inspect the failed tasks with runs."}};
    return {summary:{...summary,output:dest}, publish(records) {
      const jobs={runs:records,checks:project.checks};
      const body=manifest.serialize({...project,jobs},catalog);
      files.publish(dest,body,replace);
    }};
  });
}

// Only explicit job commands take this lock or change the bounded run log.
// Ordinary builds, grading, validation and catalog reads remain independent.
async function job(opts) {
  const {dir,command}=opts;
  const kind=command==="run"?"sql":command;
  const taskName=/^bronze\.[a-z_][a-z0-9_]{0,62}$/.test(opts.table) ? "Prepare "+opts.table : "Run Python task";
  const label={sql:"Run workspace",dbt:"Import dbt project",python:taskName}[kind];
  return recordJob({dir,kind,label,trigger:"CLI"},async report=>{
    if (kind==="python") return {summary:await require("./python.cjs").runPython(opts,report)};
    if (kind==="dbt") return {summary:await require("./dbt.cjs").importDbt(opts,report)};
    return sqlJob(opts,report);
  });
}

async function recordJob({dir,kind,label,trigger},work) {
  manifest.source(dir);
  const guard=path.join(dir,lock);
  let fd;
  try { fd=fs.openSync(guard,"wx",0o600); }
  catch { throw Error("Cannot acquire the project job lock. Check the directory and any other running job."); }
  try {
    const original=source(dir),recent=read(original);
    const {report,finish}=startRun(kind,label,trigger);
    let summary,publish,row,records;
    try {
      ({summary,publish}=await work(report));
      row=finish(summary.ok===false?"Review the failed tasks.":undefined);
      records=addRun(recent,row);
      if (publish && source(dir)!==original) throw Error("Job history changed during execution.");
      if (publish) publish(records);
    } catch (e) {
      row=finish("The job did not complete. Review the command, inputs and destination in a private terminal.");
      records=addRun(recent,row);
      summary={ok:false,error:e.message};
    }
    try {
      if (source(dir)!==original) throw Error("History changed.");
      const dest=files.output(dir,history,".json",original!==null,[]);
      files.publish(dest,JSON.stringify({version:1,runs:records}),original!==null);
    } catch {
      // A native task or workspace can commit before a separate log write
      // fails. Report both outcomes so an agent won't blindly run it twice.
      const message=summary.ok===false ? summary.error : "Job completed and its outputs were published.";
      return {...summary,ok:false,historySaved:false,run:row,
        error:message+" Could not save run history. Inspect the directory before retrying."};
    }
    return {...summary,run:row};
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(guard);
  }
}

module.exports={job,runs,recordJob};
