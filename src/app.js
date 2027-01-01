import {querySnippets} from "./query-snippets.js";
import {endSnippet,snippetSelected} from "./snippet-insert.js";
import {sqlFind} from "./sql-find.js";
import {queryPreviews} from "./query-previews.js";
import {queryUndo} from "./query-undo.js";
import {formatInput,formatShortcut} from "./format-action.js";
import {localRun} from "./local-run.js";
import {createJobs} from "./jobs.js";
import {openHistory} from "./job-history.js";
import {jobSession,checkEdges} from "./job-session.js";
import { createSaving } from "./saving.js";
import { recentWorkspaces } from "./recent.js";
import { manifestKey } from "./connections.js";
import { workspaceObjects } from "./objects.js";
import { equalName,maxDrafts,readSnippets } from "./workspace.js";
import { createNotebook } from "./notebook.js";
import { Session } from "./engine.js";
import {protectInputs} from "./refresh-snapshot.js";
import {refreshQuality} from "./refresh-quality.js";
import { createQueryPlan } from "./query-plan.js";
import { attachCompletion } from "./completion.js";
import { parameterBar } from "./parameter-bar.js";
import { queryHistory } from "./query-history.js";
import { keyOf, examples, demoQueries, queryOf, recipe, maxProjectBytes, quoted, projectDocument } from "./project.js";
import {addChart,editorText} from "./chart-dashboard.js";
import {resultPane} from "./result-pane.js";
import {workspaceSearch} from "./workspace-search.js";
import {editorShortcuts} from "./editor-shortcuts.js";
import { gotoError, diagnosticAtLine } from "./editor-error.js";
import {objectIdentity} from "./identity.js";
import {versionHistory} from "./versions.js";
import {field,textbox,disclosure} from "./ui.js";
import { $, button, node, grid, paint, measures, chart, modal, action, dismiss, download, clearDownloads, problem, dialogSignal } from "./ui.js";
import { snapshotFolder, reviewFolder } from "./folder-review.js";
import { dialogs } from "./dialogs.js";
import { pipeline } from "./pipeline.js";
import { refreshCounts, resumeProject } from "./resume.js";
import { hasDatasetDraft } from "./dashboard-datasets.js";
import { dashboards } from "./dashboards.js";
import { catalogNavigation } from "./catalog-navigation.js";
import { catalogMatches } from "./catalog-search.js";
import { runProfile } from "./catalog-profile.js";
import {schemaBrowser} from "./schema-browser.js";
import { renderCatalog } from "./catalog-ui.js";
import { relationKind, schemaNames, schemaSQL, sourceKey } from "./schemas.js";
import { validateAnnotations, runQuality } from "./catalog-model.js";
import { validateBoards } from "./dashboard-model.js";
import { bindDatasets } from "./dashboard-data.js";

const blank = () => ({sources:[],views:[],schemas:["default"],demo:false});
const state = {project:blank(),quality:[],catalog:[],selected:"",version:"",drafts:[],snippets:[],active:0};
const identity=objectIdentity();
const editor = $("sql");
let editorDocument;
function showSQL(owner,text) {
  edits.separate();
  endSnippet(editor);
  finder.close();
  if (owner!==editorDocument || editor.value!==text) {
    // Chromium can keep native Undo across .value assignments, including
    // two blank queries. Reattach at document switches or text replacement
    // to retire the previous editing session and keep our event listeners.
    editor.replaceWith(editor);
    // Reattachment can fire blur. Keep its selection with the previous owner
    // even when two documents have identical SQL.
    editorDocument=owner;
  }
  editor.value=text;
}
const profiler = createQueryPlan();
const table = key => state.catalog.find(t=>keyOf(t)===key);
const current = () => table(state.selected);
const selectedView = () => state.project.views.find(t=>keyOf(t)===state.selected);
// Only labels and navigation actions cross the boundary to the save UI.
function pendingEditors(){
  const pending=[];
  if (jobs.hasEdits()) pending.push({label:"Return to task",open(){
    if (!boards.canLeaveFilters()) return;
    showPanel("jobs");
    jobs.focusDraft();
  }});
  for (const board of state.boards?.items || []) {
    if (hasDatasetDraft(board)) pending.push({
      label:"Return to dataset · "+board.name,open:()=>boards.openDraft(board)
    });
  }
  return pending;
}

const saving=createSaving(state,snapshot,(spec,meta)=>form.confirmOpen(spec,meta),pendingEditors);
const checkpoint=label=>versions.checkpoint(label);
const openVersions=(type,item)=>versions.open(type,item).catch(problem);
const form = dialogs(state,{install,reset,runBatch,snapshot,organizer:()=>objects.snapshot(),saving,home:()=>recent.home(),remember:()=>recent.settings(),otherPipelines:()=>builder.list(),reopen:i=>builder.reopen(i),removePath:i=>builder.removePath(i),checkpoint,openVersions});
let engine, job, result, panel = "editor";
let recentResults=queryPreviews(),output,controls;
const singleStatement=new WeakSet();
const previewLimits=new WeakMap();
const rowLimit=()=>previewLimits.get(state.drafts[state.active]) ?? 200;
let retryCaret;
// The chosen catalog object and the query's lookup schema are independent.
// Only editor runs inherit a draft scope. Exports and plans replay their own.
const querySchema=$("querySchema");
const activeSchema=()=>state.drafts[state.active]?.querySchema;
function renderScope(){
  const names=schemaNames(state.project);
  querySchema.replaceChildren(new Option("Qualified only",""),...names.map(name=>new Option(name,name)));
  querySchema.value=activeSchema() || "";
  describeScope();
}
function describeScope(){
  const schema=activeSchema();
  querySchema.title=schema?"Look up short table names in "+schema+". Qualified names keep their schema.":
    "Use schema.table or select a schema for short table names.";
  $("copy").title=schema?"Copy authored SQL. Short names use "+schema+".":"Copy SQL";
}
querySchema.onchange=()=>{
  const draft=state.drafts[state.active];
  if(!draft || job || builder.active || panel!=="editor")return renderScope();
  const next=querySchema.value || undefined;
  if(next===draft.querySchema)return;
  if(next)draft.querySchema=next;else delete draft.querySchema;
  describeScope();
  dismissCompletion();
  retryCaret=undefined;
  $("notice").hidden=true;
  $("context").textContent=next?"Short table names use "+next+". Qualified names keep their schema.":
    "Use schema.table for catalog objects.";
  if(!keepPreview("Previous run · Schema changed"))dropResult();
  objects.edit();
  saving.changed(true);
};

const runScope=data=>(data.querySchema?data.querySchema+" · ":"")+(data.scope?data.scope+" · ":data.selection?"Selection · ":"");
function rememberView() {
  if (!output || !controls?.read || $("editor").hidden) return;
  const item=output.items[output.index];
  item.view=controls.read();
  if (result?.workingChart) item.data.workingChart=result.workingChart;
  else delete item.data.workingChart;
}
function parkResults() {
  if (!output) return;
  rememberView();
  if (engine && !engine.closed && editorDocument===state.drafts[state.active])
    recentResults.put(editorDocument,{...output,previous:previous()?$("previousRun").textContent:null});
  dropResult();
}
function invalidateResults() {
  recentResults=queryPreviews();
  if (!builder.active) dropResult("Data changed. Run to refresh results.");
}
function restoreOutput(entry) {
  output=entry;
  if (entry.previous) markPrevious(entry.previous);
  if (entry.batch) renderStatements(entry,true);
  else if (entry.items.length) {
    const {data,sql,status,view}=entry.items[0];
    showResult(data,sql,status,view);
    $("metrics").prepend(runScope(data));
  }
  if (entry.failure) problem(entry.failure);
}
function rememberFailure(error) {
  // Keep only the failure belonging to this run, never a global notice
  // from another panel or the selection used to locate a bad token.
  output??={items:[],index:0};
  output.failure=error.message;
}
const sessionTables=()=>engine && !engine.closed?engine.views || []:[];
function openSnippets(input) {
  querySnippets(state.snippets,next=>{
    const items=next.length?readSnippets(next):[];
    projectDocument(state.project,state.catalog,{...snapshot(),snippets:items.length?items:undefined});
    state.snippets=items;
    saving.changed(true);
    return items;
  },input);
}
const dismissCompletion=attachCompletion(editor,()=>state.catalog.concat(sessionTables()),()=>builder.active?undefined:activeSchema(),()=>builder.active?[]:state.snippets);
const finder=sqlFind(editor,({start,end})=>{
  editor.setSelectionRange(start,end);
  diagnostic={draft:state.drafts[state.active],start,end};
  updateRunLabel();
});
const inputs=parameterBar($("queryParameters"),(key,edit)=>{
  $("notice").hidden=true;
  if (state.drafts[state.active].folder===undefined)
    $("context").textContent="Parameters apply only to this query. Values stay in this tab.";
  if (output) delete output.failure;
  if (!keepPreview("Previous run · Parameter changed")) dropResult("Parameter changed. Run to update results.");
  if (edit) {objects.edit();saving.changed(true);}
});
const historyPanel=queryHistory({
  open:entry=>openQuery({title:"History "+(state.drafts.length+1)+" · "+entry.source.slice(0,150),sql:entry.sql,parameters:entry.types,
    originalParameters:entry.types,querySchema:entry.querySchema},false,true),
  editor:()=>showPanel("editor"),
  profile:(sql,parameters,querySchema)=>{profiler.open();execute("profile",sql,undefined,{parameters,querySchema});}
});
const notebook=createNotebook({getSnippets:()=>state.snippets,openSnippets,runBatch,stop:()=>job?.close(),saveView:form.saveView,historyPanel,getCatalog:()=>state.catalog.concat(sessionTables()),
  validateChanges:notebook=>projectDocument(state.project,state.catalog,{...snapshot(),notebook}),
  checkpoint,
  rename:(book,name)=>objects.renameBook(book,name),changed:saving.changed});
