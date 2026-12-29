import { $, action, button, field, modal, node, problem, select, textbox } from "./ui.js";
import { folderPicker, matchSummary } from "./folder-picker.js";
import { matchFiles } from "./folder-files.js";
import { suggest } from "./project.js";
import { readWorkspace } from "./workspace.js";
import { folderChoice,separators } from "./import-files.js";

function defaultRule(files,used) {
  const first=files.find(f=>/^[^.~].*\.csv$/i.test(f.name)) || files.find(f=>/\.parquet$/i.test(f.name));
  const format=first?.name.toLowerCase().endsWith(".parquet")?"parquet":"csv";
  const stem=first?.name.replace(/\.[^.]+$/,"") || "records";
  const prefix=stem.match(/^(.+?[-_ ])\d/)?.[1] || "";
  return {name:suggest((prefix.replace(/[-_ ]$/,"") || stem)+"."+format,used),
    pattern:prefix+"*."+format,recordKey:null};
}

// A table can move from one local file to a folder without changing any SQL.
// A new table must have a new name. Existing tables require explicit selection.
function ruleRow(rule,fixed,singles,onChange,remove) {
  const box=node("div",null,"folderRule");
  const name=textbox(rule.name),pattern=textbox(rule.pattern);
  name.readOnly=fixed;
  pattern.maxLength=255;
  const target=select([["","New table"],...singles.map(s=>[s.name,"Replace bronze."+s.name])]);
  if (!fixed && singles.length) box.append(field("Destination",target));
  const line=node("div",null,"ruleFields");
  line.append(field("Bronze table",name),field("Filename pattern",pattern));
  if (!fixed && remove) line.append(button("Remove",remove,"linkAction"));
  const id=node("div");
  box.append(line,id);
  let key;
  const delimiter=select(separators(true));
  const csv=field("CSV separator",delimiter);
  delimiter.onchange=onChange;
  box.append(csv);
  function showFormat(){
    const format=(fixed?rule.format:singles.find(s=>s.name===target.value)?.format);
    csv.hidden=format?format!=="csv":/\.parquet$/i.test(pattern.value.trim());
  }
  function setKey({columns,recordKey,csv:settings}) {
    delimiter.value=settings?.delimiter || ",";
    showFormat();
    id.replaceChildren();
    key=null;
    if (!columns) return;
    key=select([["","All columns"],...columns.map(([label])=>[label,label])],recordKey??"");
    key.onchange=onChange;
    id.append(field("Match records by",key));
  }
  setKey(rule);
  target.onchange=()=>{
    name.readOnly=!!target.value;
    name.value=target.value || rule.name;
    setKey(singles.find(s=>s.name===target.value) || rule);
    onChange();
  };
  name.oninput=onChange;
  pattern.oninput=()=>{ showFormat(); onChange(); };
  return {box,setKey,read(){
    const replacing=singles.find(s=>s.name===target.value);
    const alias=name.value.trim();
    if (!replacing && singles.some(s=>s.name===alias))
      throw Error("Choose Replace bronze."+alias+" under Destination to switch this table to a folder.");
    const value=pattern.value.trim();
    const format=(fixed?rule.format:replacing?.format) || (/\.parquet$/i.test(value)?"parquet":"csv");
    const origin=fixed?rule:replacing;
    const options={};
    if(format==="csv"){
      if(delimiter.value!==",") options.delimiter=delimiter.value;
      if(origin?.csv?.types) options.types=origin.csv.types;
    }
    return {name:alias,pattern:value,format,recordKey:key?.value||null,columns:origin?.columns,
      ...(Object.keys(options).length?{csv:options}:{}),
      ...(origin?.ignoredColumns?{ignoredColumns:origin.ignoredColumns}:{})};
  }};
}

