import {readWorkflow,disabledTasks,workflowOrder,workflowSources,workflowInputs,workflowRevision} from "./workflow-model.js";
import {allExcludedDetail,excludedDetail,upstreamFailedDetail,canceledDetail,
  disabledDetail,upstreamDisabledDetail} from "./workflow-outcome.js";
import {validateValue,markerNames} from "./parameters.js";
import {validateBoards} from "./dashboard-model.js";
import {validateCheck,validateDashboard} from "./job-runner.js";
import {runQuality} from "./catalog-model.js";
import {needsDatasetValidation,reusedDetail,variableRead} from "./job-repair.js";

// Only an actual failed full run in this session supplies a baseline. A
// copied object or a history record cannot substitute for the opaque token.
// The caller additionally verifies the live file objects and fingerprints.
const evidence=new WeakMap();
const unavailable=reason=>({eligible:false,reason,reuse:[],rerun:[]});
const changed="The task graph changed. Run the full job again.";

function dynamicSource({kind,definition}){
  if(kind==="query") return variableRead(definition.original);
  if(kind==="check") return variableRead(definition.sql);
  if(kind==="notebook") return definition.cells.some(c=>c.type==="sql" && variableRead(c.source));
  return false;
}

export function workflowRepair(baseline,workflow){
  const prior=evidence.get(baseline);
  if(!prior) return unavailable("Choose a failed full run from this session.");
  const job=readWorkflow(workflow);
  if(job.id!==prior.job.id || job.tasks.length!==prior.job.tasks.length) return unavailable(changed);
  const disabled=disabledTasks(job),reuse=[],rerun=[];
  for(const task of workflowOrder(job.tasks)){
    const old=prior.job.tasks.find(t=>t.id===task.id);
    if(!old || old.disabled!==task.disabled || old.target!==task.target || old.kind!==task.kind || old.condition!==task.condition ||
      old.after.length!==task.after.length || task.after.some(id=>!old.after.includes(id))) return unavailable(changed);
    if(disabled.has(task.id)) continue;
    if(prior.outcomes.get(task.id)!=="succeeded" || task.revision!==old.revision ||
       prior.volatile.has(task.id) || task.after.some(id=>rerun.includes(id))) rerun.push(task.id);
    else reuse.push(task.id);
  }
  return {eligible:true,reuse,rerun};
}

function bindings(job,sources,parameters){
  const inputs=workflowInputs(job,sources);
  if(!Array.isArray(parameters) || inputs.length!==parameters.length)
    throw Error("Supply one value for each job parameter.");
  return inputs.map(({name,type})=>{
    const entry=parameters.find(p=>p?.name===name);
    if(entry?.type!==type) throw Error("Check the type and value of :"+name+".");
    const {value}=entry;
    try {validateValue(type,value);}
    catch(error){throw Error(":"+name+" · "+error.message);}
    // Freeze the reviewed pair by value, in the same order for repair.
    return {name,type,value:type==="dateRange"?{min:value.min,max:value.max}:value};
  });
}

function blockedBy(task,outcomes,disabled){
  if(disabled) return {outcome:"disabled",detail:disabled==="direct"?disabledDetail:upstreamDisabledDetail};
  if(!task.after.length) return;
  const upstream=task.after.map(id=>outcomes.get(id));
  // A fully excluded branch stays closed even for All done. In a mixed
  // branch, exclusions count as successes and upstream failures propagate.
  if(upstream.every(s=>s==="excluded")) return {outcome:"excluded",detail:allExcludedDetail};
  const failures=upstream.filter(s=>s==="failed" || s==="upstreamFailed").length;
  // A disabled parent contributes neither a success nor a failure. The
  // graph already rules out impossible conditions before source review.
  const met={
    success:failures===0,anySuccess:upstream.some(s=>s==="succeeded" || s==="excluded"),noneFailed:failures===0,
    done:true,failed:failures>0,allFailed:failures===upstream.length
  };
  if(met[task.condition]) return;
  if(task.condition==="failed" || task.condition==="allFailed") return {outcome:"excluded",detail:excludedDetail};
  return {outcome:"upstreamFailed",detail:upstreamFailedDetail};
}

async function waitForRetry(delay,stopped){
  while(delay>0 && !stopped()){
    const part=Math.min(100,delay);
    await new Promise(resolve=>setTimeout(resolve,part));
    delay-=part;
  }
}

// No history-supplied SQL or native capability. Resolve a fresh saved
// definition, then use only the normal restricted SQL worker operations.
async function execute(source,catalog,request,values){
  const {kind,target,definition}=source;
  const scope=kind==="query" && definition.originalQuerySchema?{querySchema:definition.originalQuerySchema}:{};
  const run=sql=>request({op:"run",sql,workflow:true,...scope,parameters:markerNames(sql).map(name=>values.get(name))});
  if(kind==="query"){
    const failed=position=>({position,detail:"Statement "+position+" failed. Review the saved query and job parameters."});
    let statements;
    try {
      ({statements}=await request({op:"statements",sql:definition.original,interactive:false,...scope}));
    }catch(error){
      const position=error?.location?.statement;
      if(Number.isInteger(position) && position>=1 && position<=10) return failed(position);
      throw error;
    }
    for(const [i,statement] of statements.entries()){
      try {await run(statement.sql);}
      catch {return failed(i+1);}
    }
  }else if(kind==="notebook"){
    for(const [i,cell] of definition.cells.entries()){
      if(cell.type!=="sql" || !cell.source.trim()) continue;
      try {await run(cell.source);}
      catch {return {position:i+1,detail:"Cell "+(i+1)+" failed. Review the SQL notebook and job parameters."};}
    }
  }else if(kind==="sql"){
    await request({op:"scan",key:target});
  }else if(kind==="check"){
    if(!(await validateCheck(definition,request)).passed) return {detail:"The check returned false or NULL."};
  }else if(kind==="quality"){
    const results=await runQuality(definition,catalog,request);
    const failed=results.filter(r=>!r.passed).length;
    if(failed) return {detail:failed+" of "+results.length+" expectations failed. Review Quality in the catalog."};
  }else if(kind==="dashboard"){
    validateBoards({items:[definition],active:0},catalog);
    await validateDashboard(definition,catalog,request);
  }else throw Error("Choose a supported SQL task.");
}

