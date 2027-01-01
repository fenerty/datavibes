import {dashboardLabel} from "./dashboard-source.js";
import {$,action,button,dismiss,field,modal,node,select,textbox} from "./ui.js";
import {category} from "./dashboard-chart.js";
import {choiceLabel,readChoice,dateField,valueMode} from "./dashboard-choices.js";
import {bindings} from "./dashboard-data.js";
import {filterTargets,pageNames,pageOf} from "./dashboard-layout.js";
import {labelOf} from "./dashboard-presets.js";

export const choiceText=value=>choiceLabel(value,category);
export const shortChoice=value=>Array.isArray(value) && value.length>1?value.length+" values":choiceText(value);
function affected(board,def){
  const targets=filterTargets(board,def);
  return board.widgets.filter((w,i)=>w.kind!=="text" && bindings(def).some(b=>b.source===w.source) &&
    (!targets || targets.includes(i)));
}
export function scopeText(board,def) {
  const pages=pageNames(board), list=bindings(def);
  const fields=list.map(f=>dashboardLabel(f.source)+" · "+f.column).join(", ");
  const targets=affected(board,def).map(w=>pages[pageOf(w)]+" / "+w.title);
  const page=def.page===undefined?"":pages[def.page]+" · ";
  return page+fields+" → "+(targets.join(", ") || "No visualizations");
}

function scopeDetails(board,def){
  const items=affected(board,def),pages=pageNames(board);
  const details=node("details",null,"dvScope"),list=node("ul");
  const named=items.length && items.every(w=>pageOf(w)===pageOf(items[0]))?" on "+pages[pageOf(items[0])]:"";
  const summary="Applies to "+items.length+(items.length===1?" visualization":" visualizations")+named;
  for(const w of items){
    const b=bindings(def).find(b=>b.source===w.source);
    list.append(node("li",(named?"":pages[pageOf(w)]+" / ")+w.title+" · "+dashboardLabel(b.source)+"."+b.column));
  }
  details.append(node("summary",summary),list);
  return details;
}

export function activeChip(board,def,value,clear){
  const title=(def.page===undefined?"":board.pages[def.page]+" · ")+labelOf(def.column);
  const chip=node("div",null,"dvApplied");
  const detail=button(title+" · "+shortChoice(value),()=>{
    const scope=scopeDetails(board,def);
    scope.open=true;
    modal(title,node("p",choiceText(value),"dvSelection"),scope);
    action("Close",dismiss);
  });
  detail.title=choiceText(value)+" · "+scopeText(board,def);
  detail.setAttribute("aria-haspopup","dialog");
  const remove=button("×",clear,"dashChip");
  remove.setAttribute("aria-label","Clear "+title);
  chip.append(detail,remove);
  return chip;
}

function pickerErrors(box){
  $("actions").prepend($("error"));
  box.oninput=()=>{
    $("error").hidden=true;
    box.querySelector("[aria-invalid]")?.removeAttribute("aria-invalid");
  };
}

function choiceFields(box,mode,value,answer){
  let read;
  if(mode==="range"){
    const from=node("input"),to=node("input");
    from.type=to.type="date";
    from.value=value?.from || "";
    to.value=value?.to || "";
    const pair=node("div",null,"dashRow dvDatePair");
    pair.append(field("Start date",from),field("End date",to));
    box.append(pair,node("small","Includes both dates and all times on the end date."));
    read=()=>({from:from.value,to:to.value});
  } else {
    const chosen=new Set(value || []);
    const suggestions=new Set((answer?.rows || []).map(([v])=>v));
    const choices=new Set([...chosen,...suggestions]);
    const list=node("div",null,"dvValues"),search=textbox(""),count=node("span");
    search.type="search";
    search.maxLength=4096;
    search.placeholder="Search values";
    search.setAttribute("aria-label","Search values");
    count.setAttribute("role","status");
    function render(){
      count.textContent=chosen.size+" selected · Choose up to 32";
      list.replaceChildren();
      for(const v of choices){
        if(!category(v).toLowerCase().includes(search.value.toLowerCase())) continue;
        const label=node("label"),input=node("input");
        input.type="checkbox";input.checked=chosen.has(v);
        input.onchange=()=>{
          if(input.checked && chosen.size===32){
            input.checked=false;count.textContent="Choose up to 32 values.";return;
          }
          if(input.checked) chosen.add(v);else chosen.delete(v);
          count.textContent=chosen.size+" selected · Choose up to 32";
        };
        label.append(input,node("span",category(v)));
        if(answer?.rows && !suggestions.has(v)){
          const hint=node("small",answer.more?"Outside suggestions":"No match");
          hint.setAttribute("aria-hidden","true");
          input.setAttribute("aria-description",hint.textContent);
          label.append(hint);
        }
        list.append(label);
      }
      if(!list.childElementCount) list.append(node("p","No matching values."));
    }
    search.oninput=render;
    box.append(search,list,count);
    if(answer?.more) box.append(node("small","First 200 choices shown. Search for an exact value to add it."),
      button("Add exact value",()=>{
        if(!search.value || chosen.size===32) return;
        choices.add(search.value);chosen.add(search.value);render();
        list.querySelector("input:checked")?.scrollIntoView({block:"nearest"});
      },"linkAction"));
    render();
    read=()=>[...chosen];
  }
  return ()=>{
    const raw=read();
    try{return readChoice(raw,mode);}
    catch(error){
      const inputs=box.querySelectorAll("input");
      const invalid=inputs[mode==="range" && raw.from?1:0];
      invalid.setAttribute("aria-invalid","true");
      invalid.focus();
      throw error;
    }
  };
}

