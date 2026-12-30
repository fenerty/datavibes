import {$,action,dialogSignal,dismiss,field,modal,node,select,textbox} from "./ui.js";
import {dashboardKey} from "./dashboard-source.js";
import {keyOf} from "./project.js";
import {equalName} from "./workspace.js";
import {checkDatasetName,readDatasets} from "./dashboard-data.js";
import {hasDatasetDraft} from "./dashboard-datasets.js";
import {dashboardName} from "./dashboard-editor.js";
import {operations,widget} from "./dashboard-presets.js";
import {validateBoards} from "./dashboard-model.js";
import {dashboardSQL} from "./dashboard-sql.js";

// A textarea normalizes Windows and classic Mac line endings on assignment.
// Compare with the editor representation, preserving the saved source verbatim.
export const editorText=sql=>sql.replace(/\r\n?/g,"\n");

function unavailable(reason,save=false){
  modal("Add to dashboard",node("p",reason));
  action("Back to query",dismiss);
  if(save) action("Save query",()=>{dismiss();$("saveQuery").click();},"accent");
}

function unique(base,taken,join=" "){
  let name=base;
  for(let i=2;taken(name);i++) name=base+join+i;
  return name;
}

// Transfer a definition, never the grid or the preview chart's row order.
export function addChart(state,{draft,result,kind,measure,current,runBatch,hasSessionViews,stop,destination,check,commit}){
  if(result.batch || result.selection || result.partial)
    return unavailable("Run one full saved query. Selected SQL and multi-statement results are temporary.");
  if(result.parameters?.length)
    return unavailable("Add to dashboard cannot copy query parameters. Use Edit → Data on the dashboard to set defaults for this SQL.");
  const sources=result.depends.map(key=>state.catalog.find(t=>keyOf(t)===key));
  if(!sources.length || sources.some(t=>!t))
    return unavailable("Use a project table or saved view. Session views are temporary and cannot supply a dashboard.");
  if(!draft || draft.folder===undefined || draft.sql!==draft.original || draft.querySchema!==draft.originalQuerySchema)
    return unavailable("Save this query in Workspace, then choose Add to dashboard again.",true);
  const group=result.fields[0],sql=result.sql,project=state.project;
  const fresh=()=>current() && project===state.project && draft===state.drafts[state.active] &&
    draft.querySchema===result.querySchema && draft.querySchema===draft.originalQuerySchema &&
    draft.folder!==undefined && sql===editorText(draft.sql) && draft.sql===draft.original &&
    draft.viz?.kind===kind && !draft.viz.table && draft.viz.field===measure;
  if(!fresh()) return unavailable("Run the saved query again and select a chart with a unique measure.");

  const items=state.boards?.items || [];
  const target=select([["","Create new dashboard"],...items.map((b,i)=>[i,b.name])]);
  const base=draft.title.slice(0,72).trim() || "Dashboard";
  const name=textbox(unique(base,v=>items.some(b=>equalName(b.name,v))));
  name.maxLength=80;
  const folder=destination(),create=node("div",null,"dashCreate");
  create.append(field("Dashboard name",name));
  if(folder.options.length>1) create.append(field("Destination",folder));
  const page=select([]),pageField=field("Page",page);
  const dataset=textbox(""),title=textbox(draft.title.slice(0,120));
  title.maxLength=120;
  const op=select(operations.filter(([id])=>["sum","avg","min","max"].includes(id)),"sum");
  const controls=node("div",null,"dashCreate");
  controls.append(field("Dataset name",dataset),field("Widget title",title));
  const summary=node("p",null,"dvSelection");
  const details=node("div",null,"dashForm chartTransfer");
  details.append(field("Dashboard",target),create,pageField,controls,field("Aggregation",op),summary);
  const note=node("p"),status=node("small");
  status.setAttribute("role","status");
  status.className="transferStatus";
  const existing=()=>target.value===""?null:items[Number(target.value)];
  let suggested;
  function describe(){
    summary.textContent=kind+" · "+op.selectedOptions[0].textContent+" of "+measure+" by "+group+
      " · Up to 100 groups, ascending";
  }
  function update(){
    const board=existing();
    create.hidden=!!board;
    pageField.hidden=!board?.pages;
    page.replaceChildren(...(board?.pages || []).map((v,i)=>new Option(v,i)));
    page.value=String(board?.page ?? 0);
    if(!dataset.value || dataset.value===suggested){
      let id=base.toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"").slice(0,54);
      if(!id || /^\d/.test(id)) id="query_"+id;
      suggested=unique(id,v=>board?.datasets?.some(d=>d.name===v),"_");
      dataset.value=suggested;
    }
    note.textContent="Editable SQL copy · All query rows, without preview filters or sorting."+
      (board?" Existing dashboard filters and saved exports exclude this copy.":"");
  }
  target.onchange=update;op.onchange=describe;
  update();describe();
  details.append(note);
  modal("Add to dashboard",details);
  $("actions").prepend($("error"),status);
  const signal=dialogSignal();
  let checking=false,cancelled=false;
  const cancel=action("Cancel",()=>{
    if(checking){cancelled=true;stop();}
    dismiss();
  });
  action("Add to dashboard",async()=>{
    if(checking || signal.aborted) return;
    const board=existing();
    if(!fresh()) throw Error("Run your saved query again before adding a chart.");
    if(!board && items.length>=12) throw Error("This project has 12 dashboards. Choose an existing dashboard.");
    if(board && hasDatasetDraft(board)) throw Error("Apply or discard this dashboard’s dataset draft first.");
    if(board?.widgets.length>=16) throw Error("This dashboard has 16 visualizations. Choose another dashboard.");
    const id=dataset.value.trim(),label=title.value.trim();
    if(board?.datasets?.length>=8) throw Error("This dashboard has eight datasets. Choose another dashboard.");
    checkDatasetName(id,new Set(board?.datasets?.map(d=>d.name)));
    if(!label || /[\x00-\x1f\x7f]/.test(label)) throw Error("Enter a widget title up to 120 characters.");
    const next=board?{...board}:{name:dashboardName(name.value,items.map(b=>b.name)),source:dashboardKey(sources[0]),filters:[],widgets:[]};
    if(!board && Number(folder.value)) next.folder=Number(folder.value);
    if(next.pages) next.page=Number(page.value);
    const index=board?items.indexOf(board):items.length;
    status.textContent="Checking the full query…"+(hasSessionViews?" Stopping clears temporary session views.":"");
    cancel.textContent="Stop";
    checking=true;
    try {
      const attempt=runBatch(async(read,closed,worker)=>{
        const qualified=result.querySchema ? await worker.request({op:"qualify",querySchema:result.querySchema,sql}) : {sql};
        const parsed=await worker.request({op:"dashboardDataset",sql:qualified.sql,checkRows:true});
        const datasets=readDatasets([...(next.datasets || []),{name:id,...parsed}]);
        const copy=datasets.at(-1);
        const table={...copy,layer:"dataset"};
        const chart=widget(table,kind.toLowerCase(),{title:label,group,measure,op:op.value,limit:100,sort:"label"});
        if(!next.widgets.some(w=>(w.page ?? 0)===(next.page ?? 0))) chart.width="full";
        if(next.page) chart.page=next.page;
        next.datasets=[...(next.datasets || []),copy];
        next.widgets=[...next.widgets,chart];
        const list=items.slice();
        list[index]=next;
        const candidate={active:index,items:list};
        validateBoards(candidate,state.catalog);
        check(candidate);
        await read(dashboardSQL(table,chart));
      },"Checking dashboard query…");
      // The regular Stop control is behind this modal.
      cancel.disabled=false;
      await attempt;
    } catch(error){
      if(!cancelled && !signal.aborted) throw error;
      return;
    } finally {
      checking=false;
      cancel.textContent="Cancel";
      status.textContent="";
    }
    if(signal.aborted || !fresh() || board && state.boards?.items[index]!==board) return;
    dismiss();
    await commit(board,next);
  },"accent");
  target.focus();
}
