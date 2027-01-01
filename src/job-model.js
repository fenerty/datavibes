import {isRelationName} from "./schemas.js";
import {maxWorkflowTasks,readWorkflows,workflowKinds} from "./workflow-model.js";
import {canceledDetail,canceledRunDetail,notSelectedDetail,notStartedDetail} from "./workflow-outcome.js";
import {maxNotebookCells} from "./workspace.js";
// Shared, declarative records. History never supplies commands or SQL.
const maxRuns=25, maxTasks=200, maxDependencies=32;
export const maxHistoryBytes=500000;
const size=value=>new TextEncoder().encode(JSON.stringify(value)).length;
const taskKinds=[...workflowKinds,"dbt","python","nativeTest","test"];

function requireValue(value) {
  if (!value) throw Error("Invalid local job history or SQL checks.");
}
function shape(value,keys) {
  requireValue(value && typeof value==="object" && !Array.isArray(value) &&
    Object.keys(value).every(key=>keys.includes(key)));
}
function text(value,max) {
  requireValue(typeof value==="string" && value.trim() && value.length<=max && !/[\x00-\x1f]/.test(value));
  return value;
}
function count(value) {
  requireValue(Number.isSafeInteger(value) && value>=0);
  return value;
}
function timestamp(value) {
  requireValue(count(value)>0 && value<=8640000000000000);
  return value;
}
function table(key) {
  requireValue(isRelationName(key));
  return key;
}
function identifier(value){
  requireValue(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(text(value,36)));
  return value;
}
// Ordinals identify failed statements or cells without storing diagnostic text.
// A stop during the retry delay leaves the last actual execution failed.
function attemptLog(task) {
  const {attemptLog:entries,attempts,kind,status}=task;
  requireValue(task.taskId && ["sql","query","notebook"].includes(kind) &&
    Array.isArray(entries) && attempts>0 && entries.length===attempts && status!=="skipped");
  let ended=0;
  return Array.from(entries,(entry,index)=>{
    shape(entry,["startedAt","durationMs","status","position"]);
    const final=index===attempts-1;
    requireValue(entry.status===(final?status:"failed") ||
      (final && status==="failed" && entry.status==="canceled" && task.detail===canceledDetail));
    const item={startedAt:timestamp(entry.startedAt),durationMs:count(entry.durationMs),status:entry.status};
    requireValue(item.startedAt>=ended);
    ended=timestamp(item.startedAt+item.durationMs);
    requireValue(ended-entries[0].startedAt<=task.durationMs);
    if(entry.position!==undefined){
      // The worker's SQL preflight accepts up to ten statements.
      const limit=kind==="notebook"?maxNotebookCells:kind==="query"?10:0;
      requireValue(entry.status==="failed" && count(entry.position)>0 && entry.position<=limit);
      item.position=entry.position;
    }
    return item;
  });
}
function taskRecord(t) {
  shape(t,["name","kind","status","startedAt","durationMs","output","dependsOn","detail","moreDependencies","taskId","after","revision","target","reads","moreReads","attempts","attemptLog","decision","branch"]);
  requireValue(taskKinds.includes(t.kind) && ["succeeded","failed","skipped"].includes(t.status));
  const item={name:text(t.name,160),kind:t.kind,status:t.status,durationMs:count(t.durationMs)};
  if (t.detail!==undefined) item.detail=text(t.detail,256);
  if (t.output!==undefined) item.output=table(t.output);
  if (t.dependsOn!==undefined) {
    requireValue(Array.isArray(t.dependsOn) && t.dependsOn.length<=maxDependencies);
    item.dependsOn=t.dependsOn.map(table);
  }
  if (t.moreDependencies!==undefined) item.moreDependencies=count(t.moreDependencies);
  if(t.taskId!==undefined) item.taskId=identifier(t.taskId);
  if(t.revision!==undefined){
    requireValue(/^[a-f0-9]{64}$/.test(text(t.revision,64)));
    item.revision=t.revision;
  }
  if(t.target!==undefined) item.target=text(t.target,160);
  if(t.attempts!==undefined){
    requireValue(count(t.attempts)<=3);
    item.attempts=t.attempts;
  }
  if(t.attemptLog!==undefined) item.attemptLog=attemptLog(t);
  if(t.startedAt!==undefined){
    // A retry log already records the first start. Workspace validation
    // has no task ID or attempt counter, unlike a saved job.
    requireValue(t.status!=="skipped" && !item.attemptLog && (item.taskId?
      workflowKinds.includes(t.kind) && item.attempts===1:
      ["sql","quality","check","dashboard"].includes(t.kind) && item.attempts===undefined));
    item.startedAt=timestamp(t.startedAt);
    timestamp(item.startedAt+item.durationMs);
  }
  for(const [key,validate] of [["after",identifier],["reads",table]]){
    if(t[key]===undefined) continue;
    requireValue(Array.isArray(t[key]) && t[key].length<=maxDependencies);
    item[key]=t[key].map(validate);
  }
  if(t.moreReads!==undefined) item.moreReads=count(t.moreReads);
  if(t.kind==="condition"){
    requireValue(item.taskId && item.after?.length===1 && item.after[0]===item.target && item.taskId!==item.target &&
      !item.revision && !item.output && !item.reads?.length && !item.dependsOn?.length && !item.moreReads && !item.moreDependencies &&
      item.attempts===(t.status==="skipped"?0:1) && t.branch===undefined);
    if(t.status==="succeeded"){
      requireValue(typeof t.decision==="boolean");
      item.decision=t.decision;
    }else requireValue(t.decision===undefined);
  }else{
    requireValue(t.decision===undefined);
    if(t.branch!==undefined){
      shape(t.branch,["taskId","outcome"]);
      const {taskId,outcome}=t.branch;
      requireValue(workflowKinds.includes(t.kind) && item.taskId && item.taskId!==taskId &&
        item.after?.includes(taskId) && typeof outcome==="boolean");
      item.branch={taskId,outcome};
    }
  }
  return item;
}

