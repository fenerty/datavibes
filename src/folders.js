import {defaultSeparator,delimitedInput,formatLabel,inputFormat} from "./input-options.js";
import {sourceKey,sourceLayer} from "./schemas.js";
import {destinations,replacementProject} from "./destinations.js";
import { $, action, button, field, modal, node, problem, select, textbox } from "./ui.js";
import { folderPicker, matchSummary } from "./folder-picker.js";
import { rowRule } from "./folder-rows.js";
import { matchFiles } from "./folder-files.js";
import { suggest } from "./project.js";
import { readWorkspace } from "./workspace.js";
import { folderChoice,separators } from "./import-files.js";

function defaultRule(files,used) {
  const first=files.find(f=>/^[^.~].*\.csv$/i.test(f.name)) ||
    files.find(f=>!(/^[.~]/.test(f.name)) && inputFormat(f.name));
  const suffix=first?.name.split(".").pop().toLowerCase() || "csv";
  const stem=first?.name.replace(/\.[^.]+$/,"") || "records";
  const prefix=stem.match(/^(.+?[-_ ])\d/)?.[1] || "";
  return {name:suggest((prefix.replace(/[-_ ]$/,"") || stem)+"."+suffix,used),
    pattern:prefix+"*."+suffix,recordKey:null};
}

// A table can move from one local file to a folder without changing any SQL.
// A new table must have a new name. Existing tables require explicit selection.
function ruleRow(rule,fixed,singles,destination,onChange,remove) {
  const box=node("div",null,"folderRule");
  const name=textbox(rule.name),pattern=textbox(rule.pattern);
  name.readOnly=fixed;
  pattern.maxLength=255;
  const token=s=>sourceLayer(s)==="bronze"?s.name:sourceKey(s);
  const target=select([["","New table"],...singles.map(s=>[token(s),"Replace "+sourceKey(s)])]);
  const selected=()=>singles.find(s=>token(s)===target.value);
  const initial=fixed?sourceLayer(rule):destination.initial;
  const schema=destination.picker(initial,onChange,()=>{
    const index=Array.from(box.parentElement.children).indexOf(box)+1;
    return "New schema for folder rule "+index;
  });
  schema.disabled=fixed;
  if (!fixed && singles.length) box.append(field("Destination",target));
  const line=node("div",null,"ruleFields");
  line.append(field("Destination schema",schema),field("Table name",name),field("Filename pattern",pattern));
  if (!fixed && remove) line.append(button("Remove",remove,"linkAction"));
  const id=node("div");
  box.append(line,id);
  let rows;
  const delimiter=select(separators());
  const csv=field("CSV separator",delimiter);
  delimiter.onchange=onChange;
  box.append(csv);
  let separatorFormat;
  function showFormat(){
    const format=(fixed?rule.format:selected()?.format) || inputFormat(pattern.value.trim());
    csv.hidden=!!format && !delimitedInput(format);
    // Keep a user override while the extension is partially typed.
    if(delimitedInput(format) && format!==separatorFormat){
      separatorFormat=format;
      csv.firstChild.textContent=formatLabel(format)+" separator";
      delimiter.value=defaultSeparator(format,true);
    }
  }
  function setRows(source) {
    showFormat();
    delimiter.value=source.csv?.delimiter || defaultSeparator(separatorFormat,true);
    rows=source.columns?rowRule(source,onChange):null;
    id.replaceChildren(...(rows?[rows.box]:[]));
  }
  setRows(rule);
  target.onchange=()=>{
    name.readOnly=!!target.value;
    const current=selected();
    schema.disabled=!!current;
    schema.value=current?sourceLayer(current):initial;
    name.value=current?.name ?? rule.name;
    setRows(selected() || rule);
    onChange();
  };
  name.oninput=onChange;
  pattern.oninput=()=>{ showFormat(); onChange(); };
  return {box,setRows,blank:()=>!name.value.trim() && !pattern.value.trim(),read(){
    const replacing=selected();
    const alias=name.value.trim();
    const layer=schema.value,qualified=layer+"."+alias;
    if (!replacing && singles.some(s=>sourceKey(s)===qualified))
      throw Error("Choose Replace "+qualified+" under Destination to switch this table to a folder.");
    const value=pattern.value.trim();
    const format=(fixed?rule.format:replacing?.format) || inputFormat(value);
    const origin=fixed?rule:replacing;
    const options={};
    if(delimitedInput(format)){
      if(delimiter.value!==defaultSeparator(format,true)) options.delimiter=delimiter.value;
      if(origin?.csv?.types) options.types=origin.csv.types;
    }
    return {layer,name:alias,pattern:value,format,...(rows?.read()??{recordKey:null}),columns:origin?.columns,
      ...(Object.keys(options).length?{csv:options}:{}),
      ...(origin?.ignoredColumns?{ignoredColumns:origin.ignoredColumns}:{})};
  }};
}

