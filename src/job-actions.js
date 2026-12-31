import {$,action,button,dismiss,field,modal,node,problem} from "./ui.js";
import {types,taskStatus} from "./job-graph.js";
import {keyOf} from "./project.js";
import {readJobs} from "./job-model.js";

function reviewTable(labels,rows) {
  const table=node("table");
  const head=table.createTHead().insertRow(), body=table.createTBody();
  for (const name of labels) {
    const th=node("th",name);
    th.scope="col";
    head.append(th);
  }
  for (const values of rows) {
    const tr=body.insertRow();
    for (const [i,value] of values.entries()) {
      const td=tr.insertCell();
      td.dataset.label=labels[i];
      td.append(value);
    }
  }
  const region=node("div",null,"jobReview");
  region.tabIndex=0;
  region.append(table);
  return region;
}

export function compareRuns(original,record,verify) {
  const rows=original.tasks.map((task,i)=>{
    const next=record.tasks[i];
    const match=next && next.name===task.name && next.kind===task.kind && next.output===task.output;
    return [task.name,taskStatus(task),match?taskStatus(next):"Unavailable"];
  });
  modal("Compare runs",node("p","Original · "+new Date(original.startedAt).toLocaleString()),
    node("p","Partial repair · "+new Date(record.startedAt).toLocaleString()),
    reviewTable(["Task","Original","Repair"],rows),
    node("p",record.workflowId?"Reused and disabled tasks did not run during this repair. Run now evaluates all enabled tasks.":
      "Reused tasks skipped validation in this attempt. "+(verify?"Choose "+verify:"Open the project")+" to verify all SQL.","jobHint"));
  action("Done",dismiss,"accent");
}

export async function reviewRepair(run,original,review=true) {
  try {
    const plan=await run(original,review);
    if (!plan) return;
    if (!plan.eligible) {
      modal("Full SQL run required",node("p",plan.reason),
        node("p","Run every saved SQL task, check and dashboard against the current workspace. Python and dbt stay separate.","jobHint"));
      action("Cancel",dismiss);
      action("Run full SQL",()=>{dismiss();return run();},"accent");
      return;
    }
    const rerun=new Set(plan.rerun);
    const rows=plan.tasks.map(t=>[t.name,types[t.kind],rerun.has(t.id)?
      node("strong","Run again","jobAgain"):"Reuse"]);
    modal("Repair run",node("p",plan.rerun.length+" to rerun · "+plan.reuse.length+" to reuse","jobSummary"),
      node("p","Use current saved SQL for failed, blocked or changed tasks and their dependents. Datavibes checks your files again before starting."),
      reviewTable(["Task","Type","Action"],rows),
      node("p","This creates a partial run. Only tasks marked Reuse skip validation. Python and dbt stay separate.","jobHint"));
    action("Cancel",dismiss);
    action("Repair run",()=>{dismiss();return reviewRepair(run,original,false);},"accent");
  } catch (error) { problem(error); }
}

export function editTask(state,{view,check,taskInputs,install,saved}) {
  const target=view && keyOf(view);
  const sql=node("textarea");
  sql.spellcheck=false;
  sql.value=(view || check).sql;
  const box=node("div",null,"jobEdit");
  const list=node("p",null,"jobSources");
  list.setAttribute("role","status");
  sql.oninput=()=>{$("error").hidden=true;list.textContent="Check dependencies to see which tables this SQL reads.";};
  const inspect=button("Check dependencies",async()=>{
    try {
      $("error").hidden=true;
      const names=await taskInputs(sql.value,target);
      list.textContent="Depends on · "+(names.join(", ") || "No tables");
    } catch (error) { problem(error); }
    finally { inspect.focus({preventScroll:true}); }
  });
  box.append(node("strong",target || check.name),
    node("p",view?"Change the tables in your SQL to update dependencies. Saving replaces the view in this workspace only. Source files and dbt code stay unchanged.":
      "Save a query that returns one Boolean. Run the job to evaluate it.",
      "jobHint"),field(view?"View SQL":"Check SQL",sql),inspect,list);
  modal("Edit task",box);
  action("Cancel",dismiss);
  action("Save task",async()=>{
    if (!sql.value.trim() || sql.value.length>16000) throw Error("Enter a SQL statement up to 16,000 characters.");
    if (view) {
      const views=state.project.views.map(item=>item===view?{...item,sql:sql.value}:item);
      if (!await install({...state.project,views},{focus:target,validate:true,fromJob:true})) return;
    } else {
      await taskInputs(sql.value);
      const jobs=state.project.jobs;
      const checks=jobs.checks.map(item=>item===check?{...item,sql:sql.value}:item);
      readJobs({...jobs,checks});
      state.project.jobs={...jobs,checks};
      dismiss();
    }
    saved();
  },"accent");
  sql.focus();
}