const openQuality=(key,column,rule)=>explorer.start(key,"quality",column,rule);
const refreshState=refreshQuality(state,form,openQuality);
const boards=dashboards(state,{install,runBatch,updateTabs:()=>objects.updateTabs(),queryBatch,openQuery,openQuality,show:deferred=>showPanel("dashboard",deferred),changed:saving.changed,draftChanged:saving.draftChanged,
  checkpoint,beforeDelete:(type,item)=>versions.beforeDelete(type,item),openVersions,
  destination:()=>objects.destination(),stop:()=>job?.close(),importFiles:form.importFiles,saveProject:form.saveProject,snapshot});
const explorer=catalogNavigation({state,snapshot,identity,runBatch,
  openWorkflow(id,task){showPanel("jobs");jobs.openWorkflow(id,task);},
  openRun(id,index){showPanel("jobs");jobs.openRun(id,index);},drawCatalog,showPanel,openQuery,boards,busy:()=>!!job});
const builder = pipeline(state,{returnToPanel:()=>recent.leave(),execute,install,runBatch,dropResult,keepPreview,createSchema,showSQL,enterEditor:()=>{showPanel("editor");parkResults();},
  openProject:form.saveProject,showLineage:key=>{state.selected=key;drawCatalog();showPanel("lineage");},
  importFiles:form.importFiles,createDashboard:boards.create});
const positions=new WeakMap();
const editorKeys=editorShortcuts(editor,()=>objects.focusTabs(),sql=>{
  if (state.drafts.length>=maxDrafts) throw Error("Query limit reached. Delete a saved query in Workspace before opening the example.");
  const base="SQL dialect example";
  let title=base;
  for(let i=2;state.drafts.some(d=>equalName(title,d.title));i++) title=base+" "+i;
  dismiss();
  openQuery({title,sql},false,true);
  editorKeys.scroll({left:0,top:0});
});
const edits=queryUndo(editor,editorKeys,()=>!builder.active && editorDocument===state.drafts[state.active] && editorDocument);
const objects=workspaceObjects(state,{boards,notebook,showPanel,selectDraft,changed:saving.changed,positions,rememberPosition,
  importFiles:form.importFiles,createJob:()=>jobs.create(),openJob:id=>jobs.open(id),renderHome:()=>recent.render(),
  launchPipeline:()=>state.catalog.length?builder.startFrom(state.selected):form.importFiles(),
  identity,versions:openVersions,checkpoint,beforeDelete:(type,item)=>versions.beforeDelete(type,item),historyOn:()=>versions.enabled,
  selectMatch(hit) {
    // A search highlight, like an error location, isn't a run selection.
    if (gotoError(editor,{location:hit}))
      diagnostic={draft:state.drafts[state.active],start:hit.start,end:hit.end};
    updateRunLabel();
  },
  workingChart:item=>!previous() && item.querySchema===result?.querySchema && editorText(item.sql)===result?.sql?result.workingChart:undefined,
  validateWorkspace:transform=>projectDocument(state.project,state.catalog,identity.stamp(transform(snapshot()))),
  closeQuery(item){
    edits.forget(item);
    singleStatement.delete(item);
    previewLimits.delete(item);
    recentResults.forget(item);
    inputs.forget(item);
    if (item===state.drafts[state.active]) dropResult();
  }});
const versions=versionHistory({state,snapshot,identity,objects,changed:saving.changed,runBatch});
$("nbVersions").onclick=()=>openVersions("Notebook",notebook.snapshot());
const recent=recentWorkspaces(state,{objects,saving,form,snapshot,install,query:newQuery});
function highlighted(draft) {
  return snippetSelected(editor) || diagnostic && diagnostic.draft===draft &&
    diagnostic.start===editor.selectionStart && diagnostic.end===editor.selectionEnd;
}
function rememberPosition() {
  const draft=state.drafts[state.active];
  if (panel==="editor" && !builder.active && draft && draft===editorDocument && draft.sql===editor.value)
    // Remember where navigation landed without turning an automatic
    // highlight into executable selected SQL when the tab is restored.
    positions.set(draft,{selection:highlighted(draft)?[editor.selectionStart,editor.selectionStart,"none"]:
      [editor.selectionStart,editor.selectionEnd,editor.selectionDirection],
      ...editorKeys.viewport()});
}
editor.addEventListener("blur",rememberPosition);
const local=window.localJobs && localRun(window.localJobs,{install,
  lock(close){job={close};busy(true,"Running local job…");},
  unlock(){job=null;busy(false);jobs.show();}
});
const attempts=jobSession(state,{local,runBatch,refresh(){
  saving.changed();
  drawCatalog();
  jobs.show();
}});
async function taskInputs(sql,target) {
  const {depends}=await runBatch((_,closed,worker)=>worker.request({op:"dependencies",sql}),"Checking dependencies…");
  if (target) checkEdges(state.catalog,target,depends);
  return depends;
}
const jobs=createJobs(state,{local,showPanel,rememberJob:objects.rememberJob,importFiles:form.importForJob,openSource:objects.openSource,snapshot,identity,runBatch,run:attempts.perform,taskInputs,install,changed:saving.changed,draftChanged:saving.draftChanged,
  stop(){attempts.stop();job?.close();},choose,openQuery,
  openQuality,
  load:()=>openHistory(state,()=>{jobs.show();saving.changed();})});

function snapshot() {
  const series=builder.active && !previous() && result && $("results").querySelector(".measure select");
  return identity.stamp({...builder.snapshot(),boards:state.boards,panel:builder.active?"pipeline":panel==="history"?"editor":panel==="profile"?"columns":
    (panel==="dashboard" && !state.boards || panel==="columns" && !current())?"editor":panel,
    selected:state.selected,drafts:state.drafts,active:state.active,notebook:notebook.snapshot(),organizer:objects.snapshot(),bookmarks:objects.bookmarks(),
    ...(state.snippets.length?{snippets:state.snippets}:{}),
    chart:series?result.fields[Number(series.value)]:null,status:previous()?null:result?.status??null});
}

function resume(workspace) {
  state.drafts=workspace.drafts;
  if (workspace.tutorial) {
    state.tutorial=state.project.views.filter(v=>v.name==="rides" || v.name==="weekly_miles");
    for (const draft of state.drafts) draft.note=demoQueries.find(d=>d.sql===draft.sql)?.note;
  }
  selectDraft(workspace.active);
  state.selected=workspace.selected;
  drawCatalog();
  builder.restore(workspace);
  if (!["pipeline","editor"].includes(workspace.panel)) return showPanel(workspace.panel,workspace.deferred);
  if (!workspace.preview) {
    if (editor.value) dropResult("Restored. Select Run to preview with these files.");
    return;
  }
  showResult(workspace.preview,editor.value,workspace.status);
  builder.busy(false);
  if (workspace.chart && !$("chart").hidden) {
    const index=result.fields.indexOf(workspace.chart);
    if (measures(result).includes(index)) {
      renderResult(true);
      const select=$("results").querySelector(".measure select");
      select.value=index;
      select.onchange();
    }
  }
}

