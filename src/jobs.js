import {relationKind} from "./schemas.js";
import {workflowOutcome} from "./workflow-outcome.js";
import {workflowSession} from "./workflow-session.js";
import {newWorkflow,taskDesign,reviewWorkflow,editJobName,confirmDelete} from "./workflow-editor.js";
import {attemptHistory} from "./job-attempts.js";
import {matrixTime,runMatrix,taskTiming} from "./run-matrix.js";
import { $, problem, action, button, dismiss, modal, node, select } from "./ui.js";
import { keyOf, queryOf } from "./project.js";

import {jobGraph,types,taskType,duration,icon,status,taskStatus,truth,wasReused} from "./job-graph.js";
import {reviewRepair,compareRuns,editTask} from "./job-actions.js";
import {originalId} from "./job-session.js";
import {qualityTarget} from "./job-repair.js";

const stamp = new Intl.DateTimeFormat(undefined,{
  month:"short",day:"numeric",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"
});

function row(cls,...children) {
  const div=node("div",null,cls);
  div.append(...children);
  return div;
}

// Successful repairs are useful evidence about the tasks rerun, never
// proof of a complete pass. Preserve the original execution log as-is.
const partial=r=>r.workflowId?!!(r.repairOf || r.selected):originalId(r) || r.name==="Stopped repair · Partial" ||
  (r.status==="succeeded" && r.tasks.some(t=>t.status==="skipped"));
const runStatus=r=>r.workflowId && r.tasks.some(t=>workflowOutcome(t)==="canceled")?"canceled":
  r.status==="succeeded" && partial(r)?"partial":r.status;

function taskCounts(record) {
  const counts={succeeded:0,failed:0,canceled:0,excluded:0,upstreamFailed:0,disabled:0,notSelected:0,reused:0,skipped:0};
  for (const task of record.tasks) counts[wasReused(task)?"reused":workflowOutcome(task)]++;
  return Object.entries(counts).filter(([,n])=>n).map(([label,n])=>n+" "+(label==="upstreamFailed"?"upstream failed":label==="notSelected"?"not selected":label)).join(" · ");
}

function copyId(id) {
  const copy=button("Copy run ID",async()=>{
    try {
      await navigator.clipboard.writeText(id);
      copy.textContent="Copied";
      setTimeout(()=>{copy.textContent="Copy run ID";},1600);
    } catch {
      if (!copy.isConnected || $("dialog").open) return;
      const value=node("input");
      value.value=id;
      value.readOnly=true;
      value.setAttribute("aria-label","Run ID");
      modal("Copy run ID",value);
      action("Done",dismiss,"accent");
      value.select();
    }
  },"jobLink");
  copy.setAttribute("aria-live","polite");
  copy.title=id;
  return copy;
}

// Buttons keep every table row keyboard-operable. Preserve focus on the
// selected name while updating only the corresponding inspector.
function table(cls,title,headings,items,selected,values,change,label=t=>t.name) {
  const table=node("table");
  table.setAttribute("aria-label",title);
  const head=table.createTHead().insertRow();
  for (const label of headings) {
    const th=node("th",label);
    th.scope="col";
    head.append(th);
  }
  const body=table.createTBody();
  let current;
  for (const item of items) {
    const tr=body.insertRow();
    const pick=button(label(item),()=>{
      current?.removeAttribute("aria-current");
      current=pick;
      pick.setAttribute("aria-current","true");
      change(item);
    },"jobLink");
    if (item===selected) {
      current=pick;
      pick.setAttribute("aria-current","true");
    }
    tr.onclick=event=>{
      if (!event.target.closest("button") && !window.getSelection()?.toString()) pick.click();
    };
    for (const value of [pick,...values(item)]) tr.insertCell().append(value);
  }
  return row("jobGrid "+cls,table);
}

// In a stacked layout the inspector can sit several screens below the
// activated task. Move focus only on activation, never during rendering.
function revealTask(inspector,origin,back){
  if(!origin || !inspector.isConnected) return;
  const top=inspector.getBoundingClientRect().top;
  if(top===inspector.previousElementSibling.getBoundingClientRect().top && top>=0 && top<innerHeight-130) return;
  inspector.prepend(button(back,()=>{
    origin.scrollIntoView({block:"center",inline:"nearest"});
    origin.focus({preventScroll:true});
  },"jobLink jobBack"));
  inspector.focus({preventScroll:true});
  inspector.scrollIntoView({block:"start"});
}

