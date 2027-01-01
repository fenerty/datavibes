import {combinedFiles,defaultSeparator,delimitedInput,formatLabel,inputAccept,inputFormat} from "./input-options.js";
import {sourceKey,sourceLayer} from "./schemas.js";
import {destinations,replacementProject} from "./destinations.js";
import { $, action, button, dialogSignal, dismiss, field, grid, modal, node, picker, select as choose, textbox } from "./ui.js";
import { Session } from "./engine.js";
import { queryOf, suggest, validateName } from "./project.js";

function formatOf(file) {
  const format=inputFormat(file.name);
  if (!format) throw Error("Cannot import "+file.name+". Choose a CSV, TSV (.tsv or .tab), JSON Lines (.jsonl or .ndjson) or Parquet file."+
    (/\.json$/i.test(file.name)?" For a saved workspace, use Open project.":""));
  return format;
}

const asType=[["","Text"],["integer","Whole number"],["decimal","Decimal (6 places)"],
  ["ymd","Date · YYYY-MM-DD"],["dmy","Date · DD/MM/YYYY"],["mdy","Date · MM/DD/YYYY"]];

export function separators(automatic=false){
  return [...(automatic?[["","Automatic"]]:[]),[",","Comma"],[";","Semicolon"],["\t","Tab"],["|","Pipe"]];
}

function options(item){
  const types=[...item.types];
  return item.delimiter || types.length?{csv:{
    ...(item.delimiter?{delimiter:item.delimiter}:{}),...(types.length?{types}:{})
  }}:{};
}

function sourceFor(item,layer,name){
  const format=formatOf(item.file);
  const input=item.group?{files:combinedFiles(item.group.map(row=>row.file),format),fileCount:item.group.length}:{file:item.file};
  return {layer,name,format,...input,...options(item)};
}

// Re-reading the preview is explicit per choice. Keep the controls mounted
// so a failed conversion can be undone without reselecting the file.
function csvControls(box,item,reload){
  const format=inputFormat(item.file.name);
  const initial=defaultSeparator(format);
  const separator=choose(separators(!initial),item.delimiter || initial);
  const column=node("select");
  const type=choose(asType);
  const row=node("div",null,"csvSettings");
  const applied=node("div",null,"csvApplied");
  const tip=node("small");
  row.append(field("Separator",separator),field("Column",column),field("Read as",type));
  box.replaceChildren(row,applied,tip);
  function sync(){
    type.value=item.types.get(column.value) || "";
    type.disabled=column.disabled=!column.options.length;
    tip.textContent=item.types.size?"All other fields stay as text. Invalid values block import.":
      "Text preserves leading zeros. Choose a column to convert numbers or dates.";
    applied.replaceChildren();
    for(const [name,kind] of item.types){
      const badge=button(name+" · "+asType.find(([k])=>k===kind)[1]+" ×",()=>{
        item.types.delete(name);
        sync();
        separator.focus();
        reload();
      });
      badge.setAttribute("aria-label","Remove type for "+name);
      applied.append(badge);
    }
  }
  column.onchange=sync;
  type.onchange=()=>{
    if(type.value) item.types.set(column.value,type.value);
    else item.types.delete(column.value);
    sync();
    reload();
  };
  separator.onchange=()=>{
    item.delimiter=separator.value===initial?"":separator.value;
    item.columns=null;
    fields([]);
    reload();
  };
  function fields(columns){
    const old=column.value;
    column.replaceChildren(...columns.map(([name])=>new Option(name,name)));
    if(columns.some(([name])=>name===old)) column.value=old;
    sync();
  }
  fields(item.columns || []);
  return fields;
}

