import {startRun,addRun} from "./job-model.js";
import {planTasks,planRepair} from "./job-repair.js";
import {executeTasks} from "./job-runner.js";
import {viewOrder} from "./view-order.js";
import {keyOf} from "./project.js";
import {sameSelection} from "./refresh-snapshot.js";

// These labels link history for presentation only. Authorization to reuse
// validation always requires the exact in-memory run object below.
const prefix="Repair of ";
export function originalId(row) {
  return !row?.workflowId && row?.kind==="sql" && row.trigger==="Workspace" && row.name.startsWith(prefix)
    ? row.name.slice(prefix.length) : null;
}

export function inputs(project) {
  return project.sources.flatMap(s=>s.files || [s.file]);
}

// Enabling a refresh requirement can wrap the original selection in an
// immutable copy. Still verify the bytes and task definitions before reuse.
export function sameInputs(files,previous) {
  return files.length===previous.length && files.every((file,i)=>sameSelection(file,previous[i]));
}

// Read the existing snapshot only. Never reopen a picker, walk a directory
// or serialize file identities or digests. Bound extra I/O on failed jobs.
export async function fingerprint(files,closed) {
  const block=4*1024*1024;
  if (!files.length || files.length>256 || files.reduce((n,f)=>n+f.size,0)>128*1024*1024) return null;
  const hashes=[];
  try {
    for (const file of files) {
      for (let i=0;i<file.size;i+=block) {
        if (closed()) return null;
        const bytes=await file.slice(i,i+block).arrayBuffer();
        if (closed() || bytes.byteLength!==Math.min(block,file.size-i)) return null;
        const digest=await crypto.subtle.digest("SHA-256",bytes);
        hashes.push(Array.from(new Uint8Array(digest)).join("."));
      }
    }
  } catch { return null; }
  return hashes.join("/");
}

const changed="The input files changed or could not be verified. Refresh files if needed, then run all SQL.";
const expired="Only the latest failed full SQL run in this session can be repaired. Opening a project or refreshing data clears that evidence.";
const unavailable=reason=>({eligible:false,reason});

export function jobSession(state,{runBatch,local,refresh}) {
  let previous,cancelled;
  const stop=()=>{cancelled=true;};
  const reset=()=>{previous=undefined;};

  async function perform(selected,review=false) {
    if (!state.catalog.length) return unavailable("Open a project with tables first.");
    const old=state.project.jobs || {checks:[],runs:[]};
    const project={...state.project,boards:state.boards,checks:old.checks};
    const files=inputs(project);
    const prior=previous;
    const origin=selected && prior?.row;
    if (selected) {
      if (!origin || !old.runs.includes(origin) || !old.runs.includes(selected) ||
          (origin!==selected && !prior.attempts?.has(selected))) return unavailable(expired);
      if (!prior.baseline) return unavailable(prior.reason);
      if (!sameInputs(files,prior.files)) return unavailable(changed);
    } else reset();

    let attempt,outcome,issue,hash,stopped;
    cancelled=false;
    if (!origin) attempt=startRun("sql","Run workspace","Workspace");
    try {
      return await runBatch(async (_,closed,active)=>{
        stopped=closed;
        const options={project,catalog:state.catalog,request:message=>active.request(message),stopped:closed};
        const tasks=await planTasks(options);
        let repair;
        if (origin) {
          repair=planRepair(prior.baseline,tasks);
          if (!repair.eligible) return repair;
          if (review) return {...repair,tasks};
          hash=await fingerprint(files,closed);
          if (closed()) throw Error("Stopped.");
          if (!hash || prior.hash!==hash) return unavailable(changed);
          attempt=startRun("sql",prefix+origin.id,"Workspace");
        }
        outcome=await executeTasks({...options,tasks,repair,report:attempt.report});
        if (outcome.baseline) hash=await fingerprint(files,closed);
      },review?"Checking dependencies…":origin?"Repairing SQL tasks…":"Running job…");
    } catch {
      if (cancelled && origin && !review && !attempt) attempt=startRun("sql",prefix+origin.id,"Workspace");
      if (!attempt) {
        if (cancelled) return;
        return unavailable("Could not verify this workspace. Review the input files and SQL.");
      }
      issue=cancelled?"Execution stopped before completion.":"Could not complete the job. Review the inputs and SQL.";
    } finally {
      // A reset while a worker was running discards the outgoing project.
      if (attempt && state.project.sources===project.sources) {
        const interrupted=cancelled || stopped?.() || issue;
        const record=attempt.finish(issue || (interrupted?"Execution stopped before completion.":undefined));
        const row=cancelled?{...record,name:origin?"Stopped repair · Partial":"Stopped run"}:record;
        state.quality=interrupted?[]:outcome?.quality || [];
        state.qualityRun=interrupted?undefined:origin?"Partial repair":"Full SQL run";
        // This tab's history only. An imported record cannot establish success.
        if (!origin && !interrupted && outcome?.ok) state.lastFullSQL=Date.now();
        if (!origin && row.status==="failed" && !interrupted) {
          const complete=!row.omitted && !row.tasks.some(t=>t.moreDependencies);
          previous=complete && outcome.baseline && hash ? {row,baseline:outcome.baseline,files,hash,attempts:new WeakSet()} :
            {row,reason:outcome.baseline && !hash?
              "Could not verify file contents. Repair supports up to 256 files and 128 MiB in total.":
              "The run history or task dependencies are incomplete."};
        }
        if (origin && !interrupted && row.status==="failed") prior.attempts.add(row);
        local?.add(row);
        state.project.jobs={...old,runs:addRun(old.runs,row)};
        if (previous && !state.project.jobs.runs.includes(previous.row)) reset();
        refresh();
      }
    }
  }
  return {reset,perform,stop};
}

// Check the candidate edges against the same graph used for a rebuild.
// Replace only the edited definition. All other edges come from the last
// successful save.
export function checkEdges(catalog,target,inputs) {
  const edges=new Map(catalog.map(t=>[keyOf(t),t.depends ?? []]));
  if (!edges.has(target)) return;
  edges.set(target,inputs);
  viewOrder(edges);
}