function busy(active, message) {
  if (active) {
    $("notice").hidden = true;
    $("notice").textContent = "";
  }
  $("refreshStatus").inert=active;
  $("tree").inert=$("catalogKind").disabled=$("content").inert=active;
  $("statementTabs").inert=$("results").inert=$("nameResult").disabled=active;
  $("queryParameters").inert=$("queryHistory").inert=$("querySnippets").disabled=$("insertParameter").disabled=$("formatSQL").disabled=active;
  $("sqlHelp").disabled=$("findSQL").disabled=active;
  if (active) {dismissCompletion();finder.close();}
  $("homePanel").inert=$("openTabs").inert=$("objectBrowser").inert=active;
  $("fileTree").inert=$("toggleFiles").disabled=$("createSchema").disabled=active;
  for (const element of document.querySelectorAll("#home, nav button, #queryStatus, #saveQuery, #compareQuery, #tree button, #examples, #reset, #queryTable, #saveView, #download, #import, #refresh, #saveProject, #saveStatus, #reviewCopies, #searchAll, #layerBadge, #inspect button:not([role=tab][aria-selected=true]), #about, #actions button, #close"))
    element.disabled = active;
  editor.readOnly = active;
  $("queryPlan").disabled = active;
  $("resultLineage").disabled = active;
  $("connection").textContent = message || "DuckDB-Wasm";
  if (!message) $("connection").append(node("span"," · In browser"));
  $("connection").classList.toggle("ready",!active && !!engine && !engine.closed);
  querySchema.disabled=$("runOptions").disabled=active;
  $("run").textContent = active?"Stop":runLabel();
  $("run").setAttribute("aria-label",$("run").textContent);
  $("run").classList.toggle("stop",active);
  $("run").disabled = active && panel !== "editor";
  $("buildExample").disabled = $("trace").disabled = active;
  builder.busy(active);
  jobs.busy(active);
  if (!active) {
    if (engine?.closed) invalidateResults();
    saving.changed();
    if (panel==="editor" && !builder.active) objects.edit();
    $("queryTable").disabled = !current();
    $("saveView").disabled = !editor.value.trim();
  }
}

const previous=()=>!$("previousRun").hidden;
function keepPreview(message) {
  if (!result && (builder.active || $("statementTabs").hidden)) return false;
  markPrevious(message);
  return true;
}
function markPrevious(message) {
  const badge=$("previousRun");
  badge.hidden=false;
  if (badge.textContent!==message) badge.textContent=message;
  $("editor").classList.add("previous");
  $("details").textContent="Previous run ↗";
}
// Keep a single full-query action. SQL puts it beside CSV; Pipeline also
// needs it when a chart replaces the table and its preview controls.
function resetDownloads() {
  const parquet=$("download");
  $("resultTools").append(parquet);
  parquet.textContent="↓ Parquet";
}
function dropResult(message="Run to see the results.") {
  $("editor").classList.remove("previous");
  $("previousRun").hidden=true;
  output=controls=null;
  result = null;
  $("statementTabs").replaceChildren();
  $("statementTabs").hidden=$("executedInputs").hidden=true;
  $("executedInputs").textContent="";
  $("lesson").hidden = true;
  resetDownloads();
  $("results").replaceChildren(node("p",message));
  $("resultTools").hidden = $("details").hidden = $("queryPlan").hidden = true;
  $("resultLineage").removeAttribute("title");
  $("metrics").textContent = "";
}
function renderResult(asChart=false,resume) {
  $("chart").setAttribute("aria-pressed",String(asChart));
  $("chart").textContent = asChart?"Table":"Chart";
  const pipeline=builder.active,shown=result;
  const owner=pipeline || result.selection || result.partial || result.batch?null:state.drafts[state.active];
  controls=pipeline?null:{};
  if (pipeline) resetDownloads();
  $("results").replaceChildren(pipeline && asChart?chart(result):resultPane(result,owner,saving.changed,{
    controls,resume,previous,fullExport:pipeline?null:$("download"),pipeline,statuses:result.stats?.statuses,
    addChart:(kind,measure)=>addChart(state,{
      draft:owner,result:shown,kind,measure,current:()=>!previous() && panel==="editor" && result===shown && editor.value===editorText(shown.sql),
      runBatch,hasSessionViews:!!sessionTables().length,stop:()=>job?.close(),destination:()=>objects.destination(),
      check:boards=>projectDocument(state.project,state.catalog,identity.stamp({...snapshot(),panel:"dashboard",boards})),
      commit:boards.receiveChart
    })
  }));
  controls?.restore?.();
}
function showResult(data,sql,status,presentation) {
  if (!builder.active && !output) output={items:[{data,sql,status}],index:0};
  result = {...data,sql,status};
  $("resultTools").hidden = false;
  $("nameResult").hidden=builder.active || !!data.parameters?.length;
  $("executedInputs").hidden=builder.active || !data.depends.length;
  $("executedInputs").textContent="Read from "+data.depends.join(", ");
  // Bind to the executed view preview. The selected catalog table may have
  // changed while the result stayed open in the editor.
  const view=!builder.active && data.depends.length===1 && table(data.depends[0]);
  const lineage=$("resultLineage");
  lineage.hidden=!view || relationKind(view)!=="view" || sql!==queryOf(view);
  if (!lineage.hidden) lineage.title="View lineage for "+keyOf(view);
  $("chart").hidden = !builder.active || !measures(data).length || data.rows.length<2;
  $("metrics").textContent = (data.more?"First "+data.rows.length+" rows":data.rows.length+(data.rows.length===1?" row":" rows"))+" · "+data.ms+" ms";
  $("details").hidden = $("queryPlan").hidden = false;
  $("details").textContent = previous()?"Previous run ↗":data.depends.length+" input"+(data.depends.length===1?"":"s")+" ↗";
  if (builder.active) builder.show(data,status);
  else $("lesson").hidden = !(sql===demoQueries[0].sql && state.tutorial?.every(v=>state.project.views.includes(v))
    && data.rows.map(row=>row[1]).join(",")==="104,91,78");
  renderResult(false,presentation);
}

