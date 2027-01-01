import {canceledRunDetail,notSelectedDetail,notStartedDetail} from "./workflow-outcome.js";
import {projectDocument} from "./project.js";
import {versionItems} from "./version-source.js";
import {readWorkflow,readWorkflows,workflowOrder,workflowSelection,workflowSources} from "./workflow-model.js";
import {executeWorkflow,workflowRepair,workflowTaskRecord} from "./workflow-runner.js";
import {startRun,addRun} from "./job-model.js";
import {inputs,sameInputs,fingerprint} from "./job-session.js";

const expired="Run this job again. Repair needs a failed full run with verified files in this session.";

export function workflowSession(state,{snapshot,identity,runBatch,changed}){
  let prior;
  const jobs=()=>state.project.jobs || {runs:[],checks:[]};
  const all=()=>jobs().workflows || [];
  const items=()=>versionItems(snapshot(),identity);
  const sources=()=>workflowSources({project:state.project,catalog:state.catalog,items:items()});
  function save(definitions){
    const workflows=readWorkflows(definitions);
    const next={...jobs(),workflows};
    const hadKey=identity.key;
    // Document identities persist on full save, independent of history.
    if(workflows.length) identity.enable();
    try{projectDocument({...state.project,jobs:next},state.catalog,snapshot());}
    catch(error){if(!hadKey) identity.reset();throw error;}
    state.project.jobs=next;
    if(prior && !workflows.some(w=>w.id===prior.row.workflowId)) prior=null;
    changed();
    return workflows;
  }
  function repair(workflow,record){
    if(!prior || prior.row.workflowId!==workflow.id || !jobs().runs.includes(prior.row) ||
       !jobs().runs.includes(record) || (record!==prior.row && !prior.repairs.has(record)))
      return {eligible:false,reason:expired};
    return workflowRepair(prior.baseline,workflow);
  }
  async function run(workflow,parameters,record,progress,selected){
    if(!all().includes(workflow)) throw Error("The job changed. Review its tasks again.");
    if(selected!==undefined){
      if(record) throw Error("Repair uses the full job. Start a new run to select tasks.");
      workflow=readWorkflow(workflow);
      selected=workflowSelection(workflow,selected);
    }
    const previous=prior,project=state.project;
    const files=selected?null:inputs(project);
    if(record){
      const plan=repair(workflow,record);
      if(!plan.eligible) throw Error(plan.reason);
      if(!sameInputs(files,previous.files)) throw Error(expired);
    }
    const attempt=startRun("sql",workflow.name,"Workspace",selected);
    const reported=selected?new Set():null;
    let started=false,interrupted=false,hash,outcome;
    try{
      await runBatch(async(_request,closed,engine)=>{
        try{
          if(record){
            const current=await fingerprint(files,closed);
            if(!current || current!==previous.hash || prior!==previous)
              throw Error("Inputs changed or could not be verified. Run the whole job.");
          }
          if(closed()) throw Error("Stopped.");
          outcome=await executeWorkflow({workflow,parameters,selected,items:items(),project,catalog:state.catalog,
            baseline:record?previous.baseline:undefined,
            request:message=>engine.request(message),stopped:closed,
            onTask(task,attemptNo){started=true;progress(task,attemptNo);},
            onRetry(task,nextAttempt){progress(task,nextAttempt,true);},
            report(task){started=true;attempt.report(task);reported?.add(task.taskId);}
          });
          if(!record && outcome.baseline) hash=await fingerprint(files,closed);
        }finally{interrupted=closed();}
      },record?"Repairing job…":"Running job…");
    }catch(error){
      // Stop may close a reconnecting worker before the batch callback.
      if(selected && !started && error.message==="Stopped.") interrupted=true;
      if(!started && !interrupted) throw error;
      if(!interrupted) throw Error("The job could not finish. Review the task sources and try again.");
    }
    if(project!==state.project) return;
    if(interrupted && selected){
      // Keep the recorded names and edges, even if the job is later edited.
      for(const task of workflowOrder(workflow.tasks)){
        if(!reported.has(task.id)) attempt.report({...workflowTaskRecord(task),status:"skipped",
          detail:selected.includes(task.id)?notStartedDetail:notSelectedDetail});
      }
    }
    const row={...attempt.finish(interrupted?canceledRunDetail:undefined),
      workflowId:workflow.id,...(record?{repairOf:previous.row.id}:{}),...(selected?{selected}:{})};
    if(!record) prior=!row.omitted && !row.tasks.some(t=>t.moreDependencies || t.moreReads) && !interrupted && hash && outcome?.baseline?
      {row,hash,files,baseline:outcome.baseline,repairs:new WeakSet()}:null;
    else if(!interrupted && row.status==="failed") previous.repairs.add(row);
    state.project.jobs={...jobs(),runs:addRun(jobs().runs,row)};
    changed();
    return row;
  }
  return {save,all,run,sources,repair,reset(){prior=null;}};
}
