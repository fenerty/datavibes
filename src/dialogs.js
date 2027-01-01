import {markerNames} from "./parameters.js";
import { projectDialogs } from "./project-dialogs.js";
import { $, action, dismiss, download, field, modal, node, select, textbox } from "./ui.js";
import { importDialog } from "./import-files.js";
import { folderDialog } from "./folders.js";
import { keyOf, validateName } from "./project.js";
import { addSchema, relationKind, schemaNames } from "./schemas.js";
import {catalogImpact} from "./catalog-impact.js";
import { binary } from "./engine.js";

const note = text => node("p",text);
const readout = text => node("pre",text,"readout");

export function dialogs(state, options) {
  const {install}=options;
  const folder=(refresh=false,keep,replace)=>folderDialog(state,options,refresh,keep,replace);
  const importFiles=initial=>importDialog(state,options,folder,initial);
  // Scope the return route to this dialog. Canceling it cannot redirect
  // a subsequent header import or the next project.
  function importForJob() {
    const route={...options,install:(project,args)=>install(project,{...args,createJob:true})};
    importDialog(state,route,(...args)=>folderDialog(state,route,...args));
  }

  function createSchema(commit) {
    const name=textbox("");
    name.removeAttribute("maxlength");
    name.placeholder="sales";
    const help=node("p","Use letters, numbers or underscores. Names are stored in lowercase."+
      (state.project.schemas?"":" New project files will require version 23 or later."),"catalogHint");
    help.id="schemaHelp";
    name.setAttribute("aria-describedby",help.id);
    modal("Create schema",field("Schema name",name),help);
    action("Cancel",dismiss);
    const submit=action("Create",()=>{
      const schema=name.value.trim().toLowerCase();
      try {
        commit(addSchema(state.project,schema),schema);
      } catch (error) {
        name.focus();
        throw error;
      }
    },"accent");
    name.onkeydown=e=>{
      if (e.key==="Enter" && !e.isComposing) {
        e.preventDefault();
        submit.click();
      }
    };
    name.oninput=()=>{$("error").hidden=true;};
    name.focus();
  }

  function replacement(key) {
    const {downstream}=catalogImpact({catalog:state.catalog},key);
    if (!downstream.length) return "This replaces "+key+".";
    const names=downstream.slice(0,3).map(t=>t.table).join(", ");
    const more=downstream.length>3?" and "+(downstream.length-3)+" more":"";
    return "This replaces "+key+" and updates "+names+more+".";
  }

  async function saveView(cellSql) {
    const fromCell=typeof cellSql==="string";
    const draft = fromCell?{}:state.drafts[state.active];
    const schemas=schemaNames(state.project);
    const target=draft.target?.split(".")[0];
    const suggested=[draft.layer,draft.querySchema,target==="gold"?"gold":undefined,"default","silver",target]
      .find(key=>schemas.includes(key)) ?? schemas[0];
    const layer = select(schemas.map(schema=>[schema,schema]),suggested);
    const name = textbox(draft.name || "");
    name.removeAttribute("maxlength");
    let sql = fromCell?cellSql:$("sql").value;
    if (markerNames(sql).length) {
      modal("Parameters in a view",note("A view needs self-contained SQL. Remove the parameters or keep this SQL as a query or notebook cell."));
      action("Back",dismiss);
      return;
    }
    if(draft.querySchema){
      const resolved=await options.runBatch((_,closed,worker)=>
        worker.request({op:"qualify",sql,querySchema:draft.querySchema}),"Resolving view inputs…");
      sql=resolved.sql;
    }
    const warning = node("p",null,"viewTarget");
    warning.setAttribute("role","status");
    modal("Save as view",note(draft.querySchema?
      "Short table names use "+draft.querySchema+". Review the qualified SQL before saving.":
      "Save the project to reuse this view after closing."),
      field("Schema",layer),field("View name",name),warning,readout(sql));
    action("Cancel",dismiss);
    const submit = action("Save view",async()=>{
      const view = {layer:layer.value,name:name.value.trim(),sql};
      validateName(view.name);
      const views = state.project.views.slice();
      const index = views.findIndex(t=>keyOf(t)===keyOf(view));
      if (index >= 0) views[index] = {...views[index], ...view};
      else views.push(view);
      const focus=keyOf(view);
      const ownDefinition=draft.folder===undefined && draft.target===focus && draft.name===view.name && draft.layer===view.layer;
      const project={...state.project,views};
      if (view.layer==="bronze" && !project.schemas) project.schemas=[...schemas];
      await install(project,{focus,validate:true,fromCell,definition:ownDefinition?draft:null});
    },"accent");
    function check() {
      const key = layer.value+"."+name.value.trim();
      const existing=state.catalog.find(t=>keyOf(t)===key);
      const blocked=existing && relationKind(existing)==="table";
      const upgrade=layer.value==="bronze" && !state.project.schemas;
      warning.textContent = blocked?"A table named "+key+" already exists. Choose another name.":
        existing?replacement(key):
        (name.value.trim()?"New view · "+key:"")+(upgrade?" New project files will require version 23 or later.":"");
      warning.hidden=!warning.textContent;
      submit.disabled=!!blocked;
      submit.textContent = existing && !blocked?"Replace view":"Save view";
      $("error").hidden=true;
    }
    layer.onchange = name.oninput = check;
    check();
    name.focus();
  }

  function about() {
    modal("About datavibes",note("A local SQL workspace by Austin P. Fenerty. Inspired by the Databricks SQL editor. Independent of Databricks."),
      node("h3","Start with your files"),
      note("Import CSV, TSV, JSON Lines or Parquet into a schema. Use Pipeline to prepare data, save a view or summarize results. Run previews after making changes. Save the project to keep your settings, drafts, and views."),
      node("h3","Privacy and limits"),
      note((window.localJobs || window.localNotebook)?"This temporary window has no crash recovery. Save edits to a file. Reviewed Python and dbt code runs with your permissions. Check where your job folder syncs.":"This early build is for public or synthetic data. The app runs in your browser without a remote query service. Autosave and crash recovery start off. Manage plain-text browser copies under Project → Recovery copies. Extensions, device caches and folder sync are outside the app’s control."),
      note("Queries have a 60-second timeout. Large scans, sorts, and exports may exceed memory. Exports run the full SQL again, so time-dependent results can change."),
      note("Engine · DuckDB "+(state.version || "starting")));
    action("Open-source notices",()=>download(binary("notices"),"datavibes-notices.txt"));
  }
  return {importFiles,importForJob,saveView,createSchema,about,folder,...projectDialogs(state,{...options,folder})};
}
