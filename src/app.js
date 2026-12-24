import { Session } from "./engine.js";
import { createQueryPlan } from "./query-plan.js";
import { keyOf, examples, demoQueries, queryOf } from "./project.js";
import { $, button, node, grid, paint, measures, chart, modal, dismiss, download, clearDownloads, problem } from "./ui.js";
import { dialogs } from "./dialogs.js";

const blank = () => ({sources:[],views:[],demo:false});
const state = {project:blank(),catalog:[],selected:"",version:"",drafts:[],active:0};
const editor = $("sql");
const profiler = createQueryPlan();
const table = key => state.catalog.find(t=>keyOf(t)===key);
const current = () => table(state.selected);
const selectedView = () => state.project.views.find(t=>keyOf(t)===state.selected);
const form = dialogs(state,{install,openQuery,reset});
let engine, job, result, panel = "editor";
const titleCase = word => word[0].toUpperCase()+word.slice(1);

function busy(active, message) {
  if (active) {
    $("notice").hidden = true;
    $("notice").textContent = "";
  }
  for (const element of document.querySelectorAll("nav button, #tree button, #examples, #reset, #queryTable, #saveView, #download, #import, #searchAll, #layerBadge, #inspect button, #about, #actions button, #content input, #close"))
    element.disabled = active;
  editor.readOnly = active;
  $("queryPlan").disabled = active;
  $("connection").textContent = message || "DuckDB-Wasm · In browser";
  $("connection").classList.toggle("ready",!active && !!engine && !engine.closed);
  $("run").textContent = active?"Stop":"Run";
  $("run").classList.toggle("stop",active);
  $("run").disabled = active && panel !== "editor";
  if (!active) {
    $("queryTable").disabled = !current();
    $("saveView").disabled = !editor.value.trim();
  }
}

function dropResult(message="Run to see the results.") {
  result = null;
  $("results").replaceChildren(node("p",message));
  $("resultTools").hidden = $("details").hidden = $("queryPlan").hidden = true;
  $("metrics").textContent = "";
}
function renderResult(asChart=false) {
  $("chart").setAttribute("aria-pressed",String(asChart));
  $("chart").textContent = asChart?"Table":"Chart";
  $("results").replaceChildren(asChart ? chart(result) : grid(result.fields,result.rows,result.types));
}
function showResult(data,sql) {
  result = {...data,sql};
  $("resultTools").hidden = false;
  $("chart").hidden = !measures(data).length;
  $("metrics").textContent = (data.more?"First 200 rows":data.rows.length+(data.rows.length===1?" row":" rows"))+" · "+data.ms+" ms";
  $("details").hidden = $("queryPlan").hidden = false;
  $("details").textContent = data.depends.length+" input"+(data.depends.length===1?"":"s")+" · "+data.ms+" ms ↗";
  renderResult();
}

// Rebuild in isolation. A broken file or view must never replace a working
// catalog. Only the winning worker is kept after all definitions bind.
async function install(project,{replace=false,focus,validate,expected}={}) {
  if (job) return;
  const candidate = new Session();
  job = candidate;
  busy(true,"Preparing tables…");
  let successful = false;
  let progress;
  if ($("dialog").open) {
    progress = node("p","Checking tables and views…");
    $("actions").before(progress);
    const stop = button("Stop",()=>candidate.close());
    progress.append(" ",stop);
  }
  try {
    const {catalog,version} = await candidate.start(project);
    for (const input of expected || []) {
      const actual = catalog.find(t=>t.layer==="bronze" && t.name===input.name);
      if (JSON.stringify(actual?.columns)!==JSON.stringify(input.columns))
        throw Error("Columns or types changed in "+input.name+". Check the source before opening this project.");
    }
    if (validate) await candidate.request({op:"run",sql:queryOf(catalog.find(t=>keyOf(t)===focus))});
    if (job!==candidate) return;
    engine?.close();
    engine = candidate;
    dismiss();
    if (replace) {
      state.drafts = [];
      state.active = 0;
      clearDownloads();
      $("find").value = "";
    }
    state.project = project;
    state.catalog = catalog;
    state.version = version;
    state.selected = focus || (catalog.length?keyOf(catalog.at(-1)):"");
    $("find").value = "";
    successful = true;
  } finally {
    progress?.remove();
    if (!successful) candidate.close();
    if (job===candidate) { job = null; busy(false); }
  }
  if (replace && project.demo && !expected) {
    state.drafts = demoQueries.map(d=>({...d,original:d.sql}));
    selectDraft(0,true);
  } else if (current()) {
    queryTable();
  } else {
    openQuery({title:"New query",sql:"",note:"Import files to create Bronze tables, or write a SELECT query."});
  }
}

