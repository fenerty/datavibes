import {inputAccept} from "./input-options.js";
import {$,action,button,dismiss,modal,node,picker,problem} from "./ui.js";
import {addRun,readHistory} from "./job-model.js";
import {parseRecipe} from "./project.js";
import {jobGraph,types} from "./job-graph.js";
import {originalId} from "./job-session.js";

// Present only in the launcher. The fixed job is independent of any project
// or history the user may open in this workspace.
export function localRun(host,{install,lock,unlock}) {
  const {name,folder,steps,definitions,inputs,runs,dbt=true,fingerprint}=host.info;
  const mode=steps.length?(dbt?"Python and dbt":"Python"):"dbt";
  const revision=fingerprint?.slice(0,12);
  const stages=steps.map(step=>({...step,kind:"python",name:step.file,stage:step.format.toUpperCase()+" output"}));
  if(dbt) stages.push({kind:"dbt",name:"dbt build",stage:"Models and tests"});
  stages.push({kind:"sql",name:"Validate workspace",stage:"DuckDB"});
  // The reviewed plan runs serially. These edges show execution order,
  // distinct from table references observed by the SQL worker.
  stages.forEach((stage,i)=>Object.assign(stage,{taskId:String(i),after:i?[String(i-1)]:[]}));
  let selected=stages[0];
  let records=readHistory({version:1,runs}), latest, message="",running=false;
  const note=node("p",null,"jobHint");
  note.setAttribute("role","status");
  const open=button("Open latest result",reviewResult);
  open.id="openResult";
  function update() {
    open.hidden=!latest;
    open.disabled=running;
    note.textContent=message || "Local folder · "+folder+" · Runs the reviewed files on disk. Workspace edits stay separate.";
  }
  function add(row) {
    records=addRun(records,row);
    if (row.kind==="sql") {
      message=row.status==="failed"?"Workspace checks failed. Review the failed tasks below.":
        originalId(row)?"Partial repair succeeded. Choose Check workspace to verify all SQL.":"Workspace checks passed.";
      update();
    }
  }
  function plan() {
    const list=node("ol",null,"jobPlan");
    for (const {file,table} of steps) {
      const item=node("li");
      item.append(node("strong","Python"),node("code",file+" → "+table));
      list.append(item);
    }
    const checks=[["SQL","Check tables, expectations and dashboards"]];
    if(dbt) checks.unshift(["dbt build","Build models and run tests in DuckDB"]);
    for (const [kind,text] of checks) {
      const item=node("li");
      item.append(node("strong",kind),node("span",text));
      list.append(item);
    }
    return list;
  }
  function design(container){
    const inspector=node("section",null,"jobInspector");
    inspector.setAttribute("aria-label","Task details");
    const pick=task=>{
      selected=task;
      const fields=node("dl");
      function field(label,value){
        const dd=node("dd");
        dd.append(node("span",value,"jobKey"));
        fields.append(node("dt",label),dd);
      }
      field("Type",types[task.kind]);
      if(task.file){
        field("Script",task.file);
        field("Inputs",task.inputs.join(", ") || "No Bronze inputs");
        field("Output",task.table+" · "+task.format.toUpperCase());
      }
      if(task.kind==="dbt"){
        field("Command","dbt build");
        field("Target","DuckDB · In memory");
      }
      if(task.after.length) field("Runs after",stages[task.after[0]].name);
      if(revision) field("Plan revision",revision);
      const hint=task.kind==="python"?"Runs once with your local interpreter. The script writes a new Bronze table.":
        task.kind==="dbt"?"Runs a fresh build and tests. SQL replay is recorded separately.":
        "Checks the staged tables, quality rules, assertions and dashboards before saving a result.";
      inspector.replaceChildren(node("h3","Task details"),node("strong",task.name),fields,node("p",hint,"jobHint"),
        node("p","To change a task, edit the files on disk, review them and relaunch.","jobHint"));
      inspector.scrollTop=0;
    };
    const graph=jobGraph(stages,selected,pick);
    pick(selected);
    const split=node("div",null,"jobSplit wfDesign");
    split.append(graph,inspector);
    const title=node("h3","Tasks");
    title.append(node("span",stages.length,"catalogCount"));
    container.replaceChildren(title,split);
  }
  function confirm(label,id,handler) {
    action("Cancel",dismiss);
    const submit=button(label,async event=>{
      try {await handler(event);} catch(e) {problem(e);}
    },"accent");
    submit.id=id;
    $("actions").append(submit);
  }
  function review() {
    const inventory=node("details",null,"projectReview");
    inventory.append(node("summary","Job files"+(revision?" · Revision "+revision:"")),node("pre",
      ["Definitions",...definitions,...(inputs.length?["","Inputs",...inputs]:[])].join("\n"),"readout"));
    modal("Run local job?",node("h3",name,"projectName"),plan(),
      node("p","This uses the latest inputs in "+folder+" and the reviewed files on disk. Edits in this window stay separate.","jobLocation"),
      node("p",mode+(mode==="Python and dbt"?" run":" runs")+" with your account’s file and network access. Only run code you trust."),
      node("p","A successful run saves a new project and copies of its Bronze tables under runs/. Run history is saved in the job folder."),inventory);
    confirm("Run job","confirmJob",execute);
  }
  async function execute(event) {
    if (running) return;
    const request=host.run(event);
    dismiss();
    running=true;
    message="Preparing inputs…";
    update();
    lock(()=>host.stop().catch(()=>{}));
    try {
      const response=await request;
      if (!response) throw Error();
      const row=readHistory({version:1,runs:[response.run]})[0];
      add(row);
      latest=response.resultId;
      message=row.status==="succeeded" ? "Last local job succeeded · Saved in runs/"+latest+"/" :
        "Last local job failed · Review the failed task below."+(latest?" The last successful result is still available.":"");
      if (!response.historySaved) message+=" Could not save history. Check the folder before retrying.";
    } catch {
      message="Could not confirm the run. Check the job folder, history and other running jobs before retrying.";
    } finally {
      running=false;
      update();
      unlock();
    }
  }
  function reviewResult() {
    const input=picker(inputAccept,true);
    input.id="jobSources";
    input.hidden=true;
    modal("Open job result?",node("h3",name,"projectName"),
      node("p","Open the last successful result from this session and connect its Bronze copies."),
      node("p","Opening replaces the current workspace and disconnects file autosave. Save any edits first."),input);
    confirm("Open result","confirmResult",async event=>{
      const request=host.open(event);
      event.currentTarget.disabled=true;
      const text=await request;
      if (!input.isConnected) return;
      if (!text) throw Error("Could not connect the saved files. Check the result folder and try again.");
      const spec=parseRecipe(text);
      const sources=spec.inputs.map(({name,format},i)=>{
        const file=input.files[i];
        if (file?.name!==name+"."+format) throw Error("A result file is missing or has changed.");
        return {name,file,format};
      });
      await install({name:spec.name,sources,schemas:spec.schemas,views:spec.views,annotations:spec.annotations,jobs:spec.jobs},
        {replace:true,expected:spec.inputs,workspace:spec.workspace});
    });
  }
  window.addEventListener("jobStep",e=>{
    if (running) note.textContent=e.detail+"…";
  });
  update();
  return {name,mode,design,plan,note,open,review,add,get runs(){return records;}};
}