// A widget restriction is part of its saved definition, independent of the
// interactive filter strip. Read values once per selected field, on demand.
export function widgetFilter(item,table,load,warning,apply){
  const saved=item.fixedFilter;
  const fieldName=select([["","Choose a field"],...table.columns.map(([key])=>[key,key])],saved?.column || "");
  const mode=select([["multi","Values"],["range","Date range"]],valueMode(saved?.value)==="range"?"range":"multi");
  const method=field("Filter type",mode);
  const body=node("div",null,"dvPicker");
  const scope=node("p","Only "+item.title+" is filtered. Shared filters still apply to this visualization when it is in their scope. Reset keeps this filter.");
  modal("Widget filter",scope,field("Filter field",fieldName),method,body,
    node("p","The full project saves filter values in plain text."),...(warning?[node("p",warning,"warning")]:[]));
  pickerErrors(body);
  let read;
  if(saved) action("Remove filter",()=>apply(null),"remove");
  action("Cancel",dismiss);
  const commit=action("Apply",()=>{
    if(!read) return;
    const value=read();
    apply({column:fieldName.value,value:Array.isArray(value) && value.length===1?value[0]:value});
  },"accent");
  async function show(event){
    $("error").hidden=true;
    const origin=event?.target===mode?mode:fieldName;
    const name=fieldName.value;
    const kind=table.columns.find(([key])=>key===name)?.[1];
    method.hidden=!dateField(kind);
    if(method.hidden) mode.value="multi";
    read=null;
    commit.disabled=true;
    body.replaceChildren();
    if(!name) return;
    const old=saved?.column===name?saved.value:undefined;
    let answer;
    if(mode.value==="multi"){
      const loading=node("span","Loading values…");
      loading.setAttribute("role","status");
      body.append(loading);
      try{
        answer=await load(name);
        if(answer.error) throw Error(answer.error);
      }catch(error){
        if(body.isConnected) body.replaceChildren(node("p",error.message,"warning"),button("Retry",show));
        commit.disabled=true;
        return;
      }finally{
        if(body.isConnected && document.activeElement===document.body) origin.focus();
      }
      if(!body.isConnected) return;
      body.replaceChildren();
    }
    const value=valueMode(old)==="range"?mode.value==="range"?old:undefined:
      mode.value==="range" || old===undefined?undefined:[].concat(old);
    read=choiceFields(body,mode.value,value,answer);
    commit.disabled=false;
  }
  fieldName.onchange=()=>{mode.value="multi";show();};
  mode.onchange=show;
  show().then(()=>{if(body.isConnected) fieldName.focus();});
}

// Keep edits local until Apply. Storing a selection in the project always
// needs its own visible action, even when changing an existing default.
export function advancedPicker(board,def,old,answer,editing,apply){
  const open=()=>{
    const box=node("div",null,"dvPicker");
    if(answer?.related) box.append(node("small","Choices reflect other applied filters. Your selections stay available until you clear them."));
    const read=choiceFields(box,def.mode,old?.value,answer);
    box.append(scopeDetails(board,def));
    const remember=node("input");
    if(editing){
      remember.type="checkbox";remember.checked=def.initial!==undefined;
      const label=node("label",null,"dashRow");
      label.append(remember,node("span","Save as default in this project"));
      box.append(label,node("small","Saved defaults include your selections in plain text."));
    }
    modal("Filter "+labelOf(def.column),box);
    pickerErrors(box);
    action(editing && def.initial!==undefined?"Clear and remove default":"Clear",()=>{
      if(editing) delete def.initial;
      dismiss();apply(undefined);
    });
    action("Cancel",dismiss);
    action(!editing && board.applyMode?"Done":"Apply",()=>{
      const next=read();
      if(editing && remember.checked) def.initial=next;
      else if(editing) delete def.initial;
      dismiss();
      apply(next);
    },"accent");
    box.querySelector("input").focus();
  };
  const pick=button(old?shortChoice(old.value):def.mode==="range"?"All dates":"All values",open,"dvPickerButton");
  pick.setAttribute("aria-haspopup","dialog");
  pick.title=old?choiceText(old.value):pick.textContent;
  return pick;
}

export function applyBar(board,changes,apply,cancel){
  const bar=node("div",null,"dashRow dvApply");
  const commit=button("Apply",apply,"dashPrimary");
  commit.disabled=!changes.length;
  bar.append(commit);
  if(changes.length){
    const detail=button(changes.length+" pending",()=>{
      const list=node("div",null,"dvSelection");
      for(const {before,after} of changes){
        const field=before || after;
        const page=board.filters.find(f=>f.source===field.source && f.column===field.column)?.page;
        const prefix=page===undefined?"":board.pages[page]+" · ";
        list.append(node("strong",prefix+dashboardLabel(field.source)+" · "+labelOf(field.column)),
          node("p",(before?choiceText(before.value):"All")+" → "+(after?choiceText(after.value):"All")));
      }
      modal("Pending filter changes",list);
      action("Close",dismiss);
    },"linkAction");
    detail.setAttribute("aria-haspopup","dialog");
    const note=node("div",null,"dashRow");
    note.setAttribute("role","status");
    note.append(detail,node("span","· Charts show applied filters"));
    bar.append(button("Cancel",cancel),note);
  }
  return bar;
}
