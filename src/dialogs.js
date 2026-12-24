import { $, action, button, clearDownloads, dismiss, download, field, modal, node, picker, problem, select, textbox } from "./ui.js";
import { examples, keyOf, parseRecipe, recipe, suggest, validateName } from "./project.js";
import { binary } from "./engine.js";

const note = text => node("p",text);
const readout = text => node("pre",text,"readout");
const formatOf = file => file?.name.split(".").pop().toLowerCase();
const preview = spec => readout(JSON.stringify(spec,null,2));
const maxProjectBytes = 2_000_000;

export function dialogs(state, {install, reset}) {
  function importFiles(initial=[]) {
    const fileInput = picker(".csv,.parquet",true);
    const list = node("div");
    const replacing = state.project.demo;
    modal("Import local files",note(replacing
      ? "Importing starts a new project and replaces the cycling example. Save any changes you want to keep first."
      : "Add original files as read-only Bronze tables. CSV files need a header row. CSV values start as text."),
      field("Choose CSV or Parquet files",fileInput),list,
      note("Use public or synthetic data while testing. Files are read on this device. Cloud folders may sync separately."));
    let rows = [];
    function load(files) {
      const used = new Set(replacing?[]:state.project.sources.map(t=>t.name));
      rows = [];
      list.replaceChildren();
      for (const file of files) {
        const input = textbox(suggest(file.name,used));
        rows.push({file,input});
        list.append(field(file.name+" → bronze",input));
      }
      submit.disabled = !rows.length;
    }
    fileInput.onchange = () => load(fileInput.files);
    const submit = action("Import to Bronze",async()=>{
      const added = rows.map(({file,input})=>{
        const name = input.value.trim();
        validateName(name);
        const format = formatOf(file);
        if (!["csv","parquet"].includes(format)) throw Error("Use an uncompressed CSV or Parquet file.");
        return {name,file,format};
      });
      const base = replacing?{sources:[],views:[]}:state.project;
      await install({...base,sources:[...base.sources,...added]},{
        replace:replacing,imported:true,focus:"bronze."+added[0].name
      });
    },"accent");
    load(initial);
  }

  function saveView() {
    const draft = state.drafts[state.active];
    const layer = select([["silver","Silver"],["gold","Gold"]],draft.layer ||
      (draft.target?.startsWith("gold.") ? "gold" : "silver"));
    const name = textbox(draft.name || "");
    const sql = $("sql").value;
    const warning = note("");
    modal("Save as view",note("Keep this query in the current session. Save the project to reuse it after closing."),
      field("Layer",layer),field("View name",name),warning,readout(sql));
    const submit = action("Save view",async()=>{
      const view = {layer:layer.value,name:name.value.trim(),sql};
      validateName(view.name);
      const views = state.project.views.slice();
      const index = views.findIndex(t=>keyOf(t)===keyOf(view));
      if (index >= 0) views[index] = view;
      else views.push(view);
      await install({...state.project,views},{focus:keyOf(view),validate:true});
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

  function saveProject() {
    const spec = recipe(state.project,state.catalog);
    const json = JSON.stringify(spec,null,2);
    if (new Blob([json]).size > maxProjectBytes) throw Error("Project exceeds 2 MB. Save fewer or narrower views.");
    modal("Save project",note("Review before saving. This file includes column names and types, table names suggested from filenames, and saved SQL. Filter values and other text in the SQL can reveal private information. Input rows, results, drafts, and control settings are excluded."),
      note(spec.sample?"The built-in cycling files will reconnect automatically.":
        "Keep your original files. You’ll select them again when opening this project."),preview(spec));
    action("Download project",()=>{download(json,"workspace.datavibes.json");dismiss();},"accent");
  }

  function openProject() {
    const input = picker(".json");
    modal("Open project",field("Choose a datavibes project",input),
      note("Read the SQL before reconnecting any files. Open only projects you trust."));
    action("Review project",async()=>{
      const file = input.files[0];
      if (!file || file.size>maxProjectBytes) throw Error("Choose a project up to 2 MB.");
      const spec = parseRecipe(await file.text());
      if (!input.isConnected) return;
      modal("Review project",note(spec.sample?
        "Opening replaces this session. Review the SQL. This project will use the built-in cycling files.":
        "Opening replaces this session. Check each definition and select a matching original for every source. A matching schema does not verify file contents."),preview(spec));
      const rows = spec.sample?[]:spec.inputs.map(t=>{
        const fileInput = picker("."+t.format);
        $("content").append(field("bronze."+t.name+" · "+t.format,fileInput));
        return {fileInput,t};
      });
      action("Open and run",async()=>{
        const sources = spec.sample?examples().sources.filter(s=>spec.inputs.some(i=>i.name===s.name)):rows.map(({fileInput,t})=>{
          const file = fileInput.files[0];
          if (formatOf(file)!==t.format) throw Error("Select a "+t.format+" file for "+t.name+".");
          return {file,name:t.name,format:t.format};
        });
        await install({sources,views:spec.views,demo:spec.sample},{replace:true,expected:spec.inputs});
      },"accent");
    },"accent");
  }

  function project() {
    modal("Project",note(state.project.demo?"Synthetic cycling example.":"Local workspace."),
      note("Files and views stay in this session. Save your project before closing or replacing it."));
    const menu = node("div",null,"menu");
    menu.append(button("Save project",()=>{try { saveProject(); } catch(e) { problem(e); }}),
      button("Open project",openProject),button("Load cycling example",()=>{
        modal("Replace this session?",note("This clears all current inputs, results, views, and drafts."));
        action("Load example",()=>install(examples(),{replace:true}),"accent");
      }),button("Clear workspace",()=>{
        modal("Clear workspace?",note("Remove files, views, SQL drafts, and results from the current session. Original files and downloads stay on disk."));
        action("Clear workspace",()=>{clearDownloads();dismiss();reset();},"accent");
      }));
    $("content").append(menu);
  }

  function about() {
    modal("About datavibes",note("A local SQL workspace by Austin P. Fenerty. Inspired by the Databricks SQL editor. Independent of Databricks."),
      node("h3","Start with your files"),
      note("Import CSV or Parquet into Bronze. Use Pipeline to prepare a Silver view and summarize it in Gold. Run previews after making changes. Save the project to keep your view definitions."),
      node("h3","Privacy and limits"),
      note("This early build is for public or synthetic data. The app runs in your browser without a remote query service. Browser recovery, extensions, device caches, and folder sync are outside its control."),
      note("Queries have a 60-second timeout. Large scans, sorts, and exports may exceed memory. Exports run the full SQL again, so time-dependent results can change."),
      note("Engine · DuckDB "+(state.version || "starting")));
    action("Open-source notices",()=>download(binary("notices"),"datavibes-notices.txt"));
  }
  return {importFiles,saveView,project,about,saveProject};
}