async function execute(op="run",sql=editor.value) {
  if (job) return;
  let active;
  try { active = !engine || engine.closed ? new Session() : engine; }
  catch (e) { problem(e); return; }
  job = active;
  busy(true,op==="export"?"Writing all rows…":"Running query…");
  if (op==="run") dropResult("Running…");
  if (op==="sample") $("sample").append(" ",button("Stop",()=>active.close()));
  try {
    if (active!==engine) {
      const started = await active.start(state.project);
      if (job!==active) return;
      engine = active;
      state.version = started.version;
    }
    const data = await engine.request({op:op==="sample"?"run":op,sql});
    if (job!==active) return;
    if (op==="profile") {
      if ($("planGuide").open) profiler.render(data);
    } else if (op==="export") {
      download(data.bytes,"result.parquet");
      $("metrics").textContent = (result.more?"First 200 rows · ":"")+"Full Parquet download requested";
    } else if (op==="sample") {
      $("sample").replaceChildren(grid(data.fields,data.rows,data.types));
    } else showResult(data,sql);
  } catch (error) {
    if (job!==active) return;
    if (active!==engine) active.close();
    if (op==="profile") {
      if ($("planGuide").open) profiler.error(error.message);
      return;
    }
    if (op==="run") dropResult("The query did not complete.");
    if (op==="sample") $("sample").replaceChildren();
    problem(error);
  } finally {
    if (job===active) {job = null;busy(false,active.closed?"Stopped · Run to reconnect":undefined);}
  }
}

function drawCatalog() {
  const find = $("find").value.trim().toLowerCase();
  const entries = filterTables(find);
  const tree = $("tree");
  tree.replaceChildren();
  $("count").textContent = state.catalog.length+" table"+(state.catalog.length===1?"":"s");
  for (const layer of ["bronze","silver","gold"]) {
    const group = node("details",null,layer);
    const matches = entries.filter(t=>t.layer===layer);
    const heading = node("summary",titleCase(layer));
    heading.append(node("span",matches.length));
    group.open = true;
    group.append(heading);
    if (!matches.length) {
      const empty = {bronze:"Import original files.",silver:"Save cleaned records.",gold:"Save a summary."};
      group.append(node("p",find?"No matches":empty[layer],"layerHint"));
    }
    for (const item of matches) {
      const b = button(item.name,()=>choose(keyOf(item)));
      if (state.selected===keyOf(item)) b.setAttribute("aria-current","true");
      group.append(b);
    }
    tree.append(group);
  }
  $("session").textContent = state.project.demo?"Cycling example · Synthetic":"Session only";
  $("path").replaceChildren(node("span","local"));
  const t = current();
  if (t) {
    $("path").append(node("span",t.layer),node("strong",t.name));
    $("layerBadge").textContent = titleCase(t.layer);
    $("layerBadge").className = t.layer;
  } else $("path").append(node("strong","New workspace"));
  $("layerBadge").hidden = !t;
  $("queryTable").disabled = !t || !!job;
  $("browse").textContent = t?"Catalog · "+state.selected:"Browse tables";
}
function filterTables(text) {
  return state.catalog.filter(t=>keyOf(t).includes(text) || t.columns.some(([col])=>col.toLowerCase().includes(text)));
}
function choose(key) {
  if (job) return;
  state.selected = key;
  $("browse").setAttribute("aria-expanded","false");
  drawCatalog();
  showPanel(panel==="editor"?"columns":panel);
}
function showPanel(name) {
  if (job) return;
  const t = current();
  if (name!=="editor" && !t) return form.importFiles();
  panel = name;
  $("notice").hidden = true;
  for (const b of document.querySelectorAll("[data-panel]"))
    b.setAttribute("aria-pressed",String(b.dataset.panel===name));
  const inspect = $("inspect");
  inspect.hidden = name==="editor";
  $("editor").hidden = !inspect.hidden;
  inspect.replaceChildren();
  if (inspect.hidden) {paint();return;}
  const source = state.project.sources.find(s=>t.layer==="bronze" && s.name===t.name);
  const view = selectedView();
  inspect.append(node("h2",state.selected),
    node("p",source?source.file.name+" · "+source.file.size.toLocaleString()+" bytes · Read only":
      "Saved "+titleCase(t.layer)+" view · Recomputed from its inputs"));
  if (name==="columns") {
    inspect.append(grid(["Column","Type"],t.columns));
  } else if (name==="sample") {
    const sample = node("div","Reading sample…");
    sample.id = "sample";
    inspect.append(node("p","First five records"+(t.columns.length>150?" · First ten columns":"")),sample);
  } else {
    const flow = node("div",null,"flow");
    for (const [title,keys] of [["Inputs",t.depends],["This table",[state.selected]],["Used by",state.catalog.filter(x=>x.depends.includes(state.selected)).map(keyOf)]]) {
      const col = node("div");
      col.append(node("h3",title));
      if (!keys.length) col.append(node("p",title==="Inputs"&&source?"Local file":"None"));
      for (const key of keys) col.append(button(key,()=>choose(key),"node"+(key===state.selected?" current":"")));
      flow.append(col);
    }
    inspect.append(flow,node("p","Direct table references in saved definitions. Select a table to follow its inputs."));
  }
  if (view) {
    inspect.append(node("h3","View definition"),node("pre",view.sql,"readout"),
      button("Edit definition",()=>openQuery({...view,title:"Edit "+state.selected,target:state.selected})));
  }
  inspect.append(button(source?"Remove file":"Remove view",()=>{
    const downstream = state.catalog.filter(x=>x.depends.includes(state.selected));
    if (downstream.length) return problem(Error("Remove or edit dependent views first: "+downstream.map(keyOf).join(", ")));
    modal("Remove "+state.selected+"?",node("p","This removes the entry from the session. Original files stay on disk."));
    const b = button("Remove",async()=>{
      try {await install({...state.project,sources:state.project.sources.filter(s=>s!==source),views:state.project.views.filter(v=>v!==view)});}
      catch(e){problem(e);}
    });
    $("actions").append(b);
  },"remove"));
  if (name==="sample") execute("sample",queryOf(t).slice(0,-1)+"\nLIMIT 5");
}