// Rebuild in isolation. A broken file or view must never replace a working
// catalog. Only the winning worker is kept after all definitions bind.
async function install(project,{
  replace=false,focus,validate,expected,reviewHeaders=false,imported=false,initialFolders,
  guidedSave=false,workspace,preview=true,folderPlan,fileRefresh,recovery,
  fromCell=false,fromJob=false,createJob=false,definition,remembered,pipelineEdit
}={}) {
  if (job) return;
  const firstDashboardImport=imported && !recent.visible() && panel==="dashboard" && !state.catalog.length;
  if(imported && !replace) builder.checkImport();
  const replacingView=!replace && validate && focus && state.project.views.some(v=>keyOf(v)===focus);
  if (replacingView && !guidedSave) {
    const before=state.project;
    await taskInputs(project.views.find(v=>keyOf(v)===focus).sql,focus);
    if (job || before!==state.project) return;
  }
  const candidate = new Session();
  job = candidate;
  busy(true,"Preparing tables…");
  let successful = false;
  let progress,restored;
  const scan=new AbortController();
  if ($("dialog").open) {
    progress = node("p",folderPlan?"Comparing files and checking views…":"Checking tables and views…");
    progress.setAttribute("role","status");
    $("actions").before(progress);
    const stop = button("Stop",()=>{scan.abort(Error("Stopped."));candidate.close();});
    progress.append(" ",stop);
    if (folderPlan) progress.scrollIntoView({block:"nearest"});
  }
  try {
    if (folderPlan) project=await snapshotFolder(project,folderPlan,AbortSignal.any([scan.signal,dialogSignal()]));
    project=await protectInputs(project,scan.signal);
    const fingerprint=folderPlan?await manifestKey(project.sources):null;
    const {catalog,version,folderStats=[]} = await candidate.start(project,expected,!!folderPlan || !!fileRefresh,reviewHeaders,!!folderPlan);
    // A valid preview can hide a malformed row near the end of a file.
    // Validate every new standalone input before retiring the live session.
    // Folder snapshots are already read in full by the folder loader.
    if (fileRefresh || (imported && !folderPlan)) for (const source of project.sources) {
      if (!source.files && !state.project.sources.includes(source)) await candidate.request({op:"scan",key:sourceKey(source)});
    }
    const annotations=validateAnnotations(project.annotations,catalog);
    const quality=preview && (expected || folderPlan || fileRefresh) ?
      await runQuality(annotations,catalog,msg=>candidate.request(msg)) : [];
    const sameProject=replace && (folderPlan || fileRefresh) && workspace && !expected;
    const targets=fileRefresh?.targets ?? (sameProject ? project.sources.filter(s=>s.pattern &&
      state.project.sources.some(old=>sourceKey(old)===sourceKey(s))).map(sourceKey) : []);
    const sources=project.sources.map(s=>({...s,columns:catalog.find(t=>keyOf(t)===sourceKey(s)).columns,
      ...(s.files?{stats:folderStats.find(t=>sourceKey(t)===sourceKey(s))}:{})}));
    const failed=quality.filter(rule=>rule.blockRefresh && !rule.passed);
    if(targets.length && failed.length){
      if(job!==candidate || scan.signal.aborted) return;
      progress?.remove();
      candidate.close();
      const route=fileRefresh?"files":folderPlan.editRules?"manage":"folder";
      const issue=refreshState.reject(targets,route,failed);
      if(fileRefresh) fileRefresh.blocked(issue);
      else await reviewFolder({...project,sources},folderPlan,quality,catalog,workspace?.boards,issue);
      return;
    }
    validateBoards(replace?workspace?.boards:state.boards,catalog);
    await bindDatasets(replace?workspace?.boards:state.boards,msg=>candidate.request(msg));
    if (workspace) restored=await resumeProject(workspace,project,catalog,candidate,preview);
    if (folderPlan && (fingerprint!==folderPlan.approved || folderStats.some(s=>s.additions?.length))) {
      progress.remove();
      if (job!==candidate || !await reviewFolder({...project,sources},folderPlan,quality,catalog,replace?workspace?.boards:state.boards)) return;
    }
    if (pipelineEdit || replacingView) {
      // The worker registers views after their inputs. Validate every value in
      // affected branches, including casts beyond the preview window.
      const changed=new Set([focus]);
      for(const table of catalog){
        const key=keyOf(table);
        if(!changed.has(key) && !table.depends.some(input=>changed.has(input))) continue;
        changed.add(key);
        await candidate.request({op:"scan",key});
      }
    } else if (validate) await candidate.request({op:"run",sql:queryOf(catalog.find(t=>keyOf(t)===focus))});
    const changed=!replace && !guidedSave && (state.project.sources.some(s=>!project.sources.includes(s)) ||
      state.project.views.some(v=>!project.views.includes(v)));
    const commitChanges=changed && await builder.reconcile(project,catalog,candidate,pipelineEdit);
    if (job!==candidate) return;
    // A file or folder refresh rebinds this same project. Opening a different one
    // must never redirect its edits into the former project's file.
    const previousTabs=sameProject?objects.session():null;
    // Preserve document identity for in-memory parameters. Rebind the
    // pipeline and discard old results, without serializing input values.
    if (sameProject) restored.drafts=state.drafts;
    if (replace) {attempts.reset();jobs.resetEvidence();}
    if (replace && !sameProject) {
      edits.clear();
      state.lastFullSQL=null;
      versions.reset();
      identity.reset(workspace);
      historyPanel.reset();
      inputs.show(null);
      const firstImport=imported && state.project.demo && saving.recovering;
      saving.disconnect();
      state.snippets=workspace?.snippets ?? [];
      jobs.reset();
      if (firstImport) recovery=true;
    }
    invalidateResults();
    engine?.close();
    engine = candidate;
    dismiss();
    if (restored && previousTabs) restored.session=previousTabs;
    if (replace) builder.clear();
    else if (commitChanges) commitChanges();
    else builder.extend(catalog,imported,guidedSave);
    if (replace) {
      objects.restore(sameProject?objects.snapshot():workspace?.organizer ?? initialFolders,workspace?.bookmarks,!!sameProject);
      notebook.restore(sameProject?notebook.snapshot():workspace?.notebook);
      boards.restore(sameProject?state.boards:workspace?.boards,!!sameProject);
      state.tutorial = project.demo && !expected ? project.views : null;
      state.drafts = [];
      state.active = 0;
      clearDownloads();
      $("catalogKind").value=$("find").value = "";
    }
    if (!replace) notebook.invalidate();
    state.quality = quality;
    state.qualityRun=quality.length?"Project checks":null;
    state.project = {...project,annotations,sources,folder:sources.some(s=>s.pattern)?project.folder:null};
    refreshState.accepted(sources,replace && !sameProject,targets);
    if (fingerprint) state.project.folder.fingerprint=fingerprint;
    explorer.reset();
    state.catalog = catalog;
    state.version = version;
    state.selected = focus || (catalog.length?keyOf(catalog.at(-1)):"");
    if (definition) {
      edits.forget(definition);
      definition.sql=definition.original=selectedView().sql;
      delete definition.querySchema;
      delete definition.originalQuerySchema;
    }
    $("catalogKind").value=$("find").value = "";
    successful = true;
  } finally {
    progress?.remove();
    if (!successful) candidate.close();
    if (job===candidate) { job = null; busy(false); }
  }
  recent.leave();
  if (restored) {
    resume(restored);
    if (restored.session) objects.resume(restored.session);
    if (remembered) recent.attach(remembered);
  } else if (fromJob) {
    dropResult("Catalog changed. Run to refresh results.");
    drawCatalog();
    showPanel("jobs");
  } else if (fromCell) {
    dropResult("Catalog changed. Run to refresh results.");
    drawCatalog();
    notebook.saved(focus);
  } else if (pipelineEdit) {
    drawCatalog();
    builder.start(true);
  } else if (guidedSave) {
    drawCatalog();
  } else if (imported) {
    openQuery({title:"Query "+focus,target:focus,sql:queryOf(current()),layer:current().layer==="bronze"?"silver":current().layer});
    if (createJob) await jobs.create();
    else if (firstDashboardImport) {
      showPanel("dashboard");
      boards.create(focus);
    } else builder.start();
  } else if (replace && project.demo && !expected) {
    state.drafts = demoQueries.map(d=>({...d,original:d.sql}));
    selectDraft(0,!window.localNotebook);
  } else if (current()) {
    queryTable();
  } else {
    openQuery({title:"New query",sql:"",note:"Import files to create tables, or write a SELECT query."});
  }
  if (recovery) saving.protect(recovery===true?null:recovery);
  saving.changed();
  return true;
}

// Hold the single-flight worker for a whole notebook run or dashboard.
// Callers decide whether a statement error ends their sequence.
async function runBatch(task,message) {
  if (job) throw Error("Finish the running query first.");
  const active=!engine || engine.closed?new Session():engine;
  job=active;
  busy(true,message);
  try {
    if (active!==engine) {
      const started=await active.start(state.project);
      state.version=started.version;
      engine=active;
    }
    if (job!==active) throw Error("Stopped.");
    return await task((sql,parameters,interactive=false)=>active.request({op:"run",sql,parameters,interactive}),()=>active.closed,active);
  } finally {
    if (active!==engine) active.close();
    if (job===active) {job=null;busy(false,active.closed?"Stopped · Run to reconnect":undefined);}
  }
}

// A full-column build may hit the worker deadline even when a projected
// widget is cheap. After Stop or a lost worker, Retry and subsequent filters
// use the live views until the project is refreshed or replaced.
const liveDashboards = new WeakSet();
function queryBatch(queries) {
  return runBatch(async (request,closed,active)=>{
    // Identical SQL can read different data in two datasets. Group by the
    // complete bindings for this batch only, returning each caller's own key.
    const answers=new Map(), groups=new Map();
    for (const plan of queries) {
      const {sql,parameters}=typeof plan==="string"?{sql:plan}:plan;
      const key=JSON.stringify(parameters);
      if (!groups.has(key)) groups.set(key,new Map());
      const group=groups.get(key);
      if (!group.has(sql)) {
        try {
          group.set(sql,liveDashboards.has(state.project)
            ? {...await request(sql,parameters),materialization:{mode:"live"}}
            : await active.request({op:"dashboard",sql,parameters}));
        }
        catch (e) {
          if (closed()) {
            liveDashboards.add(state.project);
            throw e;
          }
          group.set(sql,{error:e.message});
        }
      }
      answers.set(plan,group.get(sql));
    }
    return answers;
  },"Updating dashboard…");
}