export function extendedJobs(jobs){
  return !!jobs && (!!jobs.workflows?.length || jobs.runs.some(r=>r.workflowId || r.repairOf ||
    r.tasks.some(t=>t.reads || t.revision || t.taskId || t.target || t.after || t.attempts!==undefined || t.moreReads!==undefined ||
      ["query","notebook","nativeTest"].includes(t.kind))));
}
// Validate the snapshot against its own records, never today's editable job.
function selectedTasks(row,tasks,byId){
  requireValue(row.repairOf===undefined && row.omitted===undefined &&
    Array.isArray(row.selected) && row.selected.length>0 && row.selected.length<=maxWorkflowTasks);
  const selected=Array.from(row.selected,identifier);
  const ids=new Set(selected);
  requireValue(ids.size===selected.length && selected.every(id=>byId.has(id)));
  let count=0;
  for(const task of tasks){
    if(!task.taskId){
      // A stop without an earlier failure adds a final run-level marker.
      shape(task,["name","kind","status","detail","durationMs"]);
      requireValue(task===tasks.at(-1) && task.name===row.name && task.kind==="sql" &&
        task.status==="failed" && task.detail===canceledRunDetail && task.durationMs===0);
      continue;
    }
    count++;
    requireValue(workflowKinds.includes(task.kind) && task.detail!==canceledRunDetail);
    if(task.after) requireValue(task.after.every(id=>id!==task.taskId && byId.has(id)));
    const included=ids.has(task.taskId);
    requireValue(included===(task.detail!==notSelectedDetail));
    if(!included || task.detail===notStartedDetail){
      requireValue(task.status==="skipped" && task.attempts===0 && task.durationMs===0 &&
        !task.output && !task.reads?.length && !task.dependsOn?.length && !task.moreReads && !task.moreDependencies);
      if(included) requireValue(row.status==="failed");
    }
    if(included && task.kind==="condition") requireValue(ids.has(task.target));
    if(included && task.branch) requireValue(ids.has(task.branch.taskId));
  }
  requireValue(count<=maxWorkflowTasks);
  return selected;
}
function runRecord(row) {
  shape(row,["id","name","kind","trigger","startedAt","durationMs","status","tasks","omitted","workflowId","repairOf","selected"]);
  requireValue(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(text(row.id,36)));
  requireValue(["sql","dbt","python"].includes(row.kind) && ["CLI","Workspace"].includes(row.trigger));
  requireValue(["succeeded","failed"].includes(row.status));
  requireValue(Array.isArray(row.tasks) && row.tasks.length>0 && row.tasks.length<=maxTasks);
  const tasks=row.tasks.map(taskRecord);
  requireValue((row.status==="failed")===tasks.some(t=>t.status==="failed"));
  const workflowId=row.workflowId===undefined?undefined:identifier(row.workflowId);
  let selected;
  if(row.selected!==undefined) requireValue(workflowId);
  if(workflowId){
    const ids=tasks.map(t=>t.taskId).filter(Boolean);
    requireValue(row.kind==="sql" && row.trigger==="Workspace" && ids.length===new Set(ids).size);
    // Compare edges only to this run. The saved job can change or disappear,
    // and a retained first failure can reference omitted upstream records.
    const byId=new Map(tasks.map(task=>[task.taskId,task]));
    if(row.selected!==undefined) selected=selectedTasks(row,tasks,byId);
    for(const task of tasks){
      if(task.kind==="condition"){
        const source=byId.get(task.target);
        requireValue(source?source.kind==="query" && (task.status!=="succeeded" || source.status==="succeeded"):row.omitted);
      }
      if(task.branch){
        const gate=byId.get(task.branch.taskId);
        requireValue(gate?gate.kind==="condition" && (task.status==="skipped" || gate.decision===task.branch.outcome):row.omitted);
      }
      for(const id of task.after || [])
        if(byId.get(id)?.kind==="condition") requireValue(task.branch?.taskId===id);
    }
  }
  if(row.repairOf!==undefined) requireValue(workflowId && identifier(row.repairOf)!==row.id);
  return {...(workflowId?{workflowId}:{}),...(row.repairOf?{repairOf:row.repairOf}:{}),id:row.id,name:text(row.name,100),kind:row.kind,trigger:row.trigger,
    startedAt:timestamp(row.startedAt),durationMs:count(row.durationMs),status:row.status,tasks,
    ...(selected?{selected}:{}),
    ...(row.omitted!==undefined?{omitted:count(row.omitted)}:{})};
}

