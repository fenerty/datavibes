import {sourceKey} from "./schemas.js";
import {keyOf,maxProjectBytes} from "./project.js";
import {dashboardInputs} from "./dashboard-data.js";

// Plans live only in this module's session. Never read a plan from history or
// turn its signatures into SQL. Execution uses the current workspace below.
const plans=new WeakSet(), baselines=new WeakSet(), repairs=new WeakMap();
export const reusedDetail="Reused successful validation from the original run.";
// Recheck potentially varying reads even on a matching file snapshot.
// A false positive here only costs a fresh read.
export const variableRead=sql=>/\b(current_date|current_timestamp|current_time|localtime|localtimestamp|now|today|tomorrow|yesterday|sample|tablesample|random|uuid|gen_random_uuid)\b/i.test(sql);
// A dashboard's private SQL can depend on session state even when its inputs match.
export const needsDatasetValidation=({kind,definition})=>kind==="dashboard" && definition.datasets?.length>0;
const unique=values=>[...new Set(values)];
const complete=(project,catalog)=>catalog.length===(project.sources?.length||0)+(project.views?.length||0);

const qualityName=a=>a.table+(a.column===undefined?"":"."+a.column);
const qualityLabel=a=>qualityName(a).replace(/[\x00-\x1f]/g," ").slice(0,160);

// Historical labels can be truncated or sanitized. Never infer a field by
// splitting a dotted label or link to a different check with the same prefix.
export function qualityTarget(task,annotations) {
  const key=task.dependsOn?.[0];
  if (task.kind!=="quality" || !key || task.output) return;
  const matches=annotations.filter(a=>a.table===key && a.expectations?.length && qualityLabel(a)===task.name);
  if (matches.length===1 && qualityName(matches[0])===task.name) return matches[0];
}

// Keep one task order and one dependency model for full and selective runs.
function definitions(project,catalog) {
  const sources=new Map(project.sources?.map(s=>[sourceKey(s),s]));
  const views=new Map(project.views?.map(v=>[keyOf(v),v.sql]));
  const records=catalog.map(t=>{
    const key=keyOf(t), source=sources.get(key);
    const definition=source ? {format:source.format,pattern:source.pattern,recordKey:source.recordKey,rowMode:source.rowMode,
      groupSize:source.files?.length,renames:source.renames,csv:source.csv,
      ignoredColumns:source.ignoredColumns,columns:t.columns} : views.get(key);
    return {name:key,kind:"sql",output:key,dependsOn:t.depends,definition,input:!!source};
  });
  for (const a of project.annotations || []) {
    if (!a.expectations?.length) continue;
    const dependsOn=unique([a.table,...a.expectations.map(r=>r.source).filter(Boolean)]);
    records.push({name:qualityLabel(a),kind:"quality",dependsOn,definition:a});
  }
  for (const check of project.checks || [])
    records.push({name:check.name,kind:"check",definition:check});
  for (const board of project.boards?.items || []) {
    const dependsOn=dashboardInputs(board);
    records.push({name:board.name,kind:"dashboard",dependsOn,definition:board});
  }
  return records;
}

export async function checkInputs(check,request) {
  try {
    const {depends}=await request({op:"dependencies",sql:check.sql});
    return Array.isArray(depends) ? depends : undefined;
  }
  catch { return undefined; } // Full runs still report the check itself.
}

function signature({kind,definition}) {
  if (kind==="quality") {
    const {table,column,expectations}=definition;
    return JSON.stringify({table,column,expectations});
  }
  if (kind==="check") return definition.sql;
  return typeof definition==="string" ? definition : JSON.stringify(definition);
}