export function folderDialog(state,{install,snapshot,saving,organizer},refresh,keep,replace=state.project.demo) {
  const base=replace?{sources:[],views:[],demo:false}:state.project;
  const existing=base.sources.filter(s=>s.pattern);
  const singles=base.sources.filter(s=>!s.pattern);
  const views=base.views.filter(v=>v.layer==="bronze");
  const rows=[],rules=node("div"),matches=node("div",null,"matchList");
  const add=button("Add table",()=>{
    const box=addRule({name:"",pattern:"",recordKey:null});
    const first=box.querySelector("input, select");
    first.focus();
    first.scrollIntoView({block:"center"});
  });
  let files;
  const picker=folderPicker(selected=>{
    files=selected;
    submit.disabled=!files;
    if (files && !rows.length) addRule(defaultRule(files,new Set([...singles,...views].map(s=>s.name))));
    update();
  });
  function addRule(rule,fixed=false) {
    const row=ruleRow(rule,fixed,singles,update,rows.length?()=>{
      rows.splice(rows.indexOf(row),1);
      row.box.remove();
      update();
    }:null);
    rows.push(row);
    rules.append(row.box);
    update();
    return row.box;
  }
  function update() {
    $("error").hidden=true;
    add.hidden=!rows.length || rows.length>=32;
    matches.replaceChildren();
    if (!files) return;
    try { matches.append(...matchSummary(files,rows.map(r=>r.read()))); }
    catch(e) { matches.append(node("p",e.message,"warning")); }
  }
  const form=node("div",null,"folderForm");
  form.append(node("p","Keep monthly CSV or Parquet exports together. Only files directly in this folder are included."),picker.root);
  if (state.project.demo) form.append(node("p","Connecting replaces the cycling example. Save any changes first."+saving.importNotice()));
  else if(replace) form.append(node("p","Save your work first. Connecting this folder closes the current project and disconnects autosave.","loss"));
  const choice=folderChoice(form,state.project,organizer,keep);
  if (refresh && !base.folder.handle) form.append(node("p","Select the folder once to refresh all its tables."));
  form.append(rules,add,matches,node("p","Use * for changing text, like rides-*.csv. Each file can feed one folder table. Copies and overlaps are checked separately for each table.","folderTip"));
  modal(refresh?"Refresh folder":existing.length?"Manage folder":"Connect a folder",form);
  for (const source of existing) addRule(source,true);
  update();

  async function check() {
    const {binding,files}=picker.selection;
    let recheck;
    do {
      recheck=false;
      const next=rows.map(row=>row.read());
      // Check every destination before folding replacements into the catalog.
      matchFiles(files,next);
      for (const rule of next) if (views.some(v=>v.name===rule.name))
        throw Error("A view named bronze."+rule.name+" already exists.");
      const sources=base.sources.map(s=>next.find(r=>r.name===s.name) || s);
      const added=next.filter(r=>!base.sources.some(s=>s.name===r.name));
      sources.push(...added);
      const resume=!!base.sources.length && next.some(t=>base.sources.some(s=>s.name===t.name));
      const workspace=resume?readWorkspace(snapshot()):undefined;
      // A pipeline with only one table previously had no join candidate.
      if (workspace && base.sources.length===1 && added.length) {
        for (const pipeline of [workspace.pipeline,...workspace.others])
          if (pipeline) pipeline.steps[0].right="bronze."+added[0].name;
      }
      const plan={files,previous:base.sources,confirm:existing.length?"Apply refresh":replace && !state.project.demo?"Start new and connect":"Connect folder"};
      if (!refresh) plan.editKeys=keys=>{
        rows.forEach((row,i)=>row.setKey(keys.find(k=>k.name===next[i].name)));
        recheck=true;
      };
      await install({...base,sources,folder:binding},{folderPlan:plan,workspace,replace:resume || replace,
        imported:!resume,focus:"bronze."+next[0].name,
        initialFolders:choice?.input.checked?choice.tree:undefined});
    } while (recheck);
  }
  function failed(e) {
    if (!form.isConnected) return;
    problem(e);
    $("error").scrollIntoView({block:"center"});
  }
  const submit=action("Review files",async()=>{
    try { if (await picker.rescan()) await check(); }
    catch(e) { failed(e); }
  },"accent");
  submit.disabled=true;
  if (base.folder?.handle) picker.load(base.folder.handle).then(ok=>{
    if (ok && refresh && form.isConnected) return check();
  }).catch(failed);
}
