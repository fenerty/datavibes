import { $, action, button, dialogSignal, dismiss, grid, modal, node, picker, textbox } from "./ui.js";
import { Session } from "./engine.js";
import { queryOf, suggest, validateName } from "./project.js";

function formatOf(file) {
  const format=file.name.split(".").pop().toLowerCase();
  if (!["csv","parquet"].includes(format)) throw Error("Use an uncompressed CSV or Parquet file.");
  return format;
}

// Only the selected file is read. A preview has no access to the workspace
// catalog, and no worker or cached rows survive a change of selection.
function filePreview(root) {
  const bar=node("div",null,"import-tabs");
  const caption=node("span");
  caption.setAttribute("role","status");
  const output=node("div");
  const sample=button("Sample data",()=>show(false));
  const schema=button("Schema",()=>show(true));
  bar.append(sample,schema,caption);
  root.append(bar,output);
  let current,session,columns,rows,warning;
  let showSchema=false;

  function show(asSchema) {
    showSchema=asSchema;
    schema.setAttribute("aria-pressed",String(asSchema));
    sample.setAttribute("aria-pressed",String(!asSchema));
    caption.textContent=current.file.name;
    caption.title=current.file.name;
    if (asSchema && columns) {
      output.replaceChildren(grid(["Column","Type"],columns));
    } else if (!asSchema && rows) {
      const data=grid(rows.fields,rows.rows.slice(0,10),rows.types);
      data.querySelectorAll("th").forEach((cell,i)=>{
        cell.title=rows.fields[i]+" · "+rows.types[i];
        cell.append(node("small",rows.types[i]));
      });
      const count=rows.rows.length;
      const shown=count>10?"First 10 rows":count+(count===1?" row":" rows");
      const part=rows.fields.length===columns.length?"":"First "+rows.fields.length+" of ";
      output.replaceChildren(data,node("small",shown+" · "+part+columns.length+(columns.length===1?" column":" columns")));
    } else {
      const status=node("div",warning || "Reading file…",warning?"warning":"");
      status.setAttribute("role","status");
      output.replaceChildren(status);
    }
  }

  function clear() {
    session?.close();
    session=null;
    current=columns=rows=warning=null;
    output.replaceChildren();
    caption.textContent="";
  }
  dialogSignal().addEventListener("abort",clear,{once:true});

  async function select(item) {
    if (current===item && !warning) return;
    current?.pick.setAttribute("aria-pressed","false");
    clear();
    current=item;
    item.pick.setAttribute("aria-pressed","true");
    show(showSchema);
    let reader;
    try {
      const file=item.file,format=formatOf(file);
      const name=item.name;
      session=reader=new Session();
      const {catalog}=await reader.start({sources:[{name,file,format}],views:[]});
      if (session!==reader) return;
      columns=catalog[0].columns;
      if (showSchema) show(true);
      // One extra row distinguishes a complete file from a sample.
      const sql=queryOf(catalog[0]).slice(0,-1)+" LIMIT 11";
      const result=await reader.request({op:"run",sql});
      if (session===reader) rows=result;
    } catch (error) {
      if (!reader || session===reader) warning="Preview unavailable. "+error.message;
    } finally {
      reader?.close();
      if (!reader || session===reader) {
        session=null;
        show(showSchema);
      }
    }
  }
  function pause() {
    if (!session) return;
    const item=current;
    clear();
    return ()=>select(item);
  }
  return {select,clear,pause};
}

// A new catalog retires every example document. Only the folder tree can
// cross that boundary, never the organizer's inactive notebooks.
export function folderChoice(form,project,organizer,keep=!project.name) {
  if (!project.demo) return;
  const {folders,current}=organizer() || {};
  if (!folders?.length) return;
  const label=node("label",null,"check keepFolders");
  const input=node("input");
  input.type="checkbox";
  input.checked=keep;
  label.append(input,"Keep workspace folders ("+folders.length+")");
  const hint=node("small","Only the folder structure carries over. Queries, notebooks and dashboards are removed from this tab.");
  hint.id="keepFoldersHint";
  input.setAttribute("aria-describedby",hint.id);
  form.append(label,hint);
  return {input,tree:{folders,current}};
}