function selectDraft(index,run=false) {
  if (job) return;
  state.active = index;
  const draft = state.drafts[index];
  if (table(draft.target)) state.selected = draft.target;
  $("examples").replaceChildren(...state.drafts.map((d,i)=>new Option(d.title,i)));
  $("examples").value = index;
  editor.value = draft.sql;
  editor.scrollTop = editor.scrollLeft = 0;
  $("context").textContent = draft.note || "Edit the query, run it, then save a view in Silver or Gold.";
  $("saveView").disabled = !draft.sql.trim();
  drawCatalog();
  showPanel("editor");
  dropResult();
  if (run) execute();
  else editor.focus();
}
function openQuery(draft,run=false) {
  const existing = state.drafts.findIndex(d=>d.original===draft.sql && d.sql===draft.sql && d.title===draft.title);
  if (existing>=0 && draft.sql) return selectDraft(existing,run);
  state.drafts.push({...draft,original:draft.sql});
  selectDraft(state.drafts.length-1,run);
}
function queryTable() {
  const t = current();
  if (!t) return;
  openQuery({title:"Query "+keyOf(t), target:keyOf(t), sql:queryOf(t),layer:t.layer==="bronze"?"silver":"gold",
    note:t.columns.length>150?"Wide table · Showing the first ten columns. Select up to 150 columns.":
      t.layer==="bronze"?"Original file · Review columns and check for repeats, or edit the SQL to create a Silver view.":
      "Select Lineage to inspect the saved SQL and its inputs."},true);
}

function reset(restart=true) {
  const retiring = job;
  job = null;
  retiring?.close();
  engine?.close();
  engine = null;
  $("planGuide").close();
  profiler.clear();
  dismiss();
  clearDownloads();
  Object.assign(state,{project:blank(),catalog:[],selected:"",version:"",drafts:[],active:0});
  $("find").value = editor.value = "";
  $("notice").textContent = $("details").textContent = "";
  $("notice").hidden = true;
  $("inspect").replaceChildren();
  dropResult();
  if (restart) openQuery({title:"New query",sql:"",note:"Start with Import files or load the cycling example under Project."});
  else {
    $("examples").replaceChildren();
    $("context").textContent = "";
    paint();
    drawCatalog();
  }
  busy(false,"Ready to connect");
}

