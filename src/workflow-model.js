import {isRelationName} from "./schemas.js";
import {markers,validName} from "./parameters.js";

const id=value=>typeof value==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const table=isRelationName;
const text=value=>typeof value==="string" && value.trim() && value.length<=80 && !/[\x00-\x1f\x7f-\x9f]/.test(value);
export const maxWorkflowTasks=32;
const normalized=value=>value.trim().normalize("NFC").toLowerCase();
const key=({layer,name})=>layer+"."+name;
export const workflowKinds=Object.freeze(["query","notebook","sql","quality","check","dashboard","condition"]);
export const comparisonOperators=Object.freeze(["==","!=",">",">=","<","<="]);
export const conditions=Object.freeze({
  success:"All succeeded",anySuccess:"At least one succeeded",noneFailed:"None failed",
  done:"All done",failed:"At least one failed",allFailed:"All failed"
});

function record(value,keys){
  if(!value || typeof value!=="object" || Array.isArray(value) || Object.keys(value).some(k=>!keys.includes(k)))
    throw Error("Choose a valid saved job definition.");
}

function readBindings(value){
  if(!Array.isArray(value) || !value.length || value.length>32)
    throw Error("Use 1 to 32 task parameter bindings or omit them.");
  const seen=new Set();
  return value.map(binding=>{
    record(binding,["name","input"]);
    const {name,input}=binding;
    if(!validName(name) || !validName(input) || name===input || seen.has(name))
      throw Error("Map each task parameter once to a different, valid job input name.");
    seen.add(name);
    return {name,input};
  }).sort((a,b)=>a.name<b.name?-1:1);
}

// One lookup, even if the input is also the name of another marker.
export function inputName(task,name){
  return task?.bindings?.find(b=>b.name===name)?.input??name;
}

function readTask(raw){
  const gate=raw?.kind==="condition";
  record(raw,["id","name","kind","target","after","condition","retries","delayMs","disabled",
    ...(gate?["operator","value"]:["revision","branch"]),
    ...(["query","notebook"].includes(raw?.kind)?["bindings"]:[])]);
  const {name,kind,target,revision,after=[],condition="success",retries=0,delayMs=0,operator,value}=raw;
  if(!id(raw.id) || !text(name)) throw Error("Name each task using up to 80 characters.");
  if(!workflowKinds.includes(kind) || !(kind==="check"?text(target):["sql","quality"].includes(kind)?table(target):id(target)))
    throw Error("Choose a supported task and source.");
  if(!gate && (typeof revision!=="string" || !/^[a-f0-9]{64}$/.test(revision)))
    throw Error("Review and pin the current source revision.");
  if(!Array.isArray(after) || after.length>=maxWorkflowTasks || !after.every(id) || after.length!==new Set(after).size)
    throw Error("Choose distinct task dependencies.");
  if(typeof condition!=="string" || !Object.hasOwn(conditions,condition))
    throw Error("Choose a supported run condition.");
  if(!after.length && condition!=="success" && condition!=="done")
    throw Error("Choose an upstream task for "+conditions[condition]+".");
  if(!Number.isInteger(retries) || retries<0 || retries>2 || !Number.isInteger(delayMs) || delayMs<0 || delayMs>5000)
    throw Error("Use up to 2 retries and a delay of 0 to 5,000 milliseconds.");
  if((retries || delayMs) && !["query","notebook","sql"].includes(kind))
    throw Error("Retry only read-only queries, SQL notebooks or table scans.");
  if("disabled" in raw && raw.disabled!==true) throw Error("Set disabled to true or omit it to enable the task.");
  const task={id:raw.id,name:name.trim(),kind,target,...(gate?{}:{revision}),after:[...after],condition,retries,delayMs,
    ...(raw.disabled?{disabled:true}:{})};
  if(gate){
    if(after.length!==1 || after[0]!==target || condition!=="success")
      throw Error("Choose a single SQL query task for this If/else condition.");
    if(!comparisonOperators.includes(operator) || !(Number.isSafeInteger(value) ||
      (typeof value==="boolean" && ["==","!="].includes(operator))))
      throw Error("Compare a whole number, or use == or != with True or False.");
    return {...task,operator,value};
  }
  if("bindings" in raw) task.bindings=readBindings(raw.bindings);
  if("branch" in raw){
    record(raw.branch,["taskId","outcome"]);
    const {taskId,outcome}=raw.branch;
    if(!after.includes(taskId) || typeof outcome!=="boolean")
      throw Error("Choose True or False for the If/else dependency.");
    if(after.length===1 && condition!=="success")
      throw Error("Add another dependency to use Run if with an If/else condition.");
    task.branch={taskId,outcome};
  }
  return task;
}