export function readHistory(doc) {
  shape(doc,["version","runs"]);
  requireValue(doc.version===1 && Array.isArray(doc.runs) && doc.runs.length<=maxRuns);
  const runs=doc.runs.map(runRecord);
  // The runner attaches workflowId after finishing its task recorder.
  requireValue(runs.every(r=>r.tasks.every(t=>t.startedAt===undefined ||
    (r.trigger==="Workspace" && r.kind==="sql" && !!r.workflowId===!!t.taskId))));
  requireValue(runs.every(r=>r.workflowId || !r.tasks.some(t=>t.attemptLog || t.kind==="condition" || t.branch)));
  requireValue(runs.every(r=>r.selected || !r.tasks.some(t=>t.taskId && (t.detail===notSelectedDetail || t.detail===notStartedDetail))));
  requireValue(new Set(runs.map(r=>r.id)).size===runs.length && size(doc)<=maxHistoryBytes);
  return runs;
}

export function readJobs(config) {
  shape(config,["checks","runs","workflows"]);
  const runs=readHistory({version:1,runs:config.runs});
  requireValue(Array.isArray(config.checks) && config.checks.length<=64);
  const checks=config.checks.map(check=>{
    shape(check,["name","sql"]);
    const {sql}=check;
    requireValue(typeof sql==="string" && sql.trim() && sql.length<=16000 && !sql.includes("\0"));
    return {name:text(check.name,80),sql};
  });
  requireValue(new Set(checks.map(c=>c.name)).size===checks.length);
  const workflows=config.workflows===undefined?[]:readWorkflows(config.workflows);
  return {runs,checks,...(workflows.length?{workflows}:{})};
}

export function mergeRuns(existing,added) {
  // Never replace a local record silently on duplicate IDs.
  const records=new Map();
  for (const row of [...existing,...added]) if (!records.has(row.id)) records.set(row.id,row);
  return limitRuns([...records.values()].sort((a,b)=>b.startedAt-a.startedAt));
}

export function addRun(existing,record) {
  // An imported clock can be ahead of this machine. A job just executed
  // here must still be visible, even when timestamps tie or go backwards.
  return limitRuns([record,...existing.filter(run=>run.id!==record.id)]);
}

function limitRuns(records) {
  const runs=records.slice(0,maxRuns);
  while (runs.length && size({version:1,runs})>maxHistoryBytes) runs.pop();
  return runs;
}

export function startRun(kind,name,trigger,selected) {
  const startedAt=Date.now(),id=crypto.randomUUID();
  let failed=false, total=0, bytes=0;
  const tasks=[];
  function report(raw) {
    const item={...raw};
    if (raw.dependsOn?.length>maxDependencies) {
      item.moreDependencies=raw.dependsOn.length-maxDependencies;
      item.dependsOn=raw.dependsOn.slice(0,maxDependencies);
    }
    if (raw.reads?.length>maxDependencies) {
      item.moreReads=raw.reads.length-maxDependencies;
      item.reads=raw.reads.slice(0,maxDependencies);
    }
    const t=taskRecord(item);
    total++;
    const firstFailure=!failed && t.status==="failed";
    if (firstFailure) failed=true;
    // Reserve a slot and space for the first failure even on a large graph.
    // Scoped history must account for every task, even on a wide graph.
    // The 32-task workflow cap and bounded reads keep it under the log limit.
    const fits=selected?tasks.length<maxWorkflowTasks:tasks.length<maxTasks-1 && bytes<maxHistoryBytes/3;
    if (firstFailure || fits) {
      tasks.push(t);
      bytes+=size(t);
    }
  }
  function finish(error) {
    if (error && !failed) report({name,kind,status:"failed",detail:error,durationMs:0});
    return runRecord({id,name,kind,trigger,startedAt,durationMs:Math.max(0,Date.now()-startedAt),
      status:failed?"failed":"succeeded",tasks,...(total>tasks.length?{omitted:total-tasks.length}:{})});
  }
  return {report,finish};
}