let diagnostic;
function locateFailure(error,offset){
  if (!error.location) return;
  const line=editor.value.slice(0,offset+error.location.start).split("\n").length;
  error.message=diagnosticAtLine(error.message,line);
  if(gotoError(editor,error,offset))
    diagnostic={draft:state.drafts[state.active],start:editor.selectionStart,end:editor.selectionEnd};
}
async function execute(op="run",sql=editor.value,status,{parameters,record,selection=false,sampleColumn,caret,querySchema:replaySchema}={}) {
  if (job) return;
  const guided = op==="run" && builder.active;
  let origin=selection?editor.selectionStart:0,scope,partial,invalidInput;
  if (guided) builder.invalidate();
  let active;
  try { active = !engine || engine.closed ? new Session() : engine; }
  catch (e) { problem(e); return; }
  job = active;
  busy(true,op==="export"?"Writing all rows…":"Running query…");
  if (op==="run" && !keepPreview("Previous run · Running…")) dropResult("Running…");
  if (op==="sample") $("sample").append(" ",button("Stop",()=>active.close()));
  try {
    if (active!==engine) {
      const started = await active.start(state.project);
      if (job!==active) return;
      engine = active;
      state.version = started.version;
    }
    if (guided && await refreshCounts(builder.summary,active)) builder.refreshSummary();
    if (job!==active) return;
    const interactive=!builder.active && op!=="sample";
    const querySchema=interactive && op==="run"?activeSchema():replaySchema;
    if (interactive && op==="run" && caret!==undefined) {
      // Ask the engine for one source span before looking at parameters.
      // Incomplete controls in other statements must not block this read.
      const current=await active.request({op:"statementAt",sql,caret,querySchema});
      if (job!==active) return;
      partial=current.count>1;
      if (partial) {
        sql=current.sql;
        origin=current.start;
      }
      scope="Statement "+current.number+" of "+current.count;
      parameters=inputs.bind(sql,input=>{
        invalidInput=input;
        retryCaret=caret;
      });
      record=historyPanel.start(sql,state.drafts[state.active].title,parameters,{scope,querySchema});
    } else if (interactive && op==="run" && record && sql.includes(";")) {
      const batch=await active.request({op:"statements",sql,querySchema,interactive:true});
      if (batch.statements.length>1) {
        return await runStatements(batch.statements,active,parameters,selection,querySchema);
      }
    }
    const reuseKey=guided?builder.reuseKey:op==="sample" && current()?.columns.length<=32 &&
      selectedView()?.reuse && state.selected;
    const data = await engine.request(reuseKey?{op:"goldPreview",key:reuseKey,sample:op==="sample"}:
      {op:op==="sample"?"run":op,sql,guided,status,parameters,interactive,querySchema,inspectChecks:builder.inspectChecks,
        ...(interactive && op==="run"?{rowLimit:rowLimit()}:{})});
    if (guided && job===active) data.join=await builder.measure(active);
    if (job!==active) return;
    record?.(data);
    if (op==="profile") {
      if ($("planGuide").open) profiler.render(data);
    } else if (op==="export") {
      download(data.bytes,"result.parquet");
      $("metrics").textContent = runScope(result)+(result.more?"First "+result.rows.length+" rows · ":"")+"Full Parquet download requested";
    } else if (op==="sample") {
      const sample=grid(data.fields,data.rows,data.types);
      $("sample").replaceChildren(sample);
      if(data.materialization) $("sample").append(node("p",({built:"Built in memory",reused:"Reused in memory",
        live:"Live query"})[data.materialization.mode]+" · "+state.selected,"catalogHint"));
      if (!data.rows.length) $("sample").append(node("p","No rows to sample.","catalogHint"));
      const index=data.fields.indexOf(sampleColumn);
      if (index>=0) {
        const cells=sample.querySelectorAll("tr > :nth-child("+(index+1)+")");
        for (const cell of cells) cell.classList.add("catalogSelected");
        sample.scrollLeft=Math.max(0,cells[0].getBoundingClientRect().left-sample.getBoundingClientRect().left-16);
      }
    } else {
      dropResult();
      showResult({...data,parameters,selection,scope,partial,querySchema},sql,status);
      $("metrics").prepend(runScope(result));
      if (record && state.drafts[state.active].folder===undefined)
        $("context").textContent=selection?"Showing results for the selected SQL.":"";
    }
  } catch (error) {
    if (job!==active) return;
    record?.(null,error);
    if (active!==engine) active.close();
    if (op==="profile") {
      if ($("planGuide").open) profiler.error(error.message);
      return;
    }
    if (op==="run") {
      if (record && state.drafts[state.active].folder===undefined)
        $("context").textContent="Edit the query or open Query history to review earlier runs.";
      if (guided && active.closed || !keepPreview("Previous run · Run failed")) dropResult("The query did not complete.");
      if (record) {
        locateFailure(error,origin);
        rememberFailure(error);
      }
    }
    if (op==="sample") $("sample").replaceChildren();
    problem(op==="export"?Error("Full Parquet export failed. "+error.message):error);
  } finally {
    if (job===active) {
      job = null;
      busy(false,active.closed?"Stopped · Run to reconnect":undefined);
      if (op==="export" && document.activeElement===document.body) $("download").focus();
      invalidInput?.focus();
    }
  }
}

async function runStatements(statements,active,bindings,selection,querySchema) {
  const origin=selection?editor.selectionStart:0;
  const results=[];
  const title=state.drafts[state.active].title;
  for (const {sql,start,names} of statements) {
    const parameters=names.length?bindings?.filter(p=>names.includes(p.name)):undefined;
    const finish=historyPanel.start(sql,title,parameters,{selection,querySchema});
    try {
      const data=await active.request({op:"run",sql,parameters,interactive:true,querySchema,rowLimit:rowLimit()});
      if (job!==active) return;
      finish(data);
      results.push({data:{...data,parameters,selection,batch:true,querySchema},sql});
    } catch(error) {
      if (job!==active) return;
      finish(null,error);
      results.push({error:{message:error.message,location:error.location},start,sql});
      break;
    }
  }
  // A failed first statement produced no replacement preview.
  if (results[0].error && keepPreview("Previous run · Run failed")) {
    locateFailure(results[0].error,origin+results[0].start);
    rememberFailure(results[0].error);
    return problem(results[0].error);
  }
  dropResult();
  output={batch:true,statementCount:statements.length,items:results,index:results.length-1,origin,selection};
  renderStatements(output);
}
function renderStatements(entry,restoring=false) {
  const {items:results,origin,selection}=entry,tabs=$("statementTabs");
  function select(index,initial=false) {
    if (!initial) rememberView();
    entry.index=index;
    const {data,sql,error,start,view}=results[index];
    if (!previous()) $("notice").hidden=true;
    if (!previous() && state.drafts[state.active].folder===undefined) $("context").textContent=selection?"Showing results for the selected SQL.":"";
    for (const [i,b] of [...tabs.children].entries()) b.setAttribute("aria-pressed",String(i===index));
    if (!error) return showResult(data,sql,undefined,view);
    controls=null;
    result=null;
    $("lesson").hidden=$("resultTools").hidden=$("details").hidden=$("queryPlan").hidden=$("executedInputs").hidden=true;
    $("metrics").textContent="Stopped at statement "+(index+1)+" of "+entry.statementCount;
    if (!previous() && !(initial && restoring)) locateFailure(error,origin+start);
    const warning=node("p",error.message,"warning");
    warning.setAttribute("role","alert");
    resetDownloads();
    $("results").replaceChildren(warning);
  }
  tabs.hidden=false;
  for (const [i,row] of results.entries()){
    const tab=button("Result "+(i+1)+(row.error?" · Failed":""),()=>select(i),row.error?"failed":"");
    tab.title=row.sql;
    tabs.append(tab);
  }
  select(entry.index,true);
}

function createSchema(after) {
  form.createSchema((next,schema)=>{
    // Empty schemas have no readable objects. Validate the saved project
    // without restarting the worker or discarding previews and session views.
    projectDocument(next,state.catalog,snapshot());
    state.project.schemas=next.schemas;
    dismiss();
    $("browse").setAttribute("aria-expanded","true");
    $("catalogKind").value=$("find").value="";
    drawCatalog(schema);
    saving.changed(true);
    if(typeof after==="function") after(schema);
    else $("tree").querySelector('[data-schema="'+schema+'"] summary').focus();
  });
}

