import {$,action,button,dismiss,modal,node} from "./ui.js";
import {sourceKey} from "./schemas.js";
import {ruleText} from "./catalog-ui.js";

// A rejected change belongs to the attempted inputs, not to the current
// catalog. Track each separately so refreshing file B cannot clear file A.
export function refreshQuality(state,form,openQuality){
  const status=$("refreshStatus");
  const applied=new Map(), pending=new Map();
  const stamp=time=>time.toLocaleString(undefined,{dateStyle:"medium",timeStyle:"medium"});
  const count=n=>n.toLocaleString();
  const sourceText=keys=>keys.length===1?keys[0]:keys.length+" inputs";

  function details(attempt,keys,links=false){
    const box=node("div",null,"refreshIssue");
    box.append(node("strong","Required checks failed on the proposed data"),
      node("p",links?"This attempt changed no tables. Correct and retry the inputs listed below.":
        "No tables or reports were replaced. Correct the input and refresh again."));
    for(const failure of attempt.checks){
      const {table,column,label,total,failed,type}=failure;
      const line=node("div",null,"refreshCheck");
      const target=node("div");
      target.append(node("code",table+(column?" · "+column:"")),node("div",label));
      line.append(target,node("strong",type==="nonempty"?"Empty table":
        count(failed)+" of "+count(total)+(total===1?" row failed":" rows failed")));
      if(links && state.project.annotations?.some(a=>a.table===table && a.column===column &&
        a.expectations?.some(rule=>rule.type===type))){
        const link=button("View current rule",()=>{
          dismiss();
          openQuality(table,column,type);
        },"catalogText");
        target.append(link);
      }
      box.append(line);
    }
    const kept=node("div",null,"refreshKept");
    for(const key of keys) kept.append(node("div",key+" · Last applied "+stamp(applied.get(key))));
    box.append(kept);
    return box;
  }

  function retry(attempt){
    if(attempt.route==="files") form.replaceFiles();
    else form.folder(attempt.route==="folder");
  }
  function render(){
    status.replaceChildren();
    status.hidden=!pending.size;
    state.refreshWarning="";
    if(!pending.size) return;
    const groups=new Map();
    for(const [key,attempt] of pending){
      if(!groups.has(attempt)) groups.set(attempt,[]);
      groups.get(attempt).push(key);
    }
    const latest=[...groups.keys()].at(-1);
    const keys=[...pending.keys()];
    const times=new Set(keys.map(key=>applied.get(key)));
    const kept="Showing previous data for "+sourceText(keys)+
      (times.size===1?" · Last applied "+stamp(times.values().next().value):" · Multiple load times");
    state.refreshWarning="Refresh blocked. "+kept;
    const message=node("div");
    message.setAttribute("role","status");
    message.append(node("strong","Refresh blocked"),node("span",kept));
    status.append(message,button("Review",()=>{
      const list=node("div");
      for(const [attempt,targets] of [...groups].reverse()){
        list.append(node("h3",sourceText(targets)+" · "+stamp(attempt.at)),details(attempt,targets,true));
        if(groups.size>1) list.append(button("Retry "+sourceText(targets),()=>retry(attempt)));
      }
      modal("Refresh blocked",list);
      action("Close",dismiss);
      if(groups.size===1) action("Retry refresh",()=>retry(latest),"accent");
    }));
    if(groups.size===1) status.append(button("Retry",()=>retry(latest)));
  }

  function reset(){
    applied.clear();
    pending.clear();
    render();
  }
  function accepted(sources,replacing,targets){
    if(replacing) reset();
    const current=new Set(sources.map(sourceKey)), now=new Date();
    for(const key of applied.keys()){
      if(!current.has(key)){
        pending.delete(key);
        applied.delete(key);
      }
    }
    for(const key of current){
      if(!applied.has(key) || targets.includes(key)){
        applied.set(key,now);
        pending.delete(key);
      }
    }
    render();
  }
  function reject(targets,route,failed){
    const attempt={at:new Date(),route,checks:failed.map(rule=>({
      table:rule.table,column:rule.column,type:rule.type,label:ruleText(rule),
      total:rule.total,failed:rule.failed
    }))};
    for(const key of targets){
      pending.delete(key);
      pending.set(key,attempt);
    }
    render();
    // Busy refresh controls can lose the dialog's natural return focus.
    $("dialog").addEventListener("close",()=>{
      if(!document.querySelector("dialog[open]") && document.activeElement===document.body)
        status.querySelector("button")?.focus();
    },{once:true});
    return details(attempt,targets);
  }
  return {reset,accepted,reject};
}
