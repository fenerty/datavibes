import {button,field,node,select,textbox} from "./ui.js";
import {addSchema,schemaNames,sourceLayer} from "./schemas.js";

// Replacing Cycling keeps its original import convention. An explicit
// Start new workspace has no dependency on the outgoing catalog.
export function replacementProject(current) {
  return {sources:[],views:[],demo:false,...(current.demo?{}:{schemas:["default"]})};
}

// Keep new names local to this dialog until the user accepts the import.
// Only the destinations actually selected travel to a new project.
export function destinations(project) {
  const editor=node("div",null,"newSchema");
  editor.hidden=true;
  const registered=schemaNames(project);
  const names=new Set(registered);
  const initial=!project.demo && names.has("default")?"default":registered[0];
  const name=textbox("");
  name.removeAttribute("maxlength");
  const target=node("strong");
  const warning=node("p",null,"warning");
  warning.setAttribute("role","alert");
  let pending;
  function reset(){
    pending=null;
    editor.hidden=warning.hidden=true;
    name.value="";
  }
  function sync(){
    if(pending && (!pending.isConnected || pending.disabled))reset();
  }
  function cancel(){
    const control=pending;
    reset();
    control?.focus();
  }
  function create(){
    const key=name.value.trim().toLowerCase();
    try{
      if(names.has(key))throw Error("Schema "+key+" already exists. Select it in the list.");
      addSchema({schemas:[...names]},key);
    }catch(error){
      warning.textContent=error.message;
      warning.hidden=false;
      name.focus();
      return;
    }
    names.add(key);
    const control=pending;
    for(const entry of editor.closest("#content").querySelectorAll(".destinationSchema")){
      entry.add(new Option(key,key),entry.options.length-1);
    }
    reset();
    if(control.isConnected && !control.disabled){
      control.value=key;
      control.dispatchEvent(new Event("change",{bubbles:true}));
      control.focus();
    }
  }
  const discard=button("Cancel",cancel);
  discard.setAttribute("aria-label","Cancel schema");
  editor.append(target,field("Schema name",name),discard,button("Create",create,"accent"),warning);
  name.oninput=()=>{warning.hidden=true;};
  name.onkeydown=e=>{
    if(e.isComposing || !["Escape","Enter"].includes(e.key))return;
    e.preventDefault();
    e.stopPropagation();
    if(e.key==="Escape")cancel();else create();
  };
  function picker(value=initial,changed,creating){
    const control=select([...names].map(n=>[n,n]),value);
    control.className="destinationSchema";
    control.add(new Option("+ Create schema",""));
    let last=value;
    control.onchange=()=>{
      if(control.value){
        last=control.value;
        if(pending===control)reset();
        changed?.();
        return;
      }
      control.value=last;
      pending=control;
      target.textContent=creating?.() || "New schema for this folder rule";
      name.value="";
      warning.hidden=true;
      editor.hidden=false;
      name.focus();
    };
    return control;
  }
  function registry(base,sources){
    sync();
    if(pending){
      name.focus();
      throw Error("Create the schema or cancel before continuing.");
    }
    if(!base.schemas && sources.every(s=>sourceLayer(s)==="bronze"))return {};
    const schemas=[...new Set([...schemaNames(base),...sources.map(sourceLayer)])];
    return {schemas:schemaNames({schemas})};
  }
  return {picker,editor,registry,reset,sync,initial};
}