$("sql").oninput = () => {
  paint();
  const draft = state.drafts[state.active];
  if (draft) draft.sql = editor.value;
  $("context").textContent = "Custom query · Run to refresh results.";
  $("notice").hidden = true;
  $("saveView").disabled = !editor.value.trim();
  dropResult();
};
editor.onkeydown = e => {
  if ((e.ctrlKey || e.metaKey) && e.key==="Enter") {
    e.preventDefault();
    if (!job) execute();
  }
};
$("run").onclick = () => job?job.close():execute();
$("queryPlan").onclick = () => {
  profiler.open();
  execute("profile",result.sql);
};
function closePlan() {
  if (job && !job.closed) job.close();
  $("planGuide").close();
  profiler.clear();
}
$("closePlan").onclick = closePlan;
$("planGuide").oncancel = e=>{e.preventDefault();closePlan();};
$("download").onclick = () => execute("export",result.sql);
$("chart").onclick = () => renderResult($("chart").getAttribute("aria-pressed")!=="true");
$("details").onclick = () => modal("Query details",
  node("p","DuckDB "+state.version+" · "+result.ms+" ms · "+(result.more?"Preview limited to 200 rows.":"Complete result displayed.")),
  node("h3","Direct inputs"),node("p",result.depends.join(", ") || "No catalog tables"),
  node("h3","Executed SQL"),node("pre",result.sql,"readout"),
  node("p","Parquet export reruns the full query with its original data types."));
$("newQuery").onclick = () => openQuery({title:"New query "+(state.drafts.length+1),sql:"",target:state.selected});
$("reset").onclick = () => {
  const draft = state.drafts[state.active];
  draft.sql = draft.original;
  selectDraft(state.active,!!draft.sql);
};
$("examples").onchange = () => {
  const i = Number($("examples").value);
  const draft = state.drafts[i];
  selectDraft(i,state.project.demo && demoQueries.some(q=>q.sql===draft.sql));
};
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText(editor.value); $("copy").textContent = "Copied"; }
  catch { editor.select(); $("copy").textContent = "Use Ctrl/Cmd + C"; }
  setTimeout(()=>$("copy").textContent = "Copy SQL",1600);
};
$("find").oninput = drawCatalog;
$("browse").onclick = () => $("browse").setAttribute("aria-expanded",String($("browse").getAttribute("aria-expanded")!=="true"));
$("layerBadge").onclick = () => showPanel("lineage");
$("queryTable").onclick = queryTable;
for (const b of document.querySelectorAll("[data-panel]")) b.onclick = () => showPanel(b.dataset.panel);
$("searchAll").onclick = () => {
  const input = node("input"), matches = node("div");
  input.type = "search"; input.autocomplete = "off"; input.spellcheck = false; input.placeholder = "Find a table or column";
  input.setAttribute("aria-label",input.placeholder);
  matches.id = "matches";
  input.oninput = () => {
    const find = input.value.toLowerCase();
    matches.replaceChildren(...filterTables(find).map(t=>{
      const b = button(keyOf(t),()=>{dismiss();$("find").value="";choose(keyOf(t));});
      b.append(node("small",t.columns.map(c=>c[0]).filter(c=>c.toLowerCase().includes(find)).slice(0,5).join(", ")));
      return b;
    }));
  };
  input.onkeydown = e => {
    if (e.key==="Enter") matches.querySelector("button")?.click();
    if (e.key==="ArrowDown") matches.querySelector("button")?.focus();
  };
  modal("Search tables and columns",input,matches);
  input.oninput(); input.focus();
};
document.addEventListener("keydown",e=>{
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="k" && !document.querySelector("dialog[open]")) {
    e.preventDefault(); $("searchAll").click();
  }
});
$("about").onclick = form.about;
$("project").onclick = form.project;
$("import").onclick = () => form.importFiles();
$("saveView").onclick = form.saveView;
$("clean").onclick = () => form.workflow(true);
$("summarize").onclick = () => form.workflow(false);
for (const event of ["dragover","drop"]) window.addEventListener(event,e=>{
  e.preventDefault();
  if (event==="drop" && !job && !document.querySelector("dialog[open]") && e.dataTransfer.files.length)
    form.importFiles(e.dataTransfer.files);
});
function theme(dark) {
  document.documentElement.dataset.theme = dark?"dark":"light";
  $("theme").setAttribute("aria-pressed",String(dark));
}
theme(matchMedia("(prefers-color-scheme: dark)").matches);
$("theme").onclick = () => theme(document.documentElement.dataset.theme!=="dark");
window.addEventListener("pagehide",()=>reset(false));
window.addEventListener("pageshow",event=>{if (event.persisted) reset();});
if (/Mac|iPhone|iPad/.test(navigator.platform)) {
  $("searchAll").querySelector("kbd").textContent = "⌘ K";
  $("shortcut").textContent = "⌘ + Enter to run";
}
reset();
install(examples(),{replace:true}).catch(problem);