// Only the selected file or combined set is read. A preview has no access to the workspace
// catalog, and no worker or cached rows survive a change of selection.
function filePreview(root,validityChanged,replace,batchWarning) {
  const bar=node("div",null,"import-tabs");
  const caption=node("span");
  caption.setAttribute("role","status");
  const output=node("div");
  const sample=button("Sample data",()=>show(false));
  const schema=button("Schema",()=>show(true));
  const box=node("div",null,"csvOptions");
  const settings=button("CSV options",()=>{
    box.hidden=!box.hidden;
    current.expanded=!box.hidden;
    settings.setAttribute("aria-expanded",String(!box.hidden));
  });
  bar.append(sample,schema,settings,caption);
  const hint=node("small","JSON Lines · Fields load as text. Missing values are NULL. Nested objects and arrays stay as JSON.","jsonHint");
  root.append(bar,box,hint,output);
  let current,session,columns,rows,warning,fields;
  let showSchema=false;

  function show(asSchema) {
    showSchema=asSchema;
    schema.setAttribute("aria-pressed",String(asSchema));
    sample.setAttribute("aria-pressed",String(!asSchema));
    caption.textContent=current.group?"Combined preview":current.pick.textContent;
    caption.title=current.group?"All selected files":current.file.name;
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
      if(warning && current.group){
        output.replaceChildren();
        batchWarning.textContent=warning;
        batchWarning.hidden=false;
        batchWarning.scrollIntoView({block:"nearest"});
        return;
      }
      const status=node("div",warning || (current.group?"Checking all files…":"Reading file…"),warning?"warning":"");
      status.setAttribute("role","status");
      output.replaceChildren(status);
      if(warning && !current.group) {
        const item=current;
        const format=inputFormat(item.file.name);
        if(format==="tsv" || format==="jsonl" || !format){
          const swap=node("label","Replace file","import-choose");
          const input=picker(inputAccept);
          input.onchange=()=>{
            const file=input.files[0];
            if(file && swap.isConnected && current===item) replace(item,file);
          };
          swap.append(input);
          output.append(swap);
        }
        status.scrollIntoView({block:"nearest"});
      }
    }
  }

  function clear() {
    session?.close();
    session=null;
    current=columns=rows=warning=null;
    batchWarning.hidden=true;
    box.replaceChildren();
    fields=null;
    output.replaceChildren();
    caption.textContent="";
    hint.hidden=true;
  }
  dialogSignal().addEventListener("abort",clear,{once:true});

  async function select(item,reload=false,failure) {
    if (current===item && !reload && !failure && (!warning || item.invalid)) return;
    // A successful sample cannot clear a failed full read. Retry after an
    // explicit settings change or a replacement, even across preview tabs.
    if(failure || reload) item.failure=failure;
    if (!reload) {
      current?.pick?.setAttribute("aria-pressed","false");
      clear();
      current=item;
      const format=inputFormat(item.file.name);
      hint.hidden=format!=="jsonl";
      settings.hidden=!delimitedInput(format);
      if(!settings.hidden) settings.textContent=formatLabel(format)+" options"+(item.group?" · All files":"");
      box.hidden=settings.hidden || !item.expanded;
      settings.setAttribute("aria-expanded",String(!box.hidden));
      if(!settings.hidden) fields=csvControls(box,item,()=>select(item,true));
    } else {
      session?.close();
      session=null;
      columns=rows=warning=null;
      $("error").hidden=true;
    }
    item.pick?.setAttribute("aria-pressed","true");
    if(item.group){
      batchWarning.hidden=true;
      item.counts=null;
      validityChanged();
    }
    show(showSchema);
    let reader;
    try {
      if (item.failure) throw item.failure;
      const name=item.group?"combined":item.name,layer=item.schema.value;
      const source=sourceFor(item,layer,name);
      session=reader=new Session();
      const {catalog,folderStats}=await reader.start({schemas:[layer],sources:[source],views:[]});
      if (session!==reader) return;
      columns=catalog[0].columns;
      item.columns=columns;
      fields?.(columns);
      if (showSchema) show(true);
      // One extra row distinguishes a complete file from a sample.
      const sql=queryOf(catalog[0]).slice(0,-1)+" LIMIT 11";
      const result=await reader.request({op:"run",sql});
      if (session===reader) {
        rows=result;
        if(item.group) item.counts=folderStats[0];
      }
    } catch (error) {
      if (!reader || session===reader)
        warning=(item.group?"":item.failure?"Import blocked. ":"Preview unavailable. ")+error.message;
    } finally {
      reader?.close();
      if (!reader || session===reader) {
        session=null;
        // A known invalid selection stays marked when previewing another file.
        const format=inputFormat(item.file.name);
        item.invalid=!!warning && (!!options(item).csv || format==="tsv" || format==="jsonl" || !format);
        if(item.pick){
          item.pick.classList.toggle("invalidFile",item.invalid);
          item.pick.title=item.invalid?warning:"Preview "+item.file.name;
        }
        validityChanged();
        show(showSchema);
        if(failure) output.querySelector("input")?.focus();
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
  let rows=[],batch,combined=false;
  let replacing=state.project.demo;
  const replacement=replacementProject(state.project);
  const base=()=>replacing?replacement:state.project;
  let destination=destinations(state.project),alternate;
  function suggestNames(){
    const {sources,views}=base();
    const used=new Map();
    const inSchema=layer=>{
      if(!used.has(layer))used.set(layer,new Set());
      return used.get(layer);
    };
    for(const t of [...sources,...views])inSchema(sourceLayer(t)).add(t.name);
    if(batch && !batch.edited) batch.input.value=suggest(batch.file.name,new Set(inSchema(batch.schema.value)));
    for(const item of rows)if(item.edited)inSchema(item.schema.value).add(item.input.value.trim());
    for(const [i,item] of rows.entries()){
      const {schema,input,file}=item;
      if(!item.edited)input.value=suggest(file.name,inSchema(schema.value));
      input.setAttribute("aria-label",file.name+" → "+schema.value+" ("+(i+1)+")");
    }
  }
  const form=node("div",null,"local-import");
  const fileInput=picker(inputAccept,true);
  const choose=node("label","Choose files","import-choose");
  choose.append(fileInput);
  const controls=node("div",null,"import-controls");
  const folderButton=button(base().folder?"Manage folder":"Choose folder",()=>folder(false,choice?.input.checked,replacing));
  controls.append(choose,folderButton);
  const details=node("div",null,"import-details");
  const mode=node("fieldset",null,"importScope fileMode");
  mode.setAttribute("aria-label","Import as");
  for(const [label,join] of [["Separate tables",false],["Combine into one table",true]]){
    const option=node("label"),radio=node("input");
    radio.type="radio";
    radio.name="fileMode";
    radio.onchange=()=>{
      destination.reset();
      $("error").hidden=true;
      display(join);
    };
    option.append(radio,label);
    mode.append(option);
  }
  const header=node("div",null,"import-files-head");
  const total=node("strong");
  header.append(total,node("strong","Destination schema"),node("strong","Table name"));
  const list=node("div",null,"import-files-list");
  const contributions=node("div",null,"import-contributions");
  const count=node("strong",null,"combined-total");
  count.setAttribute("role","status");
  const batchWarning=node("p",null,"warning batch-warning");
  batchWarning.setAttribute("role","alert");
  const summary=node("p");
  const preview=node("div",null,"import-preview");
  details.append(mode,header,list,destination.editor,batchWarning,contributions,summary,preview);
  const help=node("p","CSV and TSV (.tsv or .tab) need a header. JSON Lines (.jsonl or .ndjson) needs one object per line. Choose a folder for monthly refreshes.");
  const drop=node("div","Drop CSV, TSV, JSON Lines or Parquet files here","import-drop");
  if (!replacing && state.project.sources.length) {
    const scope=node("fieldset",null,"importScope");
    scope.append(node("legend","Destination"));
    const notice=node("p");
    function update(){
      const n=state.project.sources.length;
      folderButton.textContent=base().folder?"Manage folder":"Choose folder";
      notice.textContent=replacing?"Save your work first. Importing closes the current project and disconnects autosave.":
        "Keep the current project and its "+n+" "+(n===1?"table.":"tables.");
      notice.classList.toggle("loss",replacing);
      submit.textContent=submitLabel();
      $("error").hidden=true;
    }
    for(const [title,replace] of [["Add to workspace",false],["Start new workspace",true]]){
      const input=node("input"),label=node("label");
      input.type="radio";input.name="importScope";input.checked=!replace;
      input.onchange=()=>{
        if(replacing===replace)return;
        replacing=replace;
        // Keep both sets of choices local to their scope. The same file
        // previews, CSV options and edited names survive the switch.
        destination.reset();
        alternate??=destinations(base());
        destination.editor.replaceWith(alternate.editor);
        [destination,alternate]=[alternate,destination];
        for (const [i,item] of (batch?[...rows,batch]:rows).entries()) {
          const previous=item.schema;
          item.schema=item.alternate ?? schemaPicker(item,i+1);
          previous.replaceWith(item.schema);
          item.alternate=previous;
        }
        suggestNames();
        update();
      };
      label.append(input,title);
      scope.append(label);
    }
    form.append(scope,notice);
    notice.textContent="Keep the current project and its tables.";
  }
  form.append(controls,drop,help);
  if (replacing) form.append(node("p","Importing replaces the cycling example. Save your changes first."+saving.importNotice()));
  const choice=folderChoice(form,state.project,organizer);
  form.append(details,node("small","Use public or synthetic data while testing. Files are read locally. Cloud folders may sync separately."));
  modal("Import local files",form);
  list.after($("error"));
  function submitLabel(){
    return replacing && !state.project.demo?"Start new and import":combined?"Import table":"Import tables";
  }
  function rowCount(n){
    return n.toLocaleString()+(n===1?" row":" rows");
  }
  function validityChanged(){
    if(combined){
      const stats=batch.counts;
      submit.disabled=!stats;
      count.textContent=stats?rowCount(stats.kept):"—";
      for(const [i,item] of rows.entries())
        item.credit.textContent=stats?rowCount(stats.contributions[i].kept):"—";
      return;
    }
    const invalid=rows.find(item=>item.invalid);
    submit.disabled=!!invalid;
    if(invalid) submit.title="Review "+invalid.file.name+".";
    else submit.removeAttribute("title");
  }
  const viewer=filePreview(preview,validityChanged,replaceFile,batchWarning);
  function replaceFile(item,file){
    // Repair one file without losing sibling settings, aliases or the destination.
    viewer.clear();
    $("error").hidden=true;
    item.file=file;
    item.failure=null;
    item.invalid=false;
    item.pick.classList.remove("invalidFile");
    item.pick.title="Preview "+file.name;
    item.delimiter="";
    item.types.clear();
    item.expanded=false;
    item.name=suggest(file.name,new Set());
    item.columns=null;
    if(item===rows[0] && batch){
      if(inputFormat(file.name)!==inputFormat(batch.file.name)){
        batch.delimiter="";
        batch.types.clear();
      }
      Object.assign(batch,{file,name:item.name,columns:null});
    }
    labelFiles();
    suggestNames();
    if(combined){
      item.swap.focus();
      reviewBatch();
      return;
    }
    item.pick.focus();
    viewer.select(item);
  }
  function reviewBatch(){
    if(!batch){
      // Seed from the first destination once. Switching back must leave
      // each individual table and its reader settings intact.
      const first=rows[0],input=textbox(first.input.value);
      batch={group:rows,file:first.file,name:first.name,input,edited:first.edited,
        delimiter:first.delimiter,types:new Map(first.types)};
      batch.schema=schemaPicker(batch,null,first.schema.value);
      input.setAttribute("aria-label","Table name");
      input.oninput=()=>{batch.edited=true;};
      const target=node("div",null,"import-files-row combined-target");
      target.append(count,batch.schema,input);
      list.prepend(target);
    }
    viewer.select(batch);
  }
  function display(join){
    combined=join;
    viewer.clear();
    mode.hidden=rows.length<2;
    mode.querySelectorAll("input")[join?1:0].checked=true;
    details.classList.toggle("combining",join);
    contributions.hidden=!join;
    labelFiles();
    suggestNames();
    total.textContent=join?"Total rows":rows.length===1?"Source file":rows.length+" source files";
    summary.textContent=join?"Columns match by name. All rows count, including repeats and identical files.":
      rows.length===1?"CSV and TSV default to text. Parquet types are preserved.":
      "Each file creates a separate table. Pipeline starts with the first table.";
    submit.textContent=submitLabel();
    submit.removeAttribute("title");
    if(join) reviewBatch();
    else {
      validityChanged();
      viewer.select(rows[0]);
    }
  }
  function schemaPicker(item,index,initial) {
    const schema=destination.picker(initial,()=>{
      $("error").hidden=true;
      suggestNames();
      if(!combined) viewer.select(item);
    },()=>{
      if(combined) return "New schema for the combined table";
      viewer.select(item);
      return "New schema for "+item.pick.textContent;
    });
    schema.setAttribute("aria-label",item.group?"Destination schema":"Destination schema for "+item.file.name+" ("+index+")");
    return schema;
  }
  function labelFiles(){
    summary.hidden=rows.length===1 && inputFormat(rows[0].file.name)==="jsonl";
    const counts=new Map();
    for(const {file} of rows) counts.set(file.name,(counts.get(file.name)||0)+1);
    for(const [i,item] of rows.entries()){
      const name=item.file.name;
      item.pick.textContent=counts.get(name)>1?name+" ("+(i+1)+")":name;
      if(item.swap){
        item.label.textContent=item.pick.textContent;
        item.swap.setAttribute("aria-label","Replace "+item.label.textContent);
      }
      for(const schema of [item.schema,item.alternate])
        schema?.setAttribute("aria-label","Destination schema for "+name+" ("+(i+1)+")");
    }
  }
  function load(files) {
    viewer.clear();
    $("error").hidden=true;
    destination.reset();
    batch=null;
    rows=[];
    contributions.replaceChildren();
    list.replaceChildren();
    for (const file of files) {
      const name=suggest(file.name,new Set());
      const input=textbox(name);
      const index=rows.length+1;
      const row=node("div",null,"import-files-row");
      const pick=button(file.name,()=>viewer.select(item));
      pick.title="Preview "+file.name;
      pick.setAttribute("aria-pressed","false");
      const item={file,name,input,pick,delimiter:"",types:new Map()};
      item.schema=schemaPicker(item,index);
      input.onfocus=()=>{if(!combined) viewer.select(item);};
      input.oninput=()=>{item.edited=true;};
      row.append(pick,item.schema,input);
      list.append(row);
      rows.push(item);
    }
    if(rows.length>1){
      for (const item of rows){
        const row=node("div"),swap=node("label","Replace","import-choose");
        item.swap=picker(inputAccept);
        item.swap.onchange=()=>{
          const file=item.swap.files[0];
          item.swap.value="";
          if(file) replaceFile(item,file);
        };
        swap.append(item.swap);
        item.label=node("span");
        item.credit=node("span");
        row.append(item.label,item.credit,swap);
        contributions.append(row);
      }
    }
    submit.removeAttribute("title");
    submit.disabled=details.hidden=!rows.length;
    help.hidden=drop.hidden=!!rows.length;
    if (!rows.length) return;
    display(false);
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
  const submit=action("Import tables",async()=>{
    const unsupported=rows.find(item=>!inputFormat(item.file.name));
    if(unsupported){
      await viewer.select(unsupported);
      preview.querySelector("input[type=file]")?.focus();
      return;
    }
    const used=new Set([...base().sources,...base().views].map(sourceKey));
    const added=(combined?[batch]:rows).map(item=>{
      const {input}=item;
      const name=input.value.trim(),layer=item.schema.value;
      const key=layer+"."+name;
      try {
        validateName(name);
        if (used.has(key)) throw Error("Choose a different name. "+key+" is already in use.");
      } catch (error) {
        input.setAttribute("aria-invalid","true");
        input.focus();
        throw error;
      }
      used.add(key);
      return sourceFor(item,layer,name);
    });
    let resume=viewer.pause();
    try {
      await install({...base(),...destination.registry(base(),added),sources:[...base().sources,...added]},{
        replace:replacing,imported:true,focus:sourceKey(added[0]),
        initialFolders:choice?.input.checked?choice.tree:undefined
      });
    } catch (error) {
      const index=added.findIndex(source=>sourceKey(source)===error.invalidSource &&
        (source.format==="jsonl" || source.format==="tsv"));
      if(combined || index<0 || !form.isConnected) throw error;
      resume=null;
      await viewer.select(rows[index],false,error);
    } finally {
      if (form.isConnected) resume?.();
    }
  },"accent");
  load(initial);
  (form.querySelector(".importScope input:checked") || fileInput).focus();
}