export async function planTasks({project,catalog,request,stopped=()=>false}) {
  const records=definitions(project,catalog);
  const ids=new Set(), outputs=new Set(), tasks=[];
  // Job history reserves a slot for the first failure. Bound the additional
  // in-memory copy of definitions to the project file limit.
  let valid=records.length<200 && complete(project,catalog);
  const encoder=new TextEncoder();
  let remaining=maxProjectBytes;
  for (const record of records) {
    if (stopped()) throw Error("Job stopped.");
    const {kind,name,output,definition}=record;
    const id=kind+":"+name;
    const inputs=kind==="check" ? await checkInputs(definition,request) : record.dependsOn;
    if (stopped()) throw Error("Job stopped.");
    const dependsOn=Array.isArray(inputs) ? [...inputs] : [];
    const sql=kind==="check" ? definition.sql : kind==="sql" && !record.input ? definition : null;
    if (!Array.isArray(inputs) || dependsOn.length>32 || dependsOn.some(k=>!outputs.has(k)) ||
        unique(dependsOn).length!==dependsOn.length || ids.has(id) || !definition ||
        (sql!==null && (typeof sql!=="string" || !sql.trim()))) valid=false;
    // A shortened or sanitized column label is not a reliable history key.
    if (kind==="quality" && name!==qualityName(definition))
      valid=false;
    ids.add(id);
    if (output) outputs.add(output);
    const value=remaining>0 ? signature(record) : undefined;
    if (typeof value==="string") remaining-=encoder.encode(value).length;
    if (typeof value!=="string" || remaining<0) valid=false;
    const task={id,kind,name,...(output?{output}:{}),dependsOn:Object.freeze(dependsOn)};
    // Signatures may contain SQL and filter values. Keep them out of copies,
    // reports and JSON even if a caller serializes a whole task by mistake.
    if (remaining>=0) Object.defineProperty(task,"signature",{value});
    if (record.input) Object.defineProperty(task,"input",{value:true});
    if (needsDatasetValidation(record)) Object.defineProperty(task,"recheck",{value:true});
    tasks.push(Object.freeze(task));
  }
  if (valid) plans.add(tasks);
  return Object.freeze(tasks);
}

export function failedBaseline(tasks,outcomes) {
  if (!plans.has(tasks) || outcomes.length!==tasks.length || !outcomes.includes("failed")) return null;
  const baseline=Object.freeze({tasks,outcomes:Object.freeze(outcomes)});
  baselines.add(baseline);
  return baseline;
}

const sameEdges=(a,b)=>Array.isArray(a) && a.length===b.length && b.every(key=>a.includes(key));
const unavailable=reason=>({eligible:false,reason,rerun:[],reuse:[]});

export function planRepair(baseline,tasks) {
  if (!baselines.has(baseline) || !plans.has(tasks))
    return unavailable("The original run or current dependencies could not be verified.");
  if (tasks.length!==baseline.tasks.length || tasks.some((t,i)=>
    t.id!==baseline.tasks[i].id || !sameEdges(t.dependsOn,baseline.tasks[i].dependsOn)))
    return unavailable("The tasks or their dependencies have changed.");
  if (tasks.some((t,i)=>t.input!==baseline.tasks[i].input || t.input && t.signature!==baseline.tasks[i].signature))
    return unavailable("The inputs or their schemas have changed.");
  const rerun=[], reuse=[], affected=new Set();
  for (const [i,t] of tasks.entries()) {
    const variable=(t.kind==="check" || t.kind==="sql" && !t.input) && variableRead(t.signature);
    if (baseline.outcomes[i]!=="succeeded" || t.recheck || variable || t.signature!==baseline.tasks[i].signature ||
        t.dependsOn.some(k=>affected.has(k))) {
      rerun.push(t.id);
      if (t.output) affected.add(t.output);
    } else reuse.push(t.id);
  }
  const repair=Object.freeze({eligible:true,rerun:Object.freeze(rerun),reuse:Object.freeze(reuse)});
  repairs.set(repair,tasks);
  return repair;
}

// Check for edits between planning and starting a run. If a full job is too
// large to plan, retain the ordinary worker checks and never issue a baseline.
export function prepareExecution({project,catalog,tasks,repair}) {
  const records=definitions(project,catalog);
  if (repair!==undefined && (!plans.has(tasks) || repairs.get(repair)!==tasks))
    throw Error("This repair is unavailable. Run the full job.");
  if (plans.has(tasks)) {
    if (!complete(project,catalog) || tasks.length!==records.length || records.some((item,i)=>{
      const t=tasks[i];
      if (item.kind==="check") item.dependsOn=t.dependsOn;
      return item.kind!==t.kind || item.name!==t.name || !sameEdges(item.dependsOn,t.dependsOn) ||
        signature(item)!==t.signature;
    })) throw Error("Tasks changed after planning. Run the full job.");
  }
  return records;
}
