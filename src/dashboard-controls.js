import {dashboardLabel} from "./dashboard-source.js";
import {action,button,dismiss,field,modal,node,textbox} from "./ui.js";
import {category} from "./dashboard-chart.js";
import {choiceLabel,readChoice} from "./dashboard-choices.js";
import {bindings} from "./dashboard-data.js";
import {pageNames,pageOf} from "./dashboard-layout.js";
import {labelOf} from "./dashboard-presets.js";

export const choiceText=value=>choiceLabel(value,category);
export const shortChoice=value=>Array.isArray(value) && value.length>1?value.length+" values":choiceText(value);
function affected(board,def){
  return board.widgets.filter((w,i)=>w.kind!=="text" && bindings(def).some(b=>b.source===w.source) &&
    (!def.targets || def.targets.includes(i)));
}
export function scopeText(board,def) {
  const pages=pageNames(board), list=bindings(def);
  const fields=list.map(f=>dashboardLabel(f.source)+" · "+f.column).join(", ");
  const targets=affected(board,def).map(w=>pages[pageOf(w)]+" / "+w.title);
  return fields+" → "+(targets.join(", ") || "No visualizations");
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
  const title=labelOf(def.column);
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

// Keep edits local until Apply. Storing a selection in the project always
// needs its own visible action, even when changing an existing default.
export function advancedPicker(board,def,old,answer,editing,apply){
  const open=()=>{
    const box=node("div",null,"dvPicker");
    let read;
    if(def.mode==="range"){
      const from=node("input"),to=node("input");
      from.type=to.type="date";
      from.value=old?.value.from || "";
      to.value=old?.value.to || "";
      const pair=node("div",null,"dashRow dvDatePair");
      pair.append(field("Start date",from),field("End date",to));
      box.append(pair,node("small","Includes both dates and all times on the end date."));
      read=()=>({from:from.value,to:to.value});
    } else {
      const chosen=new Set(old?.value || []);
      const choices=new Set([...chosen,...(answer?.rows || []).map(([v])=>v)]);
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
    box.append(scopeDetails(board,def));
    const remember=node("input");
    if(editing){
      remember.type="checkbox";remember.checked=def.initial!==undefined;
      const label=node("label",null,"dashRow");
      label.append(remember,node("span","Save as default in this project"));
      box.append(label,node("small","Saved defaults include your selections in plain text."));
    }
    modal("Filter "+labelOf(def.column),box);
    action(editing && def.initial!==undefined?"Clear and remove default":"Clear",()=>{
      if(editing) delete def.initial;
      dismiss();apply(undefined);
    });
    action("Cancel",dismiss);
    action(!editing && board.applyMode?"Done":"Apply",()=>{
      const next=readChoice(read(),def.mode);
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

export function applyBar(changes,apply,cancel){
  const bar=node("div",null,"dashRow dvApply");
  const commit=button("Apply",apply,"dashPrimary");
  commit.disabled=!changes.length;
  bar.append(commit);
  if(changes.length){
    const detail=button(changes.length+" pending",()=>{
      const list=node("div",null,"dvSelection");
      for(const {before,after} of changes){
        const field=before || after;
        list.append(node("strong",dashboardLabel(field.source)+" · "+labelOf(field.column)),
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