const renderTree=schemaBrowser(state,editor,choose,()=>!job && !builder.active && panel==="editor");
function drawCatalog(expand) {
  renderTree(panel==="editor",expand);
  renderScope();
  $("refresh").hidden=!!state.project.demo || !state.project.sources.length;
  $("refresh").setAttribute("aria-label",$("refresh").title=state.project.folder?"Refresh folder":"Refresh files");
  saving.sessionLabel();
  $("path").replaceChildren();
  const t = current();
  if (t) {
    $("path").append(node("span",t.layer),node("strong",t.name));
    const kind=relationKind(t);
    $("layerBadge").textContent = kind==="view"?"View":"Table";
    $("layerBadge").title="Inspect "+kind+" lineage";
    $("queryTable").textContent="Query "+kind;
  } else $("path").append(node("strong","New workspace"));
  $("layerBadge").hidden = !t;
  if (!t) $("queryTable").textContent="Query table";
  $("queryTable").disabled = !t || !!job;
  if ($("fileTree").hidden) $("browse").textContent = t?"Catalog · "+state.selected:"Browse catalog";
}
function choose(key,column) {
  const isTab=["sample","profile","quality","lineage"].includes(panel);
  explorer.start(key,column===undefined && isTab?panel:"columns",column);
}
function showPanel(name,deferred=false,column,rule) {
  retryCaret=undefined;
  if (job) return;
  const t = current();
  if (!["editor","dashboard","jobs","notebook","workspace","history","columns"].includes(name) && !t) return form.importFiles();
  recent.leave();
  dismissCompletion();
  finder.close();
  if (panel==="editor" && name!=="editor") rememberView();
  if (builder.active) {
    builder.leave();
    if (name==="editor") return selectDraft(state.active);
    const draft=state.drafts[state.active];
    showSQL(draft,draft.sql);
    dropResult();
  }
  if (name==="notebook" && !notebook.snapshot()) return objects.newBook();
  $("catalogReturn")?.remove();
  const wasEditor=panel==="editor";
  panel = name;
  if(wasEditor!==(panel==="editor"))renderTree(panel==="editor");
  objects.show(name);
  $("notebookPanel").hidden=name!=="notebook";
  document.querySelector(".workspace > .bar").hidden=name==="notebook";
  const dashboard=name==="dashboard";
  $("dashboards").setAttribute("aria-pressed",String(dashboard));
  $("dashboard").hidden=!dashboard;
  $("jobs").hidden=name!=="jobs";
  $("queryHistory").hidden=name!=="history";
  document.querySelector(".workbench").classList.toggle("dashboarding",dashboard || ["jobs","workspace","history"].includes(name));
  if (dashboard) $("dashStatus").after($("notice"));
  else {
    if (name==="history") $("historyMain").prepend($("notice"));
    else if (name==="workspace") $("objectBody").prepend($("notice"));
    else $(name==="jobs"?"jobsBody":name==="notebook"?"notebookPanel":"editor").before($("notice"));
    boards.leave();
  }
  $("notice").hidden = true;
  for (const b of document.querySelectorAll("[data-panel]"))
    b.setAttribute("aria-pressed",String(b.dataset.panel===(["sample","profile","lineage","quality"].includes(name)?"columns":name)));
  const inspect = $("inspect");
  inspect.hidden = name==="editor" || name==="notebook";
  $("editor").hidden = name!=="editor";
  inspect.replaceChildren();
  if (name==="history") return historyPanel.show();
  if (name==="workspace") return;
  if (name==="notebook") return notebook.show();
  if (dashboard) return boards.show(deferred);
  if (name==="jobs") return jobs.show();
  if (inspect.hidden) {
    inputs.show(state.drafts[state.active]);
    if (!builder.active && !output && !result) {
      const {found,evicted}=recentResults.take(editorDocument);
      if (found) restoreOutput(found);
      else if (evicted) dropResult("Preview released to save memory. Run again to refresh.");
    }
    paint();
    updateRunLabel();
    return;
  }
  if (!t) {
    inspect.append(node("h2","Local catalog"),
      node("p","Create a schema to organize views or import files to add tables.","catalogHint"),
      button("Create schema",createSchema),button("Import files",()=>form.importFiles()));
    return;
  }
  const source = relationKind(t)==="table" && state.project.sources.find(s=>sourceKey(s)===keyOf(t));
  const view = selectedView();
  renderCatalog({
    state,inspect,t,source,view,panel,openQuery,...explorer.context(panel,column,rule),
    showPanel:(tab,field,check)=>{
      showPanel(tab,false,field,check);
      $("catalogTab-"+tab)?.focus();
    },
    profile:field=>runBatch(request=>runProfile(t,field,msg=>request(msg.sql)),"Profiling column…"),
    createDashboard:()=>boards.create(keyOf(t)),
    startPipeline:()=>builder.startFrom(keyOf(t)),
    remove:()=>removeRelation(source,view),
    searchTag:searchWorkspace,save:saveAnnotation,check:checkQuality,stop:()=>job?.close(),
    sample:sampleColumn=>{
      if (deferred) $("sample").replaceChildren(button("Load sample",()=>showPanel("sample")));
      else {
        let sql=queryOf(t).slice(0,-1);
        if (t.columns.length>150 && t.columns.findIndex(([c])=>c===sampleColumn)>=10) {
          const names=[sampleColumn,...t.columns.slice(0,9).map(([c])=>c)];
          sql="SELECT "+names.map(quoted).join(", ")+" FROM "+schemaSQL(t.layer)+"."+quoted(t.name);
        }
        execute("sample",sql+"\nLIMIT 5",undefined,{sampleColumn});
      }
    }
  });
}

// Rebind the active worker when the first gate is enabled. A disk-backed
// File can become unreadable as soon as its original path is overwritten.
async function protectCurrentInputs(annotations){
  if(job) throw Error("Finish the running query first.");
  const original=state.project;
  if(!original.sources.some(source=>!source.pattern)) return;
  const candidate=new Session(), scan=new AbortController();
  job=candidate;
  busy(true,"Protecting current data…");
  const progress=node("p","Keeping a copy of the current inputs in this tab…");
  progress.setAttribute("role","status");
  progress.append(" ",button("Stop",()=>{scan.abort(Error("Stopped."));candidate.close();}));
  $("actions").before(progress);
  try {
    const next=await protectInputs({...original,annotations},scan.signal);
    if(next.sources===original.sources) return;
    await candidate.start(next);
    for(const definition of engine?.closed?[]:engine?.sessionDefinitions??[]){
      const {view}=await candidate.request({op:"sessionView",...definition});
      (candidate.views??=[]).push(view);
      (candidate.sessionDefinitions??=[]).push(definition);
    }
    if(job!==candidate || original!==state.project || candidate.closed) throw Error("Stopped.");
    engine?.close();
    engine=candidate;
    original.sources=next.sources;
  } finally {
    progress.remove();
    if(engine!==candidate) candidate.close();
    if(job===candidate){job=null;busy(false);}
  }
}
async function saveAnnotation(next) {
  const previous=state.project.annotations;
  // A metadata edit must not reorder the quality tasks in a repair plan.
  const index=previous.findIndex(a=>a.table===next.table && a.column===next.column);
  const updated=previous.slice();
  updated[index<0?updated.length:index]=next;
  const annotations=validateAnnotations(updated,state.catalog);
  const size = data=>new Blob([JSON.stringify(data,null,2)]).size;
  // First opt-in can add schema and layer fields even when a rule shrinks.
  const protect=next.expectations?.some(r=>r.blockRefresh) &&
    !previous.some(a=>a.expectations?.some(r=>r.blockRefresh));
  const declaresKeys=next.primaryKey || next.foreignKeys;
  if ((protect || declaresKeys || size(annotations)>size(previous)) &&
      size(recipe({...state.project,annotations},state.catalog))>maxProjectBytes)
    throw Error("These catalog edits would exceed the 2 MB project limit. Shorten descriptions or remove unused settings.");
  if(protect) await protectCurrentInputs(annotations);
  const rules=list=>list.find(a=>a.table===next.table && a.column===next.column)?.expectations;
  if (JSON.stringify(rules(previous))!==JSON.stringify(rules(annotations)))
    state.quality=state.quality.filter(q=>q.table!==next.table);
  state.project.annotations=annotations;
  drawCatalog();
}

async function checkQuality() {
  if (job) throw Error("Finish the running query first.");
  const key=state.selected;
  const active=!engine || engine.closed?new Session():engine;
  job=active;
  busy(true,"Checking quality…");
  state.quality=state.quality.filter(q=>q.table!==key);
  try {
    if (active!==engine) {
      const started=await active.start(state.project);
      engine=active;
      state.version=started.version;
    }
    const entries=state.project.annotations.filter(a=>a.table===key);
    const results=await runQuality(entries,state.catalog,msg=>active.request(msg));
    if (job===active) {
      state.quality.push(...results);
      state.qualityRun="Table checks";
    }
  } finally {
    if (active!==engine) active.close();
    if (job===active) { job=null; busy(false); drawCatalog(); }
  }
}

function removeRelation(source,view) {
  const key=state.selected;
  const downstream = state.catalog.filter(x=>x.depends.includes(key));
  if (downstream.length) return problem(Error("Remove or edit dependent views first: "+downstream.map(keyOf).join(", ")));
  const incoming=state.project.annotations.filter(a=>a.table!==key && a.foreignKeys?.some(f=>f.source===key));
  if (incoming.length) return problem(Error("Remove the foreign keys referencing this object first in "+
    incoming.map(a=>a.table).join(", ")+" → View relationships."));
  const annotations=state.project.annotations.filter(a=>a.table!==key);
  const warning=annotations.length!==state.project.annotations.length?
    " Its descriptions, tags, keys and expectations will also be removed.":"";
  const detail=view?"This deletes the saved view definition.":"Original files stay on disk.";
  modal("Remove "+key+"?",node("p",detail+" Pipelines that need this "+(view?"view":"table")+" lose their visual settings."+warning));
  $("actions").append(button("Remove",async()=>{
    try {
      await install({...state.project,annotations,sources:state.project.sources.filter(s=>s!==source),
        views:state.project.views.filter(v=>v!==view)});
    } catch(e){problem(e);}
  },"remove"));
}