function help() {
  const instructions=node("div",null,"jobHelp");
  const example=cmd=>node("pre","node cli/datavibes.cjs "+cmd,"readout");
  instructions.append(
    node("p","Try the four-order example from a datavibes checkout. Use a terminal with Python, DuckDB and dbt-duckdb installed. Replace DIR with a new project directory."),
    example("init DIR --example jobs"),
    node("h3","Run from Jobs"),
    node("p","After reviewing the code, launch a dedicated local window. It opens on Jobs. Choose Run job there to run Python, dbt and SQL together. Each success saves a project and its Bronze files under runs/."),
    example("launch DIR --trust"),
    node("h3","Use a single native stage"),
    node("p","For Python only, start with a new folder and review prepare.py and the two manifests before launching. For dbt only, use the dbt-job example with an existing data/orders.parquet file from the order lab."),
    example("init NEW_DIR --example python-job"),
    node("h3","Or run each step separately"),
    node("p","Review prepare.py and the dbt project first. They run with your permissions, including file and network access. The script creates one Parquet input."),
    example("python DIR --file prepare.py --table bronze.orders --format parquet --trust"),
    node("h3","dbt import"),
    node("p","In DIR, calculate and test order totals."),
    node("pre","dbt build --profiles-dir .","readout"),
    node("p","Return to the checkout to import the compiled SQL."),
    example("dbt DIR --target target --file dbt.json"),
    node("h3","Review the results"),
    example("run DIR"),
    node("p","Use Project → Open project and reconnect data/python/orders.parquet. For run details alone, choose Open history and select datavibes.runs.json.")
  );
  modal("Python and dbt",instructions);
  action("Done",dismiss,"accent");
}

