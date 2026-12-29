import {$,button,grid,node,problem} from "./ui.js";
import {keyOf} from "./project.js";
import {relation} from "./transforms.js";
import {sourceInputs} from "./pipeline-controls.js";
import {jobGraph} from "./job-graph.js";

export const committed=s=>!!s?.saved && s.sql===s.saved.sql && s.name===s.saved.name && (!s.layer || s.saved.layer===s.layer);

// Each path retains its own editable controls. Share a parent only when the
// prepared SQL, saved relation and current source describe the same data.
export function siblings(steps,others){
  const [source,clean]=steps;
  if(!committed(clean)) return [];
  return others.filter(({steps:[input,prepare,summary]})=>summary && committed(prepare) &&
    input.sql===source.sql && prepare.sql===clean.sql && keyOf(prepare.saved)===keyOf(clean.saved));
}

export function copyParent(steps){
  const copy=structuredClone(steps.slice(0,2));
  // Link to the actual view so candidate installs can detect replacements.
  if(steps[0].saved) copy[0].saved=steps[0].saved;
  copy[1].saved=steps[1].saved;
  return copy;
}

function references(s,catalog){
  if(!s.custom) return [];
  if(s.observed) return s.observed;
  if(committed(s)) return catalog.find(t=>keyOf(t)===keyOf(s.saved))?.depends || [];
  return [];
}

// Input samples use the same restricted preview path as the selected output.
// For custom SQL, only show relations actually bound on the last run.
export function inputChoices(steps,index,catalog){
  const [source,prepare]=steps;
  const item=steps[index];
  const table=t=>({key:keyOf(t),sql:"SELECT * FROM "+relation(t)});
  if(item.custom) return references(item,catalog)
    .map(key=>catalog.find(t=>keyOf(t)===key)).filter(Boolean).map(table);
  if(index===2) return [table(prepare.saved)];
  if(index===1) return [{key:source.custom?"Custom SQL":"Source",sql:prepare.sqlInput}];
  const choices=sourceInputs(source).filter(Boolean).map(table);
  if(["left","inner"].includes(source.mode))
    choices.forEach((t,i)=>{t.label=i?"Right input":"Left input";});
  return choices;
}

// Keep siblings in place as selection moves between paths.
const draftOrder=new WeakMap();
let nextDraft=0;
function position(step,catalog){
  const i=step.saved?catalog.findIndex(t=>keyOf(t)===keyOf(step.saved)):-1;
  if(i>=0) return i;
  if(!draftOrder.has(step)) draftOrder.set(step,++nextDraft);
  return catalog.length+draftOrder.get(step);
}

export function pipelineGraph(steps,index,others,catalog,pick,selectedInput){
  const nodes=[];
  function add(kind,caption,name,stage,after,target){
    const taskId=String(nodes.length);
    nodes.push({taskId,kind,name,stage,after,caption,target});
    return taskId;
  }
  const [source,clean,summary]=steps;
  const inputs=inputChoices(steps,0,catalog);
  const joined=["inner","left"].includes(source.mode) && !source.custom;
  const single=source.mode==="single" && !source.custom;
  const visibleTables=new Map();
  const roots=single?[]:inputs.slice(0,12).map((t,i)=>{
    const layer=t.key.split(".")[0];
    const id=add("source",layer[0].toUpperCase()+layer.slice(1),t.key,t.label || "Input",[],{index:0,input:i});
    visibleTables.set(t.key,id);
    return id;
  });
  const operation={append:"Append rows",inner:"Inner join",left:"Left join"};
  const paired=source.leftKey2!==undefined;
  const complete=source.leftKey && source.rightKey && (!paired || (source.leftKey2 && source.rightKey2));
  const root=add(single?"source":"sql",source.layer?(single && source.first.kind==="view"?"View":"Source"):single && inputs[0].key.startsWith("bronze.")?"Bronze":"Source",
    source.custom?"Custom SQL":single?inputs[0].key:operation[source.mode],
    joined?(!complete?"Choose keys":paired?"2 keys":"1 key"):single?"Source":source.custom && !source.observed?"Run to check":inputs.length+" inputs",roots,{index:0});
  if(single) visibleTables.set(inputs[0].key,root);
  // A hand-written SELECT can bypass the visual parent. Do not draw that
  // edge until the saved definition or a completed preview proves the link.
  const links=(item,parent)=>item.custom
    ? references(item,catalog).map(key=>visibleTables.get(key)).filter(id=>id!==undefined)
    : [parent];
  const output=(s,fallback)=>s.layer && s.name?keyOf(s):s.name || fallback;
  const silver=clean && add("sql",clean.layer?"Prepare":"Silver",output(clean,"Prepare"),
    clean.custom?"Custom SQL":committed(clean)?"Saved":"Prepare",
    links(clean,root),{index:1});
  if(committed(clean)) visibleTables.set(keyOf(clean.saved),silver);
  const leaf=(s,path)=>add("dashboard",s.layer?"Summarize":"Gold",output(s,"Summarize"),
    s.custom?"Custom SQL":committed(s)?"Saved":"Summarize",links(s,silver),{index:2,path});
  const branches=siblings(steps,others).map(path=>({s:path.steps[2],path}));
  if(summary) branches.push({s:summary});
  for(const item of branches) item.order=position(item.s,catalog);
  for(const {s,path} of branches.sort((a,b)=>a.order-b.order)) leaf(s,path);
  const active=nodes.find(n=>n.target.index===index && !n.target.path && n.target.input===selectedInput)
    || nodes.find(n=>n.target.index===index && !n.target.path && n.target.input===undefined);
  const graph=jobGraph(nodes,active,n=>pick(n.target),{title:"Pipeline dependencies",trace:true});
  if(inputs.length>12) graph.append(node("small","First 12 inputs shown. Use the input menu to inspect all tables.","jobHint"));
  if(steps.slice(0,index+1).some(s=>s.custom))
    graph.append(node("small","Custom SQL controls its own inputs. Only verified links are shown.","jobHint"));
  return graph;
}