function selectDraft(index,run=false) {
  if (job) return;
  // On dialog close the focused editor can transiently report a zero range.
  // Let blur capture its real selection before giving the next draft ownership.
  if (document.activeElement!==editor) rememberPosition();
  const draft = state.drafts[index];
  const {found,evicted}=recentResults.take(draft);
  if (builder.active) builder.leave();
  else if (draft!==editorDocument) parkResults();
  if (draft!==editorDocument || run) dropResult(evicted?"Preview released to save memory. Run again to refresh.":undefined);
  if (table(draft.target)) state.selected = draft.target;
  showSQL(draft,draft.sql);
  state.active = index;
  editor.scrollTop = editor.scrollLeft = 0;
  $("context").textContent = draft.parameters?"Enter the parameter values and run the query. Values stay in this tab.":
    draft.note || "Edit the query, run it, then save a view in a schema.";
  $("saveView").disabled = !draft.sql.trim();
  drawCatalog();
  showPanel("editor");
  if (!run && found) restoreOutput(found);
  if (run) execute().then(()=>{
    if (!job && editorDocument===draft && panel==="editor" && document.activeElement===document.body)
      editor.focus({preventScroll:true});
  });
  else {
    editor.focus();
    const position=positions.get(draft);
    if (position) {
      editor.setSelectionRange(...position.selection);
      editorKeys.scroll(position);
    } else editor.setSelectionRange(0,0);
  }
}
function openQuery(draft,run=false,fresh=false) {
  if(draft.layer && !schemaNames(state.project).includes(draft.layer))
    draft={...draft,layer:table(draft.target)?.layer};
  const existing = state.drafts.findIndex(d=>d.folder===undefined && d.original===draft.sql && d.sql===draft.sql && d.title===draft.title &&
    d.querySchema===draft.querySchema && d.originalQuerySchema===draft.querySchema);
  if (existing>=0 && draft.sql && !fresh) return selectDraft(existing,run);
  if (state.drafts.length>=maxDrafts) {
    // A catalog change may already have committed. Show it even when there
    // is no room for the usual generated preview query.
    drawCatalog();
    dropResult();
    showPanel("editor");
    return problem(Error("Query limit reached. Delete a saved query in Workspace before opening a new one."));
  }
  state.drafts.push({...draft,original:draft.sql,originalQuerySchema:draft.querySchema});
  saving.changed(true);
  selectDraft(state.drafts.length-1,run);
}
function queryTable() {
  const t = current();
  if (!t) return;
  const source=relationKind(t)==="table";
  openQuery({title:"Query "+keyOf(t),target:keyOf(t),sql:queryOf(t),layer:source?(t.layer==="bronze"?"silver":t.layer):t.layer==="silver"?"gold":t.layer,
    note:t.columns.length>150?"Wide table · Showing the first ten columns. Select up to 150 columns.":
      source?"Original file · Review columns and check for repeats, or edit the SQL to create a view.":
      "Saved view · "+keyOf(t)},true);
}

function reset(restart=true) {
  edits.clear();
  refreshState.reset();
  explorer.reset();
  saving.disconnect({clear:restart});
  historyPanel.reset();
  dismissCompletion();
  inputs.show(null);
  objects.restore();
  notebook.restore();
  attempts.reset();
  jobs.reset();
  const retiring = job;
  job = null;
  retiring?.close();
  engine?.close();
  recentResults=queryPreviews();
  engine = null;
  $("planGuide").close();
  profiler.clear();
  builder.clear();
  boards.restore();
  dismiss();
  clearDownloads();
  versions.reset();
  identity.reset();
  Object.assign(state,{project:blank(),quality:[],lastFullSQL:null,qualityRun:null,catalog:[],selected:"",version:"",drafts:[],snippets:[],active:0,tutorial:null});
  $("catalogKind").value=$("find").value = "";
  showSQL(null,"");
  $("notice").textContent = $("details").textContent = "";
  $("notice").hidden = true;
  $("inspect").replaceChildren();
  dropResult();
  if (restart) openQuery({title:"New query",sql:"",note:"Import files to create tables, or write a SELECT query."});
  else {
    $("examples").replaceChildren();
    $("context").textContent = "";
    paint();
    drawCatalog();
  }
  busy(false,"Ready to connect");
}

$("sql").oninput = event => {
  diagnostic=null;
  retryCaret=undefined;
  if (builder.active) return builder.edit();
  paint();
  const draft = state.drafts[state.active];
  // A range restored by Undo is not a request to run a fragment.
  if (event.inputType==="historyUndo" || event.inputType==="historyRedo")
    diagnostic={draft,start:editor.selectionStart,end:editor.selectionEnd};
  inputs.show(draft);
  updateRunLabel();
  $("context").textContent = "Custom query · Run to refresh results.";
  objects.edit();
  $("notice").hidden = true;
  $("saveView").disabled = !editor.value.trim();
  if (output) delete output.failure;
  if (!keepPreview("Previous run · SQL edited")) dropResult();
};
function selectedSQL() {
  if (highlighted(state.drafts[state.active])) return "";
  diagnostic=null;
  if (builder.active || editor.selectionStart===editor.selectionEnd) return "";
  const sql=editor.value.slice(editor.selectionStart,editor.selectionEnd);
  return sql.trim()?sql:"";
}
function runLabel() {
  if (builder.active) return "Run";
  const limit=rowLimit();
  $("limitLabel").textContent="Limit "+limit;
  $("runOptions").title="Run options · Preview up to "+limit+" rows";
  for (const choice of $("previewLimits").children)
    choice.setAttribute("aria-pressed",String(Number(choice.value)===limit));
  const single=singleStatement.has(state.drafts[state.active]);
  $("allStatements").setAttribute("aria-pressed",String(!single));
  $("currentStatement").setAttribute("aria-pressed",String(single));
  return selectedSQL()?"Run selection":single || retryCaret!==undefined?"Run statement":"Run";
}
disclosure($("runOptions"),$("runChoices"));
$("previewLimits").onkeydown=e=>{
  if (e.key!=="ArrowLeft" && e.key!=="ArrowRight") return;
  e.preventDefault();
  const group=e.currentTarget;
  const next=e.key==="ArrowRight"?e.target.nextElementSibling || group.firstElementChild:
    e.target.previousElementSibling || group.lastElementChild;
  next.focus();
};
for (const choice of $("previewLimits").children) choice.onclick=()=>{
  if (job || builder.active) return;
  previewLimits.set(state.drafts[state.active],Number(choice.value));
  editor.focus({preventScroll:true});
  updateRunLabel();
};
for (const id of ["allStatements","currentStatement"]) $(id).onclick=()=>{
  if (job || builder.active) return;
  const draft=state.drafts[state.active];
  retryCaret=undefined;
  if (id==="currentStatement") singleStatement.add(draft);
  else singleStatement.delete(draft);
  editor.focus({preventScroll:true});
  updateRunLabel();
};
function updateRunLabel() {
  if (job || builder.active) return;
  const text=runLabel();
  if ($("run").textContent!==text) $("run").textContent=text;
  $("run").setAttribute("aria-label",text);
}
function runEditor(once=false) {
  if (builder.active) return execute();
  edits.separate();
  const pending=retryCaret;
  retryCaret=undefined;
  const selection=selectedSQL();
  const sql=selection || editor.value;
  if (!sql.trim()) {
    editor.focus();
    return problem(Error("Enter a SQL query to run."));
  }
  if (!selection && (once || pending!==undefined || singleStatement.has(state.drafts[state.active])))
    return execute("run",sql,undefined,{caret:pending??editor.selectionStart});
  let parameters;
  try {parameters=inputs.bind(sql);}
  catch (error) {
    if (!keepPreview("Previous run · Check parameters")) dropResult("Check the parameter values and run again.");
    return problem(error);
  }
  const record=historyPanel.start(sql,state.drafts[state.active].title,parameters,{selection:!!selection,querySchema:activeSchema()});
  return execute("run",sql,undefined,{parameters,record,selection:!!selection});
}
// Keep a one-off scope while correcting a parameter, until returning to SQL.
editor.addEventListener("focus",()=>{retryCaret=undefined;});
for (const event of ["select","selectionchange","keyup","pointerup","focus"])
  editor.addEventListener(event,updateRunLabel);
$("querySnippets").onclick=()=>openSnippets(editor);
$("insertParameter").onclick=()=>inputs.insert(editor);
const revealControl=el=>el.scrollIntoView({block:"nearest",inline:"nearest"});
$("queryParameters").addEventListener("focusin",e=>revealControl(e.target));
editor.addEventListener("focus",()=>revealControl(editor));
$("jumpResults").onclick=()=>{
  const target=$("results").querySelector('tbody td[tabindex="0"]') ||
    $("results").querySelector(".previewTools input");
  target?.focus();
  target?.scrollIntoView({block:"center",inline:"nearest"});
};
$("jumpSQL").onclick=()=>{
  editor.focus({preventScroll:true});
  editor.scrollIntoView({block:"center",inline:"nearest"});
};

