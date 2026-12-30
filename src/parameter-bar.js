import {$,node,field,select,modal,action,dismiss,textbox} from "./ui.js";
import {parameterKinds,markers,validateValue,validName} from "./parameters.js";
import {insertText} from "./dom.js";

const types=[["text","Text"],["number","Number"],["date","Date"]];
const addTypes=[...types,["dateRange","Date range"]];
const limit=32;

// Infer a single range even if its endpoints are in different SQL cells.
function kindsOf(sql) {
  const names=new Map();
  for (const {name,endpoint} of markers(sql)) {
    names.set(name,!!endpoint || names.get(name)===true);
    if (names.size>limit) break;
  }
  return names;
}

function definition(name,range,previous,removed) {
  const type=previous?.find(p=>p.name===name)?.type;
  const scalar=type && type!=="dateRange"?type:removed?.get(name)??"text";
  return {name,type:range?"dateRange":scalar};
}

export function dateRangeInputs(name) {
  const controls=node("div",null,"date-range-inputs");
  const date=which=>{
    const input=node("input");
    input.type="date";
    input.autocomplete="off";
    input.min="0001-01-01";
    input.max="9999-12-31";
    input.setAttribute("aria-label",which+" date for "+name);
    return input;
  };
  const start=date("Start"),end=date("End");
  controls.append(start,node("span","to"),end);
  controls.addEventListener("input",()=>{
    if (!controls.querySelector("[aria-invalid=true]")) return;
    start.removeAttribute("aria-invalid");
    end.removeAttribute("aria-invalid");
    const error=controls.closest("dialog")?.querySelector("#error");
    if (error) error.hidden=true;
  },{capture:true});
  return {start,end,controls};
}