export function importDialog(state,{install,saving,organizer},folder,initial=[]) {
  const replacing=state.project.demo;
  const base=replacing?{sources:[],views:[],demo:false}:state.project;
  const form=node("div",null,"local-import");
  const fileInput=picker(".csv,.parquet",true);
  const choose=node("label","Choose CSV or Parquet files","import-choose");
  choose.append(fileInput);
  const controls=node("div",null,"import-controls");
  controls.append(choose,button(base.folder?"Manage folder":"Choose folder",()=>folder(false,choice?.input.checked)));
  const details=node("div",null,"import-details");
  const header=node("div",null,"import-files-head");
  const total=node("strong");
  header.append(total,node("strong","Bronze table"));
  const list=node("div",null,"import-files-list");
  const summary=node("p");
  const preview=node("div",null,"import-preview");
  details.append(header,list,summary,preview);
  const help=node("p","Each file creates a read-only table. CSV needs a header and loads as text. Choose a folder for monthly refreshes.");
  const drop=node("div","Drop CSV or Parquet files here","import-drop");
  form.append(controls,drop,help);
  if (replacing) form.append(node("p","Importing replaces the cycling example. Save your changes first."+saving.importNotice()));
  const choice=folderChoice(form,state.project,organizer);
  form.append(details,node("small","Use public or synthetic data while testing. Files are read locally. Cloud folders may sync separately."));
  modal("Import local files",form);
  list.after($("error"));
  const viewer=filePreview(preview);
  let rows=[];
  function load(files) {
    viewer.clear();
    $("error").hidden=true;
    const used=new Set(base.sources.map(t=>t.name));
    rows=[];
    list.replaceChildren();
    for (const file of files) {
      const name=suggest(file.name,used);
      const input=textbox(name);
      input.setAttribute("aria-label",file.name+" → bronze");
      const destination=node("label");
      destination.append(node("span","bronze."),input);
      const row=node("div",null,"import-files-row");
      const pick=button(file.name,()=>viewer.select(item));
      pick.title="Preview "+file.name;
      pick.setAttribute("aria-pressed","false");
      const item={file,name,input,pick};
      input.onfocus=()=>viewer.select(item);
      row.append(pick,destination);
      list.append(row);
      rows.push(item);
    }
    submit.disabled=details.hidden=!rows.length;
    help.hidden=drop.hidden=!!rows.length;
    if (!rows.length) return;
    total.textContent=rows.length===1?"Source file":rows.length+" source files";
    summary.textContent=rows.length===1?"CSV fields load as text. Parquet types are preserved.":
      "Each file creates a separate table. Pipeline starts with the first table. Choose Append rows or a join to combine them.";
    viewer.select(rows[0]);
  }
  fileInput.onchange=()=>load(fileInput.files);
  list.oninput=()=>{
    list.querySelector("[aria-invalid]")?.removeAttribute("aria-invalid");
    $("error").hidden=true;
  };
  drop.ondrop=e=>{
    if (!e.dataTransfer.files.length) return;
    fileInput.value="";
    load(e.dataTransfer.files);
  };
  action("Cancel",dismiss);
  const submit=action("Import to Bronze",async()=>{
    const used=new Set(base.sources.map(t=>t.name));
    const added=rows.map(({file,input})=>{
      const name=input.value.trim();
      try {
        validateName(name);
        if (used.has(name)) throw Error("Choose a different name. bronze."+name+" is already in use.");
      } catch (error) {
        input.setAttribute("aria-invalid","true");
        input.focus();
        throw error;
      }
      used.add(name);
      return {name,file,format:formatOf(file)};
    });
    const resume=viewer.pause();
    try {
      await install({...base,sources:[...base.sources,...added]},{
        replace:replacing,imported:true,focus:"bronze."+added[0].name,
        initialFolders:choice?.input.checked?choice.tree:undefined
      });
    } finally {
      if (form.isConnected) resume?.();
    }
  },"accent");
  load(initial);
  fileInput.focus();
}