// Inert parameter controls lose focus during execution. Respect any
// validation target or new focus chosen while the worker was running.
async function runFromField(field,once) {
  await runEditor(once);
  if (!field.isConnected || document.querySelector("dialog[open]")) return;
  if (document.activeElement===document.body && field!==editor) field.focus({preventScroll:true});
  const active=document.activeElement,notice=$("notice");
  if (active!==editor && !$("queryParameters").contains(active)) return;
  revealControl(active);
  const bounds=active.getBoundingClientRect();
  const margin=parseFloat(getComputedStyle(active).scrollMarginTop) || 0;
  if (!notice.hidden) {
    const up=Math.min(margin+8-notice.getBoundingClientRect().top,innerHeight-10-bounds.bottom);
    if (up>0) window.scrollBy(0,-up);
  } else if (active===field && !previous()) {
    const row=$("results").querySelector("tbody tr");
    if (!row) return;
    const down=Math.min(row.getBoundingClientRect().bottom+10-innerHeight,bounds.top-margin-8);
    if (down>0) window.scrollBy(0,down);
  }
}
$("queryParameters").onkeydown=e=>{
  if (!e.isComposing && e.key==="Enter" && e.target.matches("input") && !job) {
    e.preventDefault();
    runFromField(e.target,(e.ctrlKey || e.metaKey) && e.shiftKey);
  }
};
$("formatSQL").onclick=()=>formatInput(editor);
editor.onkeydown = e => {
  if (!job && !builder.active) {
    if (!e.defaultPrevented && !e.isComposing && e.key==="Escape" && !$("sqlFind").hidden) {
      e.preventDefault();
      finder.close();
      return;
    }
    if (editorKeys.shortcut(e) || finder.shortcut(e)) return;
  }
  if (!builder.active && formatShortcut(e)) {
    e.preventDefault();
    if (!job) formatInput(editor);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key==="Enter") {
    e.preventDefault();
    if (!job && !$("run").disabled) {
      if (builder.active) runEditor(e.shiftKey);
      else runFromField(editor,e.shiftKey);
    }
  }
};
$("run").onclick = () => job?job.close():runEditor();
$("queryPlan").onclick = () => !previous() && historyPanel.measure(result.sql,{parameters:result.parameters,querySchema:result.querySchema});
function closePlan() {
  if (job && !job.closed) job.close();
  $("planGuide").close();
  profiler.clear();
}
$("closePlan").onclick = closePlan;
$("planGuide").oncancel = e=>{e.preventDefault();closePlan();};
$("download").onclick = () => !previous() && execute("export",result.sql,undefined,{parameters:result.parameters,querySchema:result.querySchema});
$("chart").onclick = () => renderResult($("chart").getAttribute("aria-pressed")!=="true");
$("nameResult").onclick=()=>{
  if (!result || job || previous()) return;
  const {sql}=result;
  const name=textbox("my_result");
  modal("Create session view",field("View name",name),
    node("p","Use session."+name.value+" in SQL or a notebook. This view reruns its query. Closing, stopping or replacing the engine clears session views."),
    node("pre",sql,"readout"));
  name.oninput=()=>{name.closest("label").nextElementSibling.textContent="Use session."+name.value+" until the engine stops or the workspace changes.";};
  action("Cancel",dismiss);
  action("Create view",async()=>{
    await runBatch(async(_,closed,worker)=>{
      const {view}=await worker.request({op:"sessionView",name:name.value.trim(),sql,querySchema:result.querySchema});
      if (closed()) return;
      (worker.views??=[]).push(view);
      (worker.sessionDefinitions??=[]).push({name:view.name,sql,querySchema:result.querySchema});
      dismiss();
      $("context").textContent="Created session."+view.name+" · Available in this session only";
    },"Creating session view…");
  },"accent");
  name.select();
};
$("details").onclick = () => modal("Query details",
  node("p","DuckDB "+state.version+" · "+result.ms+" ms · "+(result.more?"First "+result.rows.length+" rows":result.rows.length+(result.rows.length===1?" row shown":" rows shown"))+
    (result.querySchema?" · Schema "+result.querySchema:"")+
    (result.status?" · Filtered to "+result.status:"")+
    (result.columnCount || result.allColumns?" · "+result.fields.length+" of "+(result.columnCount || result.allColumns.length)+" columns":"")),
  node("h3","Direct inputs"),node("p",result.depends.join(", ") || "No catalog tables"),
  node("h3",result.status?"Base query before the preview filter":result.scope || (result.selection?"Executed selection":"Executed SQL")),node("pre",result.sql,"readout"),
  node("p",previous()?"These rows belong to a previous run. Run the current SQL to export.":"Parquet export reruns the full query with all columns and their original data types."));
function newQuery() {
  const [first]=state.drafts;
  if (recent.visible() && state.drafts.length===1 && first.folder===undefined && !first.sql && !first.original)
    return selectDraft(0);
  openQuery({title:"New query "+(state.drafts.length+1),sql:"",target:state.selected});
}
$("newQuery").onclick=newQuery;
$("reset").onclick = () => {
  const draft = state.drafts[state.active];
  function restore() {
    if (state.drafts[state.active]!==draft) return;
    dropResult();
    edits.forget(draft);
    draft.sql = draft.original;
    draft.parameters=draft.originalParameters;
    draft.querySchema=draft.originalQuerySchema;
    describeScope();
    saving.changed(true);
    const t=table(draft.target);
    selectDraft(state.active,draft.folder===undefined && !draft.querySchema && !!t && draft.sql===queryOf(t));
  }
  if (!objects.dirty(draft)) return restore();
  modal("Reset query?",node("p",(draft.original?"Restore the original SQL, schema and parameter types?":"Clear this draft?")+
    " Your edits will be discarded. This cannot be undone."));
  const cancel=action("Cancel",dismiss);
  action("Reset query",()=>{dismiss();restore();},"remove");
  cancel.focus();
};
$("examples").onchange = () => {
  const i = Number($("examples").value);
  const draft = state.drafts[i];
  selectDraft(i,draft.folder===undefined && !draft.querySchema && state.project.demo && demoQueries.some(q=>q.sql===draft.sql));
};
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText(editor.value); $("copy").textContent = "Copied"; }
  catch { editor.select(); $("copy").textContent = "Use Ctrl/Cmd + C"; }
  setTimeout(()=>$("copy").textContent = "Copy SQL",1600);
};
$("find").oninput = $("catalogKind").onchange = ()=>drawCatalog();
$("createSchema").onclick = createSchema;
$("browse").onclick = () => $("browse").setAttribute("aria-expanded",String($("browse").getAttribute("aria-expanded")!=="true"));
$("layerBadge").onclick = () => showPanel("lineage");
$("resultLineage").onclick = () => {
  const key=result?.depends[0];
  if (table(key)) explorer.start(key,"lineage");
};
$("queryTable").onclick = queryTable;
for (const b of document.querySelectorAll("[data-panel]")) b.onclick = () => showPanel(b.dataset.panel);
function searchWorkspace(initialTag="") {
  workspaceSearch(objects.sources,(find,filters)=>{
    const results=filters?[]:objects.search(find);
    for (const {t,column,hint} of catalogMatches(state,find,filters)) {
      const key=keyOf(t);
      const b = button(key,()=>{dismiss();$("catalogKind").value=$("find").value="";explorer.start(key,"columns",column);});
      b.append(node("small",hint || t.columns.slice(0,5).map(c=>c[0]).join(", ")));
      const field=column?.toLowerCase();
      const exact=field && (find===field || find===key+"."+field);
      const rank=find===key || find===t.name ? 1 : exact ? 2 : key.includes(find)?3:4;
      results.push({rank,button:b});
    }
    return results.sort((a,b)=>a.rank-b.rank).map(r=>r.button);
  },state,initialTag);
}
$("searchAll").onclick=()=>searchWorkspace();
document.addEventListener("keydown",e=>{
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="s") {
    e.preventDefault();
    if (!document.querySelector("dialog[open]")) $("saveProject").click();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="k" && !document.querySelector("dialog[open]")) {
    e.preventDefault(); $("searchAll").click();
  }
});
$("about").onclick = form.about;
$("project").onclick = form.project;
$("dashboards").onclick = ()=>boards.open().catch(problem);
$("queryStatus").onclick = () => ($("saveStatus").hidden?$("saveProject"):$("saveStatus")).click();
$("saveProject").onclick = () => {try {form.saveProject();} catch(e) {problem(e);}};
$("newData").onclick = $("import").onclick = () => form.importFiles();
$("refresh").onclick = () => state.project.folder?form.folder(true):form.replaceFiles();
$("saveView").onclick = () => form.saveView().catch(problem);
$("trace").onclick = () => openQuery(demoQueries[1],true);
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
window.addEventListener("pagehide",()=>{recent.cancel();reset(false);});
window.addEventListener("pageshow",event=>{if (event.persisted) {
  reset();
  if (local) showPanel("jobs");
  else if(window.localNotebook) showPanel("notebook");
  else recent.start().catch(problem).finally(saving.discover);
}});
if (/Mac|iPhone|iPad/.test(navigator.platform)) {
  $("searchAll").querySelector("kbd").textContent = "⌘ K";
  $("shortcut").textContent = "⌘ + Enter to run";
  $("statementHint").textContent="⌘ + Shift + Enter runs the current statement once.";
}
reset();
if (local) showPanel("jobs");
else if(window.localNotebook) install(examples(),{replace:true}).then(()=>showPanel("notebook")).catch(problem);
else recent.start().catch(problem).finally(saving.discover);