export function createJobs(state,{local,openSource,snapshot,identity,runBatch,run,load,openQuery,openQuality,choose,stop,taskInputs,install,changed,draftChanged,
  showPanel,rememberJob,importFiles}) {
  const body=$("jobsBody");
  let selected,selectedTask,newest,filter="",result="",locked=false;
  let start,controls,list,details,graph=false;
  const flow=workflowSession(state,{snapshot,identity,runBatch,changed});
  let currentId,activeTask,graphMode=true,tasksMode=false,matrix=false,nav,progress;
  const current=()=>flow.all().find(j=>j.id===currentId);
  const records=()=>local?.runs || state.project.jobs?.runs || [];
  const history=()=>records().filter(r=>local || (current()?r.workflowId===currentId:!flow.all().some(j=>j.id===r.workflowId)));
  const guard=fn=>async()=>{try{await fn();}catch(e){problem(e);}};
  const visible=()=>!$("jobs").hidden && $("homePanel").hidden;
  let sourceRequest=0;
  async function withSources(callback){
    const origin=state.project,parent=start,request=++sourceRequest;
    const sources=await flow.sources();
    if(request===sourceRequest && !locked && !hasEdits() && origin===state.project &&
       parent===start && visible() && !$("dialog").open) callback(sources);
  }
  function switchJob(id,edit=false,task){
    currentId=id;tasksMode=edit;activeTask=task;
    selected=selectedTask=newest=undefined;
    graph=false;matrix=!!current();filter=result="";
    if (!visible()) showPanel("jobs");
    else show(true);
  }
  function saveJob(item,id){
    const all=flow.all();
    flow.save(all.some(j=>j.id===item.id)?all.map(j=>j.id===item.id?item:j):[...all,item]);
    switchJob(item.id,true,id);
  }
  function hasEdits(){return !!details?.querySelector(".wfDirty");}
  // A task draft can outlive the visible Jobs panel. Navigation must not
  // replace it or jump straight to executing the job.
  function ready() {
    if (locked || local) return false;
    if (!hasEdits()) return true;
    showPanel("jobs");
    problem(Error("Save or cancel the current task edits before switching jobs."));
    focusDraft();
    return false;
  }
  function open(id) {
    if (!ready() || !flow.all().some(j=>j.id===id)) return;
    switchJob(id,true);
    nav.querySelector("[aria-pressed=true]")?.focus();
  }
  const create=guard(()=>{
    if (!ready()) return;
    if (!visible()) showPanel("jobs");
    if (flow.all().length>=12) throw Error("This project already has 12 jobs.");
    return withSources(sources=>{
      // Home and New are now hidden. Give the dialog a live return target.
      $("createJob").focus({preventScroll:true});
      if (sources.length) return newWorkflow(sources,saveJob);
      modal("Create job",node("p","Choose a source for the first task. Import a file, save a SQL query or add SQL to a notebook in this project."));
      action("SQL editor",()=>{dismiss();showPanel("editor");});
      action("Import files",()=>{dismiss();importFiles();},"accent").focus();
    });
  });
  function openRun(id,index){
    if(hasEdits()) return;
    const record=records().find(r=>r.id===id);
    if(!record) return;
    currentId=local?undefined:record.workflowId;
    tasksMode=matrix=graph=false;filter=result="";
    selected=record;selectedTask=record.tasks[index];newest=history()[0]?.id;
    show();
    details.querySelector(".jobInspector")?.focus();
  }
  function runSaved(record,chooseTasks=false){
    const job=current();
    return withSources(sources=>reviewWorkflow(job,sources,record && flow.repair(job,record),async (values,selection)=>{
      try{
        const row=await flow.run(job,values,record,(task,n,waiting)=>{
          progress.textContent=task.name+" · "+(waiting?"Waiting for retry "+(n-1):n>1?"Retry "+(n-1):"Attempt 1");
        },selection);
        if(row) switchJob(job.id);
      }catch(error){
        problem(error);
        const notice=$("notice");
        if(!notice.hidden){
          notice.tabIndex=-1;
          notice.focus();
        }
      }
    },id=>switchJob(job.id,true,id),chooseTasks));
  }
  const runName=record=>originalId(record)?"Repair run":record.name;
  const verify=local?"Check workspace":"Run now";

  function reset() {
    flow.reset();
    currentId=activeTask=undefined;
    tasksMode=matrix=graph=false;
    selected=selectedTask=newest=undefined;
    filter=result="";
    body.replaceChildren();
    start=controls=list=details=null;
    draftChanged();
  }

  function busy(active) {
    locked=active;
    if (!start || $("jobs").hidden) return;
    start.disabled=active?!stop:hasEdits();
    start.textContent=active?"Stop run":local?"Run job":"Run now";
    start.prepend(icon(active?"M5 5h10v10H5z":"M6 3l10 7-10 7z"));
    start.classList.toggle("jobStop",active);
    controls.inert=list.inert=details.inert=active;
    nav.inert=active;
    const picker=body.querySelector('.jobTitle select');
    if(picker) picker.disabled=active || start.disabled;
    const settings=body.querySelector(".wfSettings");
    if(settings){
      settings.hidden=active;
      settings.disabled=start.disabled;
    }
    progress.hidden=!active;
    if(!active) progress.textContent="";
    list.setAttribute("aria-busy",String(active));
    if (local && list.querySelector(".jobHint")) list.querySelector(".jobHint").hidden=active;
  }

  function inspect(task,container,items,jump) {
    const {output,kind,dependsOn=[]}=task;
    const catalog=new Map(state.catalog.map(t=>[keyOf(t),t]));
    const link=key=>catalog.has(key)
      ? button(key,()=>choose(key),"jobLink jobKey")
      : node("span",local?key:key+" · Outside this catalog","jobMissing");
    const fields=node("dl");
    function field(name,...values) {
      const value=node("dd");
      value.append(...values);
      fields.append(node("dt",name),value);
    }
    const isInput=catalog.has(output) && relationKind(catalog.get(output))==="table";
    if (task.status) {
      field("Type",taskType(task));
      if(matrix || task.attemptLog || task.startedAt!==undefined){
        const {start,elapsed}=taskTiming(task);
        field("Task start",start);
        if(elapsed) field("Duration",elapsed);
      }
    }
    if(task.branch) field("Branch",truth(task.branch.outcome));
    // A completed scan often names the same table as both its declared
    // target and an observed read. Give each table a single focus target.
    const reads=new Set(task.reads);
    const scanned=kind==="sql" && output && reads.delete(output);
    if (output) field(scanned?"Scanned":kind==="sql" && isInput?"Input":"Output",link(output));
    const inputs=dependsOn.filter(key=>!reads.has(key)).map(link);
    if (task.moreDependencies) inputs.push(node("span",task.moreDependencies+" more inputs omitted","jobHint"));
    if (inputs.length) field("Depends on",...inputs);
    if(task.revision){
      const revision=node("code",task.revision.slice(0,12));
      revision.title=task.revision;
      field("Revision",revision);
    }
    if(task.attempts && !task.attemptLog)
      field("Attempts",task.attempts>1?task.attempts+" · Details not recorded":String(task.attempts));
    if(reads.size || task.moreReads) field("Run references",...[...reads].map(link),...(task.moreReads?[task.moreReads+" more omitted"]:[]));
    if(task.after?.length) field("Upstream",...task.after.map(id=>{
      const t=items.find(x=>x.taskId===id);
      return t?button(t.name,()=>jump(t),"jobLink"):"Task omitted";
    }));
    const downstream=task.taskId?items.filter(t=>t.after?.includes(task.taskId)):output && items.filter(t=>t.output===output).length===1 &&
      items.filter(t=>t.dependsOn?.includes(output));
    if (downstream?.length) field("Downstream",...downstream.map(t=>button((t.branch && t.branch.taskId===task.taskId?truth(t.branch.outcome)+" · ":"")+t.name,()=>jump(t),"jobLink jobKey")));
    container.replaceChildren(node("h3",task.status?"Task details":"View details"),node("strong",task.name));
    if (task.status) container.append(taskStatus(task));
    if(task.attemptLog) container.append(attemptHistory(task));
    container.append(fields);
    container.scrollTop=0;
    if (task.detail && !(task.attemptLog && workflowOutcome(task)==="canceled")) container.append(node("p",task.detail,workflowOutcome(task)==="failed"?"jobFailure":"jobHint"));

    // History supplies labels only. Resolve actions against saved definitions
    // and require an explicit user gesture before querying any current view.
    if(task.taskId){
      const job=current(),saved=job?.tasks.find(t=>t.id===task.taskId);
      if(saved){
        container.append(button("Edit task",()=>switchJob(job.id,true,saved.id)));
        if(saved.revision!==task.revision) container.append(node("p","The saved task uses a different revision.","jobHint"));
        if(saved.kind==="quality") container.append(button("View quality",()=>openQuality(saved.target),"jobLink"));
      }else container.append(node("p","The saved task is unavailable.","jobHint"));
      return;
    }
    if(kind==="nativeTest"){
      container.append(node("p","History reports a test from a dbt build. Imported records are unverified. A workspace check runs only SQL.","jobHint"));
      return;
    }
    if(kind==="test" && output) container.append(node("p",
      "DuckDB checked the compiled test SQL against local data. This step does not run dbt.","jobHint"));
    const check=["check","test"].includes(kind) && state.project.jobs?.checks.find(c=>c.name===task.name);
    const view=["sql","dbt","test"].includes(kind) && state.project.views.find(t=>keyOf(t)===output);
    const input=isInput && catalog.get(output);
    if (!local && (kind==="python" || kind==="dbt" && !view && output)) {
      container.append(node("p",kind==="python"?
        "Refresh this input in the trusted Jobs window or with the Python command.":
        "Import compiled models from the local CLI to update this project.","jobHint"));
    }
    if (local && output && !catalog.has(output)) container.append(node("p",
      "Open a successful result to inspect its tables and SQL.","jobHint"));
    const actions=row("jobLine jobRowActions");
    if (kind==="quality" && task.status==="failed") {
      const target=qualityTarget(task,state.project.annotations || []);
      if (target && catalog.has(target.table)) {
        const {table,column,expectations}=target;
        const failed=state.quality.find(r=>!r.passed && r.table===table && r.column===column);
        const rule=failed?.type ?? (expectations.length===1?expectations[0].type:undefined);
        const show=button("View quality",()=>openQuality(table,column,rule));
        show.title="Review current expectations for "+task.name;
        actions.append(show);
      } else container.append(node("p","This expectation is unavailable in the open workspace.","jobHint"));
    }
    const exceptions=kind==="test"?output:kind==="check" && dependsOn.length===1 && !task.moreDependencies?dependsOn[0]:null;
    if (exceptions?.endsWith("_exceptions") && catalog.has(exceptions)) {
      const t=catalog.get(exceptions);
      const show=button("View exceptions",()=>openQuery({title:"Query "+exceptions,target:exceptions,
        sql:queryOf(t),layer:t.layer},true));
      show.title="Query the current "+exceptions+" view";
      actions.append(show);
    }
    if (view || check) actions.append(button("Edit task",()=>editTask(state,{view,check,taskInputs,install,
      saved(){
        changed();
        show();
        const selected=details.querySelector("[aria-current]");
        selected?.focus({preventScroll:true});
        const feedback=node("p","Task saved. Run to check the new SQL.","jobHint");
        feedback.setAttribute("role","status");
        details.querySelector(".jobRowActions")?.after(feedback);
      }
    })));
    if (actions.childElementCount) container.append(actions);
    if (view || check || input) {
      const draft=view ? {target:output,title:"Edit "+output,name:view.name,layer:view.layer,sql:view.sql}
        : input ? {target:output,title:"Query "+output,layer:"silver",sql:queryOf(input)}
        : {title:"Check "+check.name,sql:check.sql};
      const edit=button("Open in SQL editor",()=>openQuery(draft),"jobLink");
      const title=node("strong",view?"Current view SQL":input?"Preview query":"Current check SQL");
      const code=node("pre",draft.sql);
      code.tabIndex=0;
      container.append(row("jobLine jobSql",title,edit),code);
    } else if (!(local && output && !catalog.has(output)) && !isInput && (kind==="sql" && output || kind==="check" || kind==="test")) {
      container.append(node("p","This SQL definition is unavailable in the open workspace.","jobHint"));
    }
  }

  function renderTasks(record) {
    details.replaceChildren();
    const inputs=new Set(state.catalog.filter(t=>relationKind(t)==="table").map(keyOf));
    const tasks=record ? record.tasks : state.catalog
      .map(t=>({name:keyOf(t),kind:"sql",output:keyOf(t),dependsOn:t.depends}));
    if (!tasks.length) return;
    const title=node("h3",record?"Tasks":"Tables and views");
    title.append(node("span",tasks.length,"catalogCount"));
    const caption=node("span",record?runName(record)+(matrix?" · Run start · "+matrixTime.format(record.startedAt):
      " · "+stamp.format(record.startedAt)):"Current workspace","jobHint");
    const head=row("jobLine jobTaskHeading",title,caption);
    if (record) head.append(copyId(record.id));
    const switches=row("jobLine jobSwitch");
    switches.setAttribute("role","group");
    switches.setAttribute("aria-label","Task display");
    for (const mode of ["List","Graph"]) {
      const item=button(mode,()=>{
        graph=mode==="Graph";
        renderTasks(record);
        details.querySelector(".jobSwitch [aria-pressed=true]").focus({preventScroll:true});
      });
      item.prepend(icon(mode==="List"?"M3 5h1m3 0h10M3 10h1m3 0h10M3 15h1m3 0h10":"M2 8h5v4H2zM13 3h5v4h-5zM13 13h5v4h-5zM7 10h3V5h3m-3 5v5h3"));
      item.setAttribute("aria-pressed",String(graph===(mode==="Graph")));
      switches.append(item);
    }
    const toolbar=row("jobLine jobToolbar",switches);
    const parent=record?.repairOf || originalId(record);
    const original=parent && history().find(r=>r.id===parent && r!==record);
    if (original) toolbar.append(button("Compare runs",()=>compareRuns(original,record,state.catalog.length?verify:null)));
    if(record && !record.selected && runStatus(record)==="failed" && current()) toolbar.append(button("Repair run",guard(()=>runSaved(record)),"jobRepair"));
    if (!record?.workflowId && record?.status==="failed" && record.kind==="sql" && record.trigger==="Workspace" && state.catalog.length)
      toolbar.append(button("Repair run",()=>reviewRepair(run,record),"jobRepair"));
    const inspector=node("section",null,"jobInspector");
    inspector.setAttribute("aria-label",record?"Task details":"View details");
    inspector.tabIndex=-1;
    const jump=task=>{
      selectedTask=task;
      renderTasks(record);
      details.querySelector("[aria-current]")?.focus();
    };
    const pick=task=>{
      selectedTask=task;
      inspect(task,inspector,tasks,jump);
      if(inspector.isConnected) revealTask(inspector,grid.querySelector("[aria-current]"),graph?"Back to graph":"Back to list");
    };
    if (!record) selectedTask=tasks.find(t=>t.output===selectedTask?.output);
    if (!tasks.includes(selectedTask)) selectedTask=tasks.find(t=>t.status==="failed")
      || tasks.find(t=>t.attempts>1)
      || tasks.find(t=>record?.selected?.includes(t.taskId))
      || tasks.find(t=>t.kind==="dbt" && t.output)
      || tasks.find(t=>t.kind==="sql" && t.output && !inputs.has(t.output)) || tasks[0];
    const longest=Math.max(1,...tasks.map(t=>t.durationMs || 0));
    const headings=record?["Task name","Type","Status","Duration"]:["Name","Depends on"];
    const grid=graph?jobGraph(tasks,selectedTask,pick,{inputs}):table("jobTasks",record?"Tasks":"Saved views",headings,tasks,selectedTask,t=>{
      if (!record) return [t.dependsOn?.join(", ") || "—"];
      const bar=node("span",null,"jobBar "+workflowOutcome(t));
      bar.style.width=t.durationMs/longest*100+"%";
      const track=row("jobTrack",bar);
      track.title="Relative to the longest task in this run";
      const time=t.status==="skipped"?"—":duration(t.durationMs);
      return [taskType(t)+(t.branch?" · "+truth(t.branch.outcome):""),taskStatus(t,true),row("jobTime",track,time)];
    },pick);
    pick(selectedTask);
    const breakdown=row("jobBreakdown",head,toolbar);
    if (record) {
      const scope=row("jobLine jobScope",node("span",taskCounts(record)));
      if (record.omitted) scope.append(node("span",record.omitted+" more tasks omitted from history.","jobHint"));
      if (record.selected) scope.append(node("span",record.selected.length+" selected for this run · Repair requires a failed full run.","jobHint"));
      else if (partial(record)) scope.append(node("span",record.workflowId?"Partial repair · Run now evaluates all enabled tasks.":state.catalog.length?
        "Partial run · Choose "+verify+" to verify all SQL.":"Partial run · Open the project to verify all SQL.","jobHint"));
      breakdown.append(scope);
    }
    breakdown.append(grid);
    details.append(row("jobSplit",breakdown,inspector));
    const active=grid.querySelector("[aria-current]");
    if (!graph && active && active.getBoundingClientRect().bottom>grid.getBoundingClientRect().bottom)
      grid.scrollTop=active.getBoundingClientRect().top-grid.getBoundingClientRect().top-grid.clientHeight/2;
  }

  function render() {
    const runs=history();
    const header=node("h3","Runs");
    if(!runs.length && current()){
      list.replaceChildren(node("h3","No runs yet"),node("p","Choose Run now to review this job and enter its inputs.","jobHint"));
      details.replaceChildren();
      return;
    }
    if (!runs.length) {
      if (local) {
        list.replaceChildren(node("h3","Tasks"),local.plan(),node("h3","Runs"),
          node("p","No runs yet. Choose Run job to review the steps and start the first run.","jobHint"));
        details.replaceChildren();
        return;
      }
      const empty=node("div",null,"jobEmpty");
      empty.append(node("h3","No runs yet"),
        node("p",state.catalog.length?
          "Choose Run now to check this workspace, then inspect each task and its dependencies.":
          "Create a job from a saved SQL query or notebook, or import files to check tables and views."),
        node("p","You can also review a datavibes.runs.json file from the local CLI.","jobHint"));
      if (!state.catalog.length) empty.append(button("Import files",()=>importFiles(),"jobPrimary"));
      list.replaceChildren(empty);
      renderTasks();
      return;
    }
    const search=node("input");
    search.type="search";
    search.placeholder="Find a run, task or table";
    search.autocomplete="off";
    search.setAttribute("aria-label",search.placeholder);
    search.value=filter;
    const field=row("jobSearch",icon("M14 8.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0M13 13l5 5"),search);
    const stateFilter=select([["","All statuses"],["failed","Failed"],["canceled","Canceled"],["partial","Partial"],["succeeded","Succeeded"]],result);
    stateFilter.setAttribute("aria-label","Run status");
    const count=node("span",null,"catalogCount");
    header.append(count);
    const rows=node("div");
    const filters=row("jobLine jobFilters",header);
    if (!current() && state.catalog.length) {
      const last=node("span","Last full SQL success in this tab · ","jobHint jobLastFull");
      last.append(state.lastFullSQL?node("time",stamp.format(state.lastFullSQL)):"None");
      filters.append(last);
    }
    const modes=row("jobLine wfSwitch");
    for(const label of ["Table","Matrix"]){
      const toggle=button(label,()=>{matrix=label==="Matrix";render();list.querySelector("[aria-pressed=true]")?.focus();});
      toggle.setAttribute("aria-pressed",String(matrix===(label==="Matrix")));
      modes.append(toggle);
    }
    filters.append(modes,field,stateFilter);
    list.replaceChildren(filters,rows);
    function draw() {
      const query=filter.trim().toLowerCase();
      const matches=value=>value?.toLowerCase().includes(query);
      const matchingTask=t=>matches(t.name) || matches(taskType(t)) || matches(t.output) || t.dependsOn?.some(matches);
      const items=runs.filter(r=>(!result || runStatus(r)===result) &&
        (matches(runName(r)) || matches(r.name) || matches(r.id) || matches(types[r.kind]) || r.tasks.some(matchingTask)));
      count.textContent=items.length;
      if (!items.includes(selected)) selected=items[0];
      function inspectRun(record) {
        selected=record;
        if (query) selectedTask=record.tasks.find(matchingTask);
        renderTasks(record);
      }
      if (!items.length) rows.replaceChildren(node("p","No matching runs. Change your search or status filter.","jobHint"));
      else if(matrix) rows.replaceChildren(runMatrix(items,selected,selectedTask,runStatus,(record,task,origin)=>{
        selectedTask=task;
        selected=record;
        renderTasks(record);
        if(task) revealTask(details.querySelector(".jobInspector"),origin,"Back to matrix");
      }));
      else rows.replaceChildren(table("jobRuns","Runs",["Run name","Type","Start time","Duration","Trigger","Status","Tasks"],
        items,selected,r=>[r.trigger==="Workspace" && r.kind==="dbt"?"Local dbt":types[r.kind],stamp.format(r.startedAt),duration(r.durationMs),r.trigger,status(runStatus(r)),
          r.selected?r.selected.length+" / "+r.tasks.filter(t=>t.taskId).length:String(r.tasks.length+(r.omitted || 0))],
        inspectRun,runName));
      if (selected) inspectRun(selected);
      else details.replaceChildren();
    }
    search.oninput=()=>{filter=search.value;draw();};
    stateFilter.onchange=()=>{result=stateFilter.value;draw();};
    draw();
  }

  function show(replaceTask=false) {
    const discarding=hasEdits();
    if(!replaceTask && discarding) return;
    const focused=document.activeElement?.id;
    const latest=history()[0]?.id;
    const justRan=!!newest && latest!==newest && history()[0]?.trigger==="Workspace";
    if (latest!==newest) {
      if(local) tasksMode=false;
      newest=latest;
      selected=selectedTask=undefined;
      filter=result="";
    }
    const open=button("Open history",()=>load());
    open.id="openHistory";
    open.prepend(icon("M10 13V2m-4 4 4-4 4 4M3 12v5h14v-5"));
    const job=current();
    if (!local) rememberJob(job?.id);
    start=button("Run now",guard(()=>locked?stop?.():local?local.review():job?runSaved():run()),"jobPrimary");
    start.id="runNow";
    start.hidden=!local && !job && !state.catalog.length;
    const name=local?.name || state.project.name || (state.project.demo?"Cycling example":"Local workspace");
    const title=row("jobLine jobTitle",node("h2","Jobs"),node("span",name));
    controls=local ? row("jobLine",local.open) : row("jobLine",button("Python and dbt",help,"jobLink"),open);
    if (local && state.catalog.length) controls.prepend(button("Check workspace",()=>run(),"jobLink"));
    nav=row("jobLine wfNav");
    if(!local){
      const picker=select([["","Workspace validation"],...flow.all().map(j=>[j.id,j.name])],job?.id || "");
      picker.setAttribute("aria-label","Job");
      picker.onchange=()=>switchJob(picker.value);
      const add=button("+ Create job",create);
      add.id="createJob";
      add.disabled=flow.all().length>=12;
      if (state.catalog.length || flow.all().length) title.lastChild.replaceWith(picker);
      controls.prepend(add);
    }
    if(job || local){
      for(const label of ["Runs","Tasks"]){
        const tab=button(label,()=>{tasksMode=label==="Tasks";show();nav.querySelector("[aria-pressed=true]")?.focus();});
        tab.setAttribute("aria-pressed",String(tasksMode===(label==="Tasks")));
        nav.append(tab);
      }
      if(local) nav.append(node("span","Local plan · "+local.mode,"jobHint"));
      else nav.append(node("span",job.tasks.length+(job.tasks.length===1?" task":" tasks"),"jobHint"),
          button("Rename",()=>editJobName(job,saveJob),"jobLink"),
          button("Delete job",()=>confirmDelete("job","Remove “"+job.name+"” from this workspace. Its history remains in the workspace run list.",()=>{
            flow.save(flow.all().filter(j=>j.id!==job.id));switchJob();
          }),"jobLink"));
    }
    progress=node("span",null,"jobHint");
    progress.setAttribute("role","status");
    const top=row("jobLine jobHead",title,controls,progress,start);
    if(job && !local){
      const more=button("",guard(()=>runSaved(null,true)),"jobPrimary wfSettings");
      more.title="Run now with different settings";
      more.setAttribute("aria-label",more.title);
      more.setAttribute("aria-haspopup","dialog");
      more.append(icon("M5 8l5 5 5-5"));
      top.append(row("wfStart",start,more));
    }
    const note=node("p",(state.catalog.length?"Run now scans your tables, tests the data and validates dashboards.":
      "Jobs use saved sources in this project.")+" Use the local Jobs window for Python and dbt.","jobHint");
    list=node("section",null,"jobList");
    details=node("section",null,"jobDetails");
    nav.hidden=!job && !local;
    body.replaceChildren(top,nav,...(job?[]:[local?.note || note]),list,details);
    if(discarding) draftChanged();
    list.hidden=!!(job || local) && tasksMode;
    if(local && tasksMode) local.design(details);
    else if(job && tasksMode){
      const here=details;
      flow.sources().then(sources=>{
        if(here===details) taskDesign(here,job,sources,activeTask,{
          dirty(){
            draftChanged();
            start.disabled=true;
            title.querySelector("select").disabled=true;
            for(const el of body.querySelectorAll(".jobHead button:not(#runNow), .wfNav button")) el.disabled=true;
          },
          graphMode,setGraph:value=>{graphMode=value;},pick:id=>switchJob(job.id,true,id),save:saveJob,openSource});
      }).catch(problem);
    }else render();
    busy(locked);
    if (focused===start.id || focused===open.id) $(focused).focus({preventScroll:true});
    else if (justRan) list.querySelector("[aria-current]")?.focus({preventScroll:true});
  }
  function focusDraft(){
    const input=details?.querySelector(".wfDirty input");
    input?.focus();
    input?.scrollIntoView({block:"center"});
  }
  return {show,busy,reset,hasEdits,focusDraft,create,open,resetEvidence:flow.reset,openRun,openWorkflow:(id,task)=>{if(!hasEdits()) switchJob(id,true,task);}};
}
