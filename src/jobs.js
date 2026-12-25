import { $, action, button, dismiss, modal, node, select } from "./ui.js";
import { keyOf, queryOf } from "./project.js";

const types = {
  python:"Python", dbt:"dbt", sql:"SQL", test:"dbt test",
  check:"SQL check", quality:"Quality", dashboard:"Dashboard"
};
const statuses = {succeeded:"Succeeded",failed:"Failed",skipped:"Skipped"};
const stamp = new Intl.DateTimeFormat(undefined,{
  month:"short",day:"numeric",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"
});

function duration(ms) {
  if (ms<1000) return ms+" ms";
  if (ms<60000) return +(ms/1000).toFixed(2)+" s";
  return Math.floor(ms/60000)+" min "+Math.floor(ms/1000%60)+" s";
}

function row(cls,...children) {
  const div=node("div",null,cls);
  div.append(...children);
  return div;
}

function icon(path) {
  const create=tag=>document.createElementNS("http://www.w3.org/2000/svg",tag);
  const svg=create("svg"), line=create("path");
  svg.setAttribute("viewBox","0 0 20 20");
  svg.setAttribute("aria-hidden","true");
  line.setAttribute("d",path);
  svg.append(line);
  return svg;
}

function status(value) {
  const mark=node("span",statuses[value],"jobState "+value);
  const path={succeeded:"M6 10l3 3 5-6",failed:"M7 7l6 6m0-6-6 6",skipped:"M7 10h6"};
  mark.prepend(icon("M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0"+path[value]));
  return mark;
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
function table(cls,title,headings,items,selected,values,change) {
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
    const pick=button(item.name,()=>{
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

function help() {
  const instructions=node("div",null,"jobHelp");
  const example=cmd=>node("pre","node cli/datavibes.cjs "+cmd,"readout");
  instructions.append(
    node("p","Try the four-order example from a datavibes checkout. Use a terminal with Python, DuckDB and dbt-duckdb installed. Replace DIR with a new project directory."),
    example("init DIR --example jobs"),
    node("h3","Run from Jobs"),
    node("p","After reviewing the code, launch a dedicated local window. It opens on Jobs. Choose Run job there to run Python, dbt and SQL together. Each success saves a project and its Bronze files under runs/."),
    example("launch DIR --trust"),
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

export function createJobs(state,{local,run,load,openQuery,choose,stop}) {
  const body=$("jobsBody");
  let selected,selectedTask,newest,filter="",result="",locked=false;
  let start,controls,list,details;

  function reset() {
    selected=selectedTask=newest=undefined;
    filter=result="";
    body.replaceChildren();
    start=controls=list=details=null;
  }

  function busy(active) {
    locked=active;
    if (!start || $("jobs").hidden) return;
    start.disabled=active && !stop;
    start.textContent=active?"Stop run":local?"Run job":"Run now";
    start.prepend(icon(active?"M5 5h10v10H5z":"M6 3l10 7-10 7z"));
    start.classList.toggle("jobStop",active);
    controls.inert=list.inert=details.inert=active;
    list.setAttribute("aria-busy",String(active));
    if (local && list.querySelector(".jobHint")) list.querySelector(".jobHint").hidden=active;
  }

  function inspect(task,container) {
    const {output,kind,dependsOn=[]}=task;
    const catalog=new Map(state.catalog.map(t=>[keyOf(t),t]));
    const link=key=>catalog.has(key)
      ? button(key,()=>choose(key),"jobLink jobKey")
      : node("span",key+" · Outside this catalog","jobMissing");
    const fields=node("dl");
    function field(name,...values) {
      const value=node("dd");
      value.append(...values);
      fields.append(node("dt",name),value);
    }
    const bronze=output?.startsWith("bronze.");
    if (task.status) field("Type",types[kind]);
    if (output) field(kind==="sql" && bronze?"Input":"Output",link(output));
    const inputs=dependsOn.map(link);
    if (task.moreDependencies) inputs.push(node("span",task.moreDependencies+" more inputs omitted","jobHint"));
    if (inputs.length) field("Depends on",...inputs);
    container.replaceChildren(node("h3",task.status?"Task details":"View details"),node("strong",task.name));
    if (task.status) container.append(status(task.status));
    container.append(fields);
    container.scrollTop=0;
    if (task.detail) container.append(node("p",task.detail,task.status==="failed"?"jobFailure":"jobHint"));

    // A history file contains no SQL. Resolve links only against the current
    // workspace and always open an editable draft, never an automatic query.
    const check=["test","check"].includes(kind) && state.project.jobs?.checks.find(c=>c.name===task.name);
    const view=["sql","dbt","test"].includes(kind) && state.project.views.find(t=>keyOf(t)===output);
    const input=bronze && catalog.get(output);
    if (!local && (kind==="python" || kind==="dbt" && !view)) {
      container.append(node("p",kind==="python"?
        "Run the trusted script from the local CLI to refresh this input.":
        "Import compiled models from the local CLI to update this project.","jobHint"));
    }
    if (local && output && !catalog.has(output)) container.append(node("p",
      "Open a successful result to inspect its tables and SQL.","jobHint"));
    if (view || check || input) {
      const draft=view ? {target:output,title:"Edit "+output,name:view.name,layer:view.layer,sql:view.sql}
        : input ? {target:output,title:"Query "+output,layer:"silver",sql:queryOf(input)}
        : {title:"Check "+check.name,sql:check.sql};
      const edit=button("Open in SQL editor",()=>openQuery(draft),"jobLink");
      const title=node("strong",view?"Current view SQL":input?"Preview query":"Current check SQL");
      const code=node("pre",draft.sql);
      code.tabIndex=0;
      container.append(row("jobLine jobSql",title,edit),code);
    } else if (!bronze && (kind==="sql" || kind==="check" || kind==="test")) {
      container.append(node("p","This SQL definition is unavailable in the open workspace.","jobHint"));
    }
  }

  function tasks(record) {
    details.replaceChildren();
    const tasks=record ? record.tasks : state.catalog.filter(t=>t.layer!=="bronze")
      .map(t=>({name:keyOf(t),kind:"sql",output:keyOf(t),dependsOn:t.depends}));
    if (!tasks.length) return;
    const title=node("h3",record?"Tasks":"Saved views");
    title.append(node("span",tasks.length,"catalogCount"));
    const caption=node("span",record ? record.name+" · "+stamp.format(record.startedAt) : "Current workspace","jobHint");
    const head=row("jobLine jobTaskHeading",title,caption);
    if (record) head.append(copyId(record.id));
    const inspector=node("section",null,"jobInspector");
    inspector.setAttribute("aria-label",record?"Task details":"View details");
    const pick=task=>{
      selectedTask=task;
      inspect(task,inspector);
    };
    if (!tasks.includes(selectedTask)) selectedTask=tasks.find(t=>t.status==="failed")
      || tasks.find(t=>t.kind==="dbt" && t.output)
      || tasks.find(t=>t.kind==="sql" && t.output && !t.output.startsWith("bronze.")) || tasks[0];
    const longest=Math.max(1,...tasks.map(t=>t.durationMs || 0));
    const headings=record?["Task name","Type","Status","Duration"]:["Name","Depends on"];
    const grid=table("jobTasks",record?"Tasks":"Saved views",headings,tasks,selectedTask,t=>{
      if (!record) return [t.dependsOn?.join(", ") || "—"];
      const bar=node("span",null,"jobBar "+t.status);
      bar.style.width=t.durationMs/longest*100+"%";
      const track=row("jobTrack",bar);
      track.title="Relative to the longest task in this run";
      const time=t.status==="skipped"?"—":duration(t.durationMs);
      return [types[t.kind],status(t.status),row("jobTime",track,time)];
    },pick);
    pick(selectedTask);
    const breakdown=row("jobBreakdown",head,grid);
    if (record?.omitted) breakdown.append(node("p",record.omitted+" additional tasks omitted from history.","jobHint"));
    details.append(row("jobSplit",breakdown,inspector));
    const active=grid.querySelector("[aria-current]");
    if (active && active.getBoundingClientRect().bottom>grid.getBoundingClientRect().bottom)
      grid.scrollTop=active.getBoundingClientRect().top-grid.getBoundingClientRect().top-grid.clientHeight/2;
  }

  function render() {
    const runs=local?.runs || state.project.jobs?.runs || [];
    const header=node("h3","Runs");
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
          "Import files to start a workspace or open the history of a local CLI project."),
        node("p","You can also review a datavibes.runs.json file from the local CLI.","jobHint"));
      list.replaceChildren(empty);
      tasks();
      return;
    }
    const search=node("input");
    search.type="search";
    search.placeholder="Find a run, task or table";
    search.autocomplete="off";
    search.setAttribute("aria-label",search.placeholder);
    search.value=filter;
    const field=row("jobSearch",icon("M14 8.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0M13 13l5 5"),search);
    const stateFilter=select([["","All statuses"],["failed","Failed"],["succeeded","Succeeded"]],result);
    stateFilter.setAttribute("aria-label","Run status");
    const count=node("span",null,"catalogCount");
    header.append(count);
    const rows=node("div");
    list.replaceChildren(row("jobLine jobFilters",header,field,stateFilter),rows);
    function draw() {
      const query=filter.trim().toLowerCase();
      const matches=value=>value?.toLowerCase().includes(query);
      const matchingTask=t=>matches(t.name) || matches(t.output) || t.dependsOn?.some(matches);
      const items=runs.filter(r=>(!result || r.status===result) &&
        (matches(r.name) || matches(r.id) || matches(types[r.kind]) || r.tasks.some(matchingTask)));
      count.textContent=items.length;
      if (!items.includes(selected)) selected=items[0];
      function inspectRun(record) {
        selected=record;
        if (query) selectedTask=record.tasks.find(matchingTask);
        tasks(record);
      }
      if (!items.length) rows.replaceChildren(node("p","No matching runs. Change your search or status filter.","jobHint"));
      else rows.replaceChildren(table("jobRuns","Runs",["Run name","Type","Start time","Duration","Trigger","Status","Tasks"],
        items,selected,r=>[r.kind==="dbt" && r.trigger==="Workspace"?"Local job":types[r.kind],stamp.format(r.startedAt),duration(r.durationMs),r.trigger,status(r.status),String(r.tasks.length+(r.omitted || 0))],
        inspectRun));
      if (selected) inspectRun(selected);
      else details.replaceChildren();
    }
    search.oninput=()=>{filter=search.value;draw();};
    stateFilter.onchange=()=>{result=stateFilter.value;draw();};
    draw();
  }

  function show() {
    const focused=document.activeElement?.id;
    const latest=(local?.runs || state.project.jobs?.runs)?.[0]?.id;
    if (latest!==newest) {
      newest=latest;
      selected=selectedTask=undefined;
      filter=result="";
    }
    const open=button("Open history",()=>load());
    open.id="openHistory";
    open.prepend(icon("M10 13V2m-4 4 4-4 4 4M3 12v5h14v-5"));
    start=button("Run now",()=>locked?stop?.():local?local.review():run(),"jobPrimary");
    start.id="runNow";
    start.hidden=!local && !state.catalog.length;
    const name=local?.name || state.project.name || (state.project.demo?"Cycling example":"Local workspace");
    const title=row("jobLine jobTitle",node("h2","Jobs"),node("span",name));
    controls=local ? row("jobLine",local.open) : row("jobLine",button("Python and dbt",help,"jobLink"),open);
    if (local && state.catalog.length) controls.prepend(button("Check workspace",run,"jobLink"));
    const top=row("jobLine jobHead",title,controls,start);
    const note=node("p",(state.catalog.length?"Run now scans your tables, tests the data and validates dashboards.":
      "Import files to run checks in this workspace.")+" Python tasks and dbt imports run in your terminal.","jobHint");
    list=node("section",null,"jobList");
    details=node("section",null,"jobDetails");
    body.replaceChildren(top,local?.note || note,list,details);
    render();
    busy(locked);
    if (focused===start.id || focused===open.id) $(focused).focus({preventScroll:true});
  }
  return {show,busy,reset};
}