export function stepPreview(runBatch,changed){
  const bar=$("flowPreview"),panel=$("flowInput");
  let active=-1,choices=[],output,version=0;
  const count=n=>n.toLocaleString()+(n===1?" row":" rows");
  function back(){
    active=-1;
    version++;
    panel.hidden=true;
    panel.replaceChildren();
    $("editor").classList.remove("showInput");
  }
  function reset(){
    back();
    choices=[];
    output=undefined;
    bar.replaceChildren();
    bar.hidden=true;
  }
  function select(index){
    if(index===active || (index!==-1 && !choices[index])) return;
    back();
    active=index;
    draw();
    changed(index);
    if(index===-1) return;
    const input=choices[index],ticket=version;
    panel.hidden=false;
    $("editor").classList.add("showInput");
    panel.replaceChildren(node("p","Reading "+input.key+"…"));
    runBatch(async(_request,closed,worker)=>{
      const data=await worker.request({op:"run",sql:input.sql,guided:true});
      if(closed() || ticket!==version) return;
      const total=data.stats.total;
      const title=node("div",null,"flowCount");
      title.append(node("strong",input.key),node("span",count(total)+" in"+(output?" → "+count(output.stats.total)+" out":"")+
        (data.more?" · First 200 shown":"")+(data.fields.length<data.allColumns.length?" · First "+data.fields.length+" columns":"")));
      panel.replaceChildren(title,grid(data.fields,data.rows,data.types));
    },"Reading input…").catch(e=>{
      if(ticket!==version) return;
      panel.replaceChildren(node("p","Input unavailable. Choose Output to return to this step."));
      problem(e);
    }).finally(()=>{
      if(version===ticket && document.activeElement===document.body) bar.querySelector("[aria-pressed=true],select")?.focus({preventScroll:true});
    });
  }
  function draw(){
    bar.replaceChildren();
    bar.hidden=!choices.length;
    const tab=(text,i)=>{
      const b=button(text,()=>{select(i);bar.querySelector("[aria-pressed=true]")?.focus({preventScroll:true});});
      b.setAttribute("aria-pressed",String(active===i));
      bar.append(b);
    };
    tab("Output",-1);
    if(choices.length<=2){
      choices.forEach((item,i)=>{
        tab(item.label || (choices.length===1?"Input":"Input "+(i+1)),i);
        bar.lastChild.title=item.key;
      });
    }else{
      const picker=node("select");
      picker.setAttribute("aria-label","Preview input");
      picker.add(new Option("Choose input",""));
      choices.forEach((item,i)=>picker.add(new Option(item.key,String(i))));
      if(active>=0) picker.value=String(active);
      picker.onchange=()=>{select(picker.value===""?-1:Number(picker.value));bar.querySelector("select").focus();};
      bar.append(picker);
    }
    if(active===-1 && output?.materialization){
      const {mode}=output.materialization;
      bar.append(node("span",({built:"Built in memory",reused:"Reused in memory",live:"Live query"})[mode],"jobHint"));
    }
  }
  return {reset,select,get selected(){return active<0?undefined:active;},
    show(items,preview){back();choices=items;output=preview;draw();}};
}
