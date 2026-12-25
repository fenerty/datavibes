import {$,action,button,dismiss,modal,node,picker,problem} from "./ui.js";
import {addRun,readHistory} from "./job-model.js";
import {parseRecipe} from "./project.js";
import {originalId} from "./job-session.js";

// Present only in the launcher. The fixed job is independent of any project
// or history the user may open in this workspace.
export function localRun(host,{install,lock,unlock}) {
  const {name,folder,steps,definitions,inputs,runs}=host.info;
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
    for (const [kind,text] of [["dbt build","Models and tests · DuckDB in memory"],["SQL","Check tables, expectations and dashboards"]]) {
      const item=node("li");
      item.append(node("strong",kind),node("span",text));
      list.append(item);
    }
    return list;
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
    inventory.append(node("summary","Job files"),node("pre",
      ["Definitions",...definitions,...(inputs.length?["","Inputs",...inputs]:[])].join("\n"),"readout"));
    modal("Run local job?",node("h3",name,"projectName"),plan(),
      node("p","This uses the latest inputs in "+folder+" and the reviewed files on disk. Edits in this window stay separate."),
      node("p","Python and dbt run with your account’s file and network access. Only run code you trust."),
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
    const input=picker(".csv,.parquet",true);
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
      await install({name:spec.name,sources,views:spec.views,annotations:spec.annotations,jobs:spec.jobs},
        {replace:true,expected:spec.inputs,workspace:spec.workspace});
    });
  }
  window.addEventListener("jobStep",e=>{
    if (running) note.textContent=e.detail+"…";
  });
  update();
  return {name,plan,note,open,review,add,get runs(){return records;}};
}