export function cloneName(job,task){
  const taken=new Set(job.tasks.map(t=>normalized(t.name)));
  for(let n=1;;n++){
    const suffix=n===1?" copy":" copy "+n;
    // Reserve the suffix without splitting a UTF-16 pair at the name limit.
    const base=task.name.slice(0,80-suffix.length).replace(/[\uD800-\uDBFF]$/,"").trimEnd();
    const name=base+suffix;
    if(!taken.has(normalized(name))) return name;
  }
}

// Only a saved definition can be cloned. Keep the existing source pin and
// all inbound edges. No existing task acquires a dependency on the new ID.
export function cloneTask(job,task,name){
  if(!text(name)) throw Error("Enter a task name of up to 80 characters.");
  if(job.tasks.some(t=>normalized(t.name)===normalized(name)))
    throw Error("A task with this name already exists. Choose another name.");
  return {...task,id:crypto.randomUUID(),name:name.trim(),after:[...task.after],
    ...(task.bindings?{bindings:task.bindings.map(b=>({...b}))}:{}),
    ...(task.branch?{branch:{...task.branch}}:{})};
}

function distinct(rows,kind){
  if(new Set(rows.map(row=>row.id)).size!==rows.length || new Set(rows.map(row=>normalized(row.name))).size!==rows.length)
    throw Error("Use distinct "+kind+" names and IDs.");
}

// Preserve the author's task order for editing. At runtime, a later row
// can be an earlier row's prerequisite.
export function workflowOrder(tasks){
  const result=[],seen=new Set();
  while(result.length<tasks.length){
    const task=tasks.find(t=>!seen.has(t.id) && t.after.every(id=>seen.has(id)));
    if(!task) throw Error("Dependency cycle. A task cannot depend on itself or its downstream tasks.");
    result.push(task);
    seen.add(task.id);
  }
  return result;
}

// The gate selects a route. Other dependencies determine its Run if result.
export function runIfParents({branch,after}){
  return branch && after.length>1?after.filter(id=>id!==branch.taskId):after;
}

// Derive only outcomes known before a run.
export function disabledTasks(workflow){
  const disabled=new Map();
  if(!workflow.tasks.some(t=>t.disabled)) return disabled;
  for(const task of workflowOrder(workflow.tasks)){
    const {id,kind,branch,condition}=task;
    if(task.disabled) disabled.set(id,"direct");
    // A disabled gate closes both routes even for All done. A gate with a
    // disabled query stays enabled so the run can explain its missing input.
    else if(branch && disabled.has(branch.taskId)) disabled.set(id,"upstream");
    else if(kind!=="condition" && task.after.length && condition!=="done"){
      const after=runIfParents(task);
      const needsAll=condition==="success" || condition==="allFailed";
      if(needsAll?after.some(key=>disabled.has(key)):after.every(key=>disabled.has(key)))
        disabled.set(id,"upstream");
    }
  }
  return disabled;
}

export function readWorkflow(value){
  record(value,["id","name","tasks"]);
  if(!id(value.id) || !text(value.name)) throw Error("Name the job using up to 80 characters.");
  if(!Array.isArray(value.tasks) || !value.tasks.length || value.tasks.length>maxWorkflowTasks)
    throw Error("Add 1 to 32 tasks to this job.");
  const tasks=value.tasks.map(readTask);
  distinct(tasks,"task");
  const byId=new Map(tasks.map(task=>[task.id,task]));
  for(const {kind,target,after,branch} of tasks){
    if(after.some(dep=>!byId.has(dep))) throw Error("A dependency is missing from this job.");
    if(kind==="condition" && byId.get(target).kind!=="query")
      throw Error("Choose a SQL query task for this If/else condition.");
    const gates=after.filter(dep=>byId.get(dep).kind==="condition");
    if(gates.length>1) throw Error("Choose only one If/else dependency per task.");
    if(gates[0]!==branch?.taskId) throw Error("Choose True or False for the If/else dependency.");
  }
  workflowOrder(tasks);
  return {id:value.id,name:value.name.trim(),tasks};
}

export function readWorkflows(value){
  if(!Array.isArray(value) || value.length>12) throw Error("Save up to 12 jobs in one workspace.");
  const jobs=value.map(readWorkflow);
  distinct(jobs,"job");
  return jobs;
}

export async function workflowRevision(definition){
  const bytes=new TextEncoder().encode(JSON.stringify(definition));
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
}

function inputs(statements,types){
  const byName=new Map(types?.map(p=>[p.name,p.type]));
  const parameters=new Map();
  for(const sql of statements) for(const {name,endpoint} of markers(sql)){
    // Imported SQL can lack definitions. Never override an explicit type,
    // or let one inconsistent source prevent unrelated jobs from opening.
    if(!parameters.has(name))
      parameters.set(name,{name,type:byName.get(name)??(endpoint?"dateRange":"text")});
    const parameter=parameters.get(name);
    if(!!endpoint!==(parameter.type==="dateRange")) parameter.mismatch=true;
  }
  return [...parameters.values()];
}