export async function executeWorkflow({workflow,project,catalog,items,parameters=[],request,report,
  stopped=()=>false,baseline,onTask,onRetry}){
  const job=readWorkflow(workflow);
  // Snapshot the source, never the input files, before awaiting the digests.
  const definitions=structuredClone({items,project:{views:project.views || [],annotations:project.annotations,
    jobs:{checks:project.jobs?.checks}}});
  const {views}=definitions.project;
  const sources=await workflowSources({...definitions,catalog});
  const bound=bindings(job,sources,parameters);
  const values=new Map(bound.map(p=>[p.name,p]));
  const signature=await workflowRevision({
    bound,views:views.map(({layer,name,sql})=>({layer,name,sql})),
    schema:catalog.map(({layer,name,columns})=>({layer,name,columns})),
    inputs:project.sources?.map(({layer,name,format,pattern,recordKey,renames,csv,ignoredColumns,files})=>
      ({layer,name,format,pattern,recordKey,renames,csv,ignoredColumns,count:files?.length}))
  });
  const repair=baseline===undefined || baseline===null?null:workflowRepair(baseline,job);
  if(repair && !repair.eligible) throw Error(repair.reason);
  if(repair && evidence.get(baseline).signature!==signature)
    throw Error("Inputs, parameters or views changed. Run the full job again.");

  const disabled=disabledTasks(job),outcomes=new Map(),volatile=new Set();
  const timeDependent=views.some(v=>variableRead(v.sql));
  let ok=true;
  for(const task of workflowOrder(job.tasks)){
    if(stopped()) throw Error("Job stopped.");
    const {id:taskId,name,kind,target,revision,after}=task;
    const item={taskId,name,kind,target,revision,after,reads:[],dependsOn:[],attempts:0,durationMs:0};
    const skip=repair?.reuse.includes(taskId)?{outcome:"succeeded",detail:reusedDetail}:blockedBy(task,outcomes,disabled.get(taskId));
    if(skip){
      outcomes.set(taskId,skip.outcome);
      report({...item,status:"skipped",detail:skip.detail});
      continue;
    }

    const source=sources.find(s=>s.kind===kind && s.target===target);
    if(timeDependent || needsDatasetValidation(source) || dynamicSource(source)) volatile.add(taskId);
    const start=Date.now(),reads=new Set();
    async function activeRequest(message){
      if(stopped()) throw Error("Job stopped.");
      const result=await request(message);
      // These are resolved table references from completed SQL statements,
      // not physical scan counts or references guessed after an exception.
      if(message.op==="scan") reads.add(message.key);
      if(message.op==="run") for(const key of result.depends || []) reads.add(key);
      return result;
    }
    // A stopped delay belongs to the task, not to an execution. Keep the
    // previous failure intact and only count an attempt after its wait.
    let ended=start;
    for(let attempt=0;attempt<=task.retries;attempt++){
      if(attempt){
        if(task.delayMs) onRetry?.(task,attempt+1);
        await waitForRetry(task.delayMs,stopped);
      }
      if(stopped()) break;
      const startedAt=attempt?Math.max(ended,Date.now()):start;
      item.attempts++;
      onTask?.(task,item.attempts);
      let failure;
      try {
        failure=await execute(source,catalog,activeRequest,values);
      }catch{
        failure={detail:"Could not complete the task. Review its source, inputs and parameters."};
      }
      item.detail=failure?.detail;
      const canceled=stopped();
      if(task.retries){
        ended=Math.max(startedAt,Date.now());
        const status=canceled?"canceled":failure?"failed":"succeeded";
        const entry={startedAt,durationMs:ended-startedAt,status};
        if(!canceled && failure?.position) entry.position=failure.position;
        (item.attemptLog??=[]).push(entry);
      }
      if(!failure || canceled) break;
    }
    if(stopped()) item.detail=canceledDetail;
    if(item.detail) ok=false;
    item.status=item.detail?"failed":"succeeded";
    item.durationMs=Math.max(ended,Date.now())-start;
    item.reads=[...reads];
    item.dependsOn=kind==="sql"?source.definition.depends || []:item.reads;
    outcomes.set(taskId,item.status);
    report(item);
    if(stopped()) throw Error("Job stopped.");
  }
  let token=null;
  if(!ok && !repair){
    token=Object.freeze({});
    evidence.set(token,{signature,job,outcomes,volatile});
  }
  return {ok,baseline:token};
}