export function folderDialog(state,{install,snapshot,saving,organizer},refresh,keep,replace=state.project.demo) {
  const base=replace?replacementProject(state.project):state.project;
  const existing=base.sources.filter(s=>s.pattern);
  const singles=base.sources.filter(s=>!s.pattern);
  const views=base.views;
  const destination=destinations(state.project.demo?state.project:base);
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
    if (files && !rows.length) addRule(defaultRule(files,new Set([...singles,...views].filter(t=>sourceLayer(t)===destination.initial).map(s=>s.name))));
    update();
  });
  function addRule(rule,fixed=false) {
    const row=ruleRow(rule,fixed,singles,destination,update,rows.length?()=>{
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
    destination.sync();
    add.hidden=!rows.length || rows.length>=32;
    matches.replaceChildren();
    if (!files) return;
    const active=rows.filter(r=>!r.blank());
    if(!active.length)return;
    try { matches.append(...matchSummary(files,active.map(r=>r.read()))); }
    catch(e) { matches.append(node("p",e.message,"warning")); }
  }
  const form=node("div",null,"folderForm");
  form.append(node("p","Keep monthly CSV, TSV, JSON Lines or Parquet exports together. Only files directly in this folder are included."),picker.root);
  if (state.project.demo) form.append(node("p","Connecting replaces the cycling example. Save any changes first."+saving.importNotice()));
  else if(replace) form.append(node("p","Save your work first. Connecting this folder closes the current project and disconnects autosave.","loss"));
  const choice=folderChoice(form,state.project,organizer,keep);
  if (refresh && !base.folder.handle) form.append(node("p","Select the folder once to refresh all its tables."));
  form.append(rules,destination.editor,add,matches,node("p","Use * for changing text, like rides-*.csv. Each file can feed one folder table. Review files to choose how each table combines rows.","folderTip"));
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
      for (const rule of next) if (views.some(v=>sourceKey(v)===sourceKey(rule)))
        throw Error("A view named "+sourceKey(rule)+" already exists.");
      const sources=base.sources.map(s=>next.find(r=>sourceKey(r)===sourceKey(s)) || s);
      const added=next.filter(r=>!base.sources.some(s=>sourceKey(s)===sourceKey(r)));
      sources.push(...added);
      const resume=!!base.sources.length && next.some(t=>base.sources.some(s=>sourceKey(s)===sourceKey(t)));
      const workspace=resume?readWorkspace(snapshot()):undefined;
      // Older one-file pipelines need an initial join candidate. A flexible
      // pipeline may already join a saved view. Never redirect that input.
      if (workspace && base.sources.length===1 && added.length) {
        for (const pipeline of [workspace.pipeline,...workspace.others])
          if (pipeline) pipeline.steps[0].right??=sourceKey(added[0]);
      }
      const plan={files,previous:base.sources,confirm:existing.length?"Apply refresh":replace && !state.project.demo?"Start new and connect":"Connect folder"};
      // Back from a quick refresh can add a new table or replace a single
      // file. Those destinations need the same choice as a first import.
      if (!refresh || next.some(r=>!existing.some(s=>sourceKey(s)===sourceKey(r)))) plan.editRules=rules=>{
        rows.forEach((row,i)=>row.setRows(rules.find(k=>sourceKey(k)===sourceKey(next[i]))));
        recheck=true;
      };
      await install({...base,...destination.registry(base,sources),sources,folder:binding},{folderPlan:plan,workspace,replace:resume || replace,
        imported:!resume,focus:sourceKey(next[0]),
        initialFolders:choice?.input.checked?choice.tree:undefined});
    } while (recheck);
    if (form.isConnected) submit.focus();
  }
  function failed(e) {
    if (!form.isConnected) return;
    problem(e);
    submit.focus({preventScroll:true});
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
