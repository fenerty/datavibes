import {node,field,select,modal,action,dismiss,textbox} from "./ui.js";
import {markerNames,markers,validateValue,validName} from "./parameters.js";
import {insertText} from "./dom.js";

const types=[["text","Text"],["number","Number"],["date","Date"]];
const limit=32;

// Draft and notebook objects only receive names and types. Current values
// belong to a particular open document and never enter project snapshots.
export function parameterBar(root,changed) {
  const sessions=new WeakMap(), cache=new WeakMap(), removed=new WeakMap();
  let owner,values,definitions,fields=new Map();

  function show(document) {
    if (!document) {
      root.replaceChildren();
      root.hidden=true;
      owner=definitions=values=null;
      fields.clear();
      return;
    }
    const names=new Set();
    for (const item of document.cells || [document]) {
      if (item.type && item.type!=="sql") continue;
      const sql=item.source??item.sql;
      let entry=cache.get(item);
      if (entry?.sql!==sql) {
        entry={sql,names:markerNames(sql)};
        cache.set(item,entry);
      }
      for (const key of entry.names) {
        names.add(key);
        if (names.size>limit) break;
      }
      if (names.size>limit) break;
    }
    const next=[...names].slice(0,limit).filter(validName);
    if (owner===document && document.parameters===definitions &&
        fields.size===next.length && next.every((name,i)=>definitions[i].name===name)) return;

    owner=document;
    if (!sessions.has(owner)) sessions.set(owner,new Map());
    values=sessions.get(owner);
    const previous=owner.parameters;
    // Native undo and cell undo restore SQL alone. Remember only the last
    // removed types for this open document, never their input values.
    const typesByName=removed.get(owner) || new Map();
    for (const {name,type} of previous || []) if (!next.includes(name)) {
      typesByName.delete(name);
      typesByName.set(name,type);
      if (typesByName.size>limit) typesByName.delete(typesByName.keys().next().value);
    }
    removed.set(owner,typesByName);
    const list=next.map(name=>previous?.find(p=>p.name===name) || {name,type:typesByName.get(name)??"text"});
    for (const [name,entry] of values)
      if (!list.some(p=>p.name===name && p.type===entry.type)) values.delete(name);
    definitions=owner.parameters=list.length?list:undefined;
    fields.clear();
    root.replaceChildren();
    root.hidden=!list.length;
    for (const {name,type} of list) {
      const group=node("div",null,"param-field");
      const input=node("input");
      const kind=select(types,type);
      kind.setAttribute("aria-label","Type for "+name);
      input.autocomplete="off";
      input.maxLength=16000;
      input.spellcheck=false;
      input.setAttribute("aria-label","Value for "+name);
      const label=node("label",name);
      label.title=":"+name;
      label.htmlFor=input.id=(root.id || "historyParameters")+"-value-"+fields.size;
      const row=node("div",null,"param-controls");
      const render=()=>{
        input.type=kind.value==="date"?"date":"text";
        input.inputMode=kind.value==="number"?"decimal":"text";
        input.placeholder=kind.value==="number"?"Enter number":"Enter value";
        input.value=values.get(name)?.value??"";
        input.removeAttribute("aria-invalid");
      };
      render();
      input.oninput=()=>{
        input.removeAttribute("aria-invalid");
        values.set(name,{type:kind.value,value:input.value});
        changed(name,false);
      };
      kind.onchange=()=>{
        values.delete(name);
        definitions=owner.parameters=definitions.map(p=>p.name===name?{name,type:kind.value}:p);
        render();
        changed(name,true);
        input.focus();
      };
      fields.set(name,{input,kind});
      label.onclick=()=>input.focus();
      row.append(input,kind);
      group.append(label,row);
      root.append(group);
    }
  }

  function bind(sql,onInvalid=input=>input.focus()) {
    const names=markerNames(sql);
    if (!names.length) return;
    if (names.length>limit || !names.every(name=>fields.has(name)))
      throw Error("Use up to 32 parameter names per document, each with at most 63 characters.");
    return names.map(name=>{
      const {input,kind}=fields.get(name);
      const type=kind.value,value=input.value;
      try {validateValue(type,value);}
      catch (error) {
        input.setAttribute("aria-invalid","true");
        onInvalid(input);
        throw Error(":"+name+" · "+error.message);
      }
      return {name,type,value};
    });
  }

  function insert(editor) {
    const start=editor.selectionStart,end=editor.selectionEnd;
    const name=textbox("parameter"), type=select(types,"text");
    modal("Add parameter",field("Name",name),field("Type",type),
      node("p","Insert a named value at the cursor. Reuse the same name to apply one value in several places. Values stay in this tab."));
    action("Cancel",dismiss);
    const submit=action("Add parameter",()=>{
      const key=name.value.trim();
      if (!validName(key)) throw Error("Start with a letter or underscore. Use letters, digits and underscores only.");
      const existing=fields.has(key);
      if (!existing && fields.size>=limit) throw Error("Use up to 32 parameters per document.");
      const sql=editor.value.slice(0,start)+":"+key+editor.value.slice(end);
      if (sql.length>editor.maxLength || !markers(sql).some(m=>m.start===start && m.name===key))
        throw Error("Place the cursor where a value belongs, outside quotes and comments.");
      dismiss();
      insertText(editor,start,end,":"+key);
      const item=fields.get(key);
      if (existing) editor.focus();
      else if (item) {
        item.kind.value=type.value;
        item.kind.onchange();
      }
    },"accent");
    name.oninput=()=>{
      const existing=fields.get(name.value.trim());
      type.disabled=!!existing;
      if (existing) type.value=existing.kind.value;
    };
    name.oninput();
    name.onkeydown=e=>{
      if (e.key==="Enter" && !e.isComposing) {
        e.preventDefault();
        submit.click();
      }
    };
    name.select();
  }
  function forget(document) {
    sessions.delete(document);
    removed.delete(document);
    if (owner===document) {
      show(null);
      show(document);
    }
  }
  // Compute a batch edit's prospective definitions without changing live
  // parameter controls or taking a copy of the entered values.
  function preview(document,cells) {
    const names=new Set();
    for (const cell of cells) if (cell.type==="sql") {
      for (const key of markerNames(cell.source)) {
        names.add(key);
        if (names.size>limit) throw Error("Use up to 32 parameters per notebook.");
      }
    }
    const list=[...names].filter(validName).map(name=>document.parameters?.find(p=>p.name===name) ||
      {name,type:removed.get(document)?.get(name)??"text"});
    return list.length?list:undefined;
  }
  return {show,bind,insert,forget,preview};
}
