import {markerNames} from "./parameters.js";
import { projectDialogs } from "./project-dialogs.js";
import { $, action, dismiss, download, field, modal, node, select, textbox } from "./ui.js";
import { importDialog } from "./import-files.js";
import { folderDialog } from "./folders.js";
import { keyOf, validateName } from "./project.js";
import { binary } from "./engine.js";

const note = text => node("p",text);
const readout = text => node("pre",text,"readout");

export function dialogs(state, options) {
  const {install}=options;
  const folder=(refresh=false,keep,replace)=>folderDialog(state,options,refresh,keep,replace);
  const importFiles=initial=>importDialog(state,options,folder,initial);

  function saveView(cellSql) {
    const fromCell=typeof cellSql==="string";
    const draft = fromCell?{}:state.drafts[state.active];
    const layer = select([["silver","Silver"],["gold","Gold"]],draft.layer ||
      (draft.target?.startsWith("gold.") ? "gold" : "silver"));
    const name = textbox(draft.name || "");
    const sql = fromCell?cellSql:$("sql").value;
    if (markerNames(sql).length) {
      modal("Parameters in a view",note("A view needs self-contained SQL. Remove the parameters or keep this SQL as a query or notebook cell."));
      action("Back",dismiss);
      return;
    }
    const warning = note("");
    modal("Save as view",note("Keep this query in the current session. Save the project to reuse it after closing."),
      field("Layer",layer),field("View name",name),warning,readout(sql));
    const submit = action("Save view",async()=>{
      const view = {layer:layer.value,name:name.value.trim(),sql};
      validateName(view.name);
      const views = state.project.views.slice();
      const index = views.findIndex(t=>keyOf(t)===keyOf(view));
      if (index >= 0) views[index] = {...views[index], ...view};
      else views.push(view);
      const focus=keyOf(view);
      const ownDefinition=draft.folder===undefined && draft.target===focus && draft.name===view.name && draft.layer===view.layer;
      await install({...state.project,views},{focus,validate:true,fromCell,definition:ownDefinition?draft:null});
    },"accent");
    function check() {
      const key = layer.value+"."+name.value.trim();
      const exists = state.project.views.some(t=>keyOf(t)===key);
      warning.textContent = exists?"This replaces "+key+" and updates its downstream views.":"";
      submit.textContent = exists?"Replace view":"Save view";
    }
    layer.onchange = name.oninput = check;
    check();
    name.focus();
  }

  function about() {
    modal("About datavibes",note("A local SQL workspace by Austin P. Fenerty. Inspired by the Databricks SQL editor. Independent of Databricks."),
      node("h3","Start with your files"),
      note("Import CSV or Parquet into Bronze. Use Pipeline to prepare a Silver view and summarize it in Gold. Run previews after making changes. Save the project to keep your settings, drafts, and views."),
      node("h3","Privacy and limits"),
      note((window.localJobs || window.localNotebook)?"This temporary window has no crash recovery. Save edits to a file. Reviewed Python and dbt code runs with your permissions. Check where your job folder syncs.":"This early build is for public or synthetic data. The app runs in your browser without a remote query service. Autosave and crash recovery start off. Manage plain-text browser copies under Project → Recovery copies. Extensions, device caches and folder sync are outside the app’s control."),
      note("Queries have a 60-second timeout. Large scans, sorts, and exports may exceed memory. Exports run the full SQL again, so time-dependent results can change."),
      note("Engine · DuckDB "+(state.version || "starting")));
    action("Open-source notices",()=>download(binary("notices"),"datavibes-notices.txt"));
  }
  return {importFiles,saveView,about,folder,...projectDialogs(state,{...options,folder})};
}