// Call with versionItems from this workspace. Only saved queries are
// eligible. Never hash working edits, current input values, output or tabs.
export async function workflowSources({project,catalog,items}){
  const sources=[];
  function add(kind,target,name,definition,content=definition,parameters=[],folder=""){
    sources.push({kind,target,name,definition,parameters,folder,revision:workflowRevision(content),
      ...(kind==="sql" && content.sql?{sql:content.sql}:{})});
  }
  for(const item of items){
    const {id:target,name,folder,source}=item;
    if(item.type==="Query" && source.original.trim()){
      const parameters=inputs([source.original],source.originalParameters);
      // An absent schema is omitted by JSON.stringify, keeping existing pins valid.
      add("query",target,name,source,{sql:source.original,parameters,querySchema:source.originalQuerySchema},parameters,folder);
    }else if(item.type==="Notebook" && source.cells.every(c=>c.type==="sql" || c.type==="text")){
      const cells=source.cells.filter(c=>c.type==="sql" && c.source.trim()).map(c=>c.source);
      if(!cells.length) continue;
      const parameters=inputs(cells,source.parameters);
      add("notebook",target,name,source,{cells,parameters},parameters,folder);
    }else if(item.type==="Dashboard"){
      add("dashboard",target,name,source,source,[],folder);
    }
  }
  const views=new Map(project.views?.map(v=>[key(v),v.sql]));
  for(const t of catalog){
    const target=key(t);
    add("sql",target,target,t,{target,columns:t.columns,sql:views.get(target)});
    const quality=project.annotations?.filter(a=>a.table===target && a.expectations?.length);
    if(quality?.length) add("quality",target,target,quality,
      quality.map(({table,column,expectations})=>({table,column,expectations})));
  }
  for(const check of project.jobs?.checks || []) add("check",check.name,check.name,check);
  await Promise.all(sources.map(async source=>{source.revision=await source.revision;}));
  return sources;
}

// A selection is a one-run override, never an edit to the saved graph.
// Copy the reviewed IDs before any asynchronous work can change the choice.
export function workflowSelection(job,selected){
  if(selected===undefined) return;
  if(!Array.isArray(selected) || !selected.length) throw Error("Select at least one task to run.");
  const byId=new Map(job.tasks.map(t=>[t.id,t])),ids=new Set();
  for(const id of selected){
    if(!byId.has(id) || ids.has(id)) throw Error("Select each task once from the current job.");
    ids.add(id);
  }
  for(const id of ids){
    const task=byId.get(id);
    const needed=task.kind==="condition"?task.target:task.branch?.taskId;
    if(needed && !ids.has(needed)){
      const kind=task.kind==="condition"?"SQL query":"If/else condition";
      throw Error("Select the "+kind+" “"+byId.get(needed).name+"” to run “"+task.name+"”.");
    }
  }
  return [...ids];
}

export function workflowInputs(workflow,sources,selected){
  const byName=new Map();
  const job=readWorkflow(workflow),scope=workflowSelection(job,selected);
  const disabled=scope?null:disabledTasks(job);
  if(disabled?.size===job.tasks.length) throw Error("Enable at least one task before running this job.");
  for(const task of job.tasks){
    if(task.kind==="condition" || (scope?!scope.includes(task.id):disabled.has(task.id))) continue;
    const source=sources.find(s=>s.kind===task.kind && s.target===task.target);
    if(!source) throw Error("Task “"+task.name+"” needs a source. Choose a saved definition or an SQL-only notebook.");
    if(source.revision!==task.revision)
      throw Error("Task “"+task.name+"” has a changed source. Review and pin the current revision before running.");
    const issue=message=>Object.assign(Error("Check task “"+task.name+"”. "+message),{taskId:task.id});
    if(source.parameters.length>32) throw issue("Use up to 32 source parameters.");
    for(const {name} of task.bindings??[]){
      if(!source.parameters.some(p=>p.name===name))
        throw issue("The source has no :"+name+" parameter. Review and save the task.");
    }
    for(const {name,type,mismatch} of source.parameters){
      const input=inputName(task,name);
      if(!validName(name) || byName.size>=32 && !byName.has(input))
        throw issue("Use up to 32 job parameters with names of up to 63 characters.");
      if(mismatch)
        throw issue("Use :"+name+".min or :"+name+".max for a Date range, or :"+name+" for a single value.");
      if(byName.has(input) && byName.get(input)!==type)
        throw issue("Use the same type for :"+input+" in every task or choose a different job input name.");
      byName.set(input,type);
    }
  }
  return [...byName].map(([name,type])=>({name,type}));
}