// Draft and notebook objects only receive names and types. Current values
// belong to a particular open document and never enter project snapshots.
export function parameterBar(root,changed,{initial,fixedTypes=false}={}) {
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
    const names=new Map();
    for (const item of document.cells || [document]) {
      if (item.type && item.type!=="sql") continue;
      const sql=item.source??item.sql;
      let entry=cache.get(item);
      if (entry?.sql!==sql) {
        entry={sql,names:kindsOf(sql)};
        cache.set(item,entry);
      }
      for (const [key,range] of entry.names) {
        names.set(key,range || names.get(key)===true);
        if (names.size>limit) break;
      }
      if (names.size>limit) break;
    }
    const next=[...names.keys()].slice(0,limit).filter(validName);
    if (owner===document && document.parameters===definitions &&
        fields.size===next.length && next.every((name,i)=>definitions[i].name===name &&
          (definitions[i].type==="dateRange")===names.get(name))) return;

    owner=document;
    if (!sessions.has(owner)) sessions.set(owner,new Map(initial?.map(p=>[p.name,p])));
    values=sessions.get(owner);
    const previous=owner.parameters;
    // Native undo and cell undo restore SQL alone. Remember only the last
    // scalar types across removal or conversion to ranges, never their values.
    const typesByName=removed.get(owner) || new Map();
    for (const {name,type} of previous || []) if (type!=="dateRange" && (!next.includes(name) || names.get(name))) {
      typesByName.delete(name);
      typesByName.set(name,type);
      if (typesByName.size>limit) typesByName.delete(typesByName.keys().next().value);
    }
    removed.set(owner,typesByName);
    const list=next.map(name=>definition(name,names.get(name),previous,typesByName));
    for (const [name,entry] of values) {
      const field=list.find(p=>p.name===name);
      if (field?.type===entry.type) continue;
      values.delete(name);
      // One cell can change the binding for other, unedited cells.
      if (field && document.cells) changed(name,false);
    }
    definitions=owner.parameters=list.length?list:undefined;
    fields.clear();
    root.replaceChildren();
    root.hidden=!list.length;
    for (const {name,type} of list) {
      const group=node("div",null,"param-field");
      const range=type==="dateRange"?dateRangeInputs(name):null;
      const input=range?.start || node("input");
      const kind=range?null:select(types,type);
      if (kind && fixedTypes) kind.disabled=true;
      kind?.setAttribute("aria-label","Type for "+name);
      const currentType=()=>kind?.value??type;
      const id=(root.id || "historyParameters")+"-value-"+fields.size;
      const read=()=>range?{min:input.value,max:range.end.value}:input.value;
      const update=()=>{
        if (!range) input.removeAttribute("aria-invalid");
        values.set(name,{type:currentType(),value:read()});
        changed(name,false);
      };
      const label=node("label",name);
      label.title=":"+name;
      label.htmlFor=input.id=id;
      const row=node("div",null,"param-controls");
      fields.set(name,{input,kind,read,range,currentType});
      group.append(label,row);
      root.append(group);
      input.oninput=update;
      if (range) {
        group.classList.add("range-field");
        label.append(node("span"," · Date range"));
        label.title=":"+name+".min to :"+name+".max";
        input.value=values.get(name)?.value.min??"";
        range.end.value=values.get(name)?.value.max??"";
        range.end.oninput=update;
        row.append(range.controls);
        continue;
      }
      input.autocomplete="off";
      input.maxLength=16000;
      input.spellcheck=false;
      input.setAttribute("aria-label","Value for "+name);
      const render=()=>{
        input.type=kind.value==="date"?"date":"text";
        input.inputMode=kind.value==="number"?"decimal":"text";
        input.placeholder=kind.value==="number"?"Enter number":"Enter value";
        input.value=values.get(name)?.value??"";
        input.removeAttribute("aria-invalid");
      };
      render();
      kind.onchange=()=>{
        values.delete(name);
        definitions=owner.parameters=definitions.map(p=>p.name===name?{name,type:kind.value}:p);
        render();
        changed(name,true);
        input.focus();
      };
      row.append(input,kind);
    }
  }

  function bind(sql,onInvalid=input=>input.focus()) {
    const expected=new Map();
    for (const [name,field] of fields) expected.set(name,field.range?"dateRange":"text");
    const names=parameterKinds(sql,expected).map(p=>p.name);
    if (!names.length) return;
    if (names.length>limit || !names.every(name=>fields.has(name)))
      throw Error("Use up to 32 parameter names per document, each with at most 63 characters.");
    return names.map(name=>{
      const {input,currentType,read,range}=fields.get(name);
      const type=currentType(),value=read();
      try {validateValue(type,value);}
      catch (error) {
        const invalid=range && input.value && input.validity.valid?range.end:input;
        invalid.setAttribute("aria-invalid","true");
        onInvalid(invalid);
        throw Error(":"+name+" · "+error.message);
      }
      return {name,type,value};
    });
  }

  function insert(editor,{savedDefault=false}={}) {
    const start=editor.selectionStart,end=editor.selectionEnd;
    const name=textbox("parameter"), type=select(addTypes,"text");
    const help=node("p");
    modal("Add parameter",field("Name",name),field("Type",type),
      help,...(savedDefault?[node("p","Applying the dataset saves the default in plain text in the project.")]:[]));
    type.onchange=()=>{
      help.textContent=type.value==="dateRange"
        ?"Place the cursor after BETWEEN to insert the .min and .max dates. For a full calendar day, cast timestamp columns to DATE."
        :"Insert a named value at the cursor. Reuse the same name to apply one value in several places."+
          (savedDefault?"":" Values stay in this tab.");
    };
    action("Cancel",dismiss);
    const submit=action("Add parameter",()=>{
      const key=name.value.trim();
      if (!validName(key)) throw Error("Start with a letter or underscore. Use letters, digits and underscores only.");
      const existing=fields.has(key);
      if (!existing && fields.size>=limit) throw Error("Use up to 32 parameters per document.");
      const fragment=type.value==="dateRange"?":"+key+".min AND :"+key+".max":":"+key;
      const left=editor.value.slice(0,start);
      const prefix=type.value==="dateRange" && /\bBETWEEN$/i.test(left)?" ":"";
      const right=start+prefix.length+fragment.length;
      const sql=left+prefix+fragment+editor.value.slice(end);
      const found=markers(sql).filter(m=>m.start>=start && m.start<right);
      if (sql.length>editor.maxLength || found.length!==(type.value==="dateRange"?2:1) ||
          found.some(m=>m.name!==key) || found.at(-1).end!==right)
        throw Error("Place the cursor where a value belongs, outside quotes and comments.");
      dismiss();
      insertText(editor,start,end,prefix+fragment);
      const item=fields.get(key);
      if (existing) editor.focus();
      else if (item?.range) item.input.focus();
      else if (item) {
        item.kind.value=type.value;
        item.kind.onchange();
      }
    },"accent");
    name.oninput=()=>{
      $("error").hidden=true;
      const existing=fields.get(name.value.trim());
      type.disabled=!!existing;
      if (existing) type.value=existing.currentType();
      type.onchange();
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
    const names=new Map();
    for (const cell of cells) if (cell.type==="sql") {
      for (const [key,range] of kindsOf(cell.source)) {
        names.set(key,range || names.get(key)===true);
        if (names.size>limit) throw Error("Use up to 32 parameters per notebook.");
      }
    }
    const list=[...names.keys()].filter(validName).map(name=>
      definition(name,names.get(name),document.parameters,removed.get(document)));
    return list.length?list:undefined;
  }
  const inputs=()=>Array.from(fields,([name,f])=>({name,type:f.currentType(),value:f.read()}));
  return {show,bind,insert,forget,preview,inputs};
}
