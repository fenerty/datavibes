import {relationKind,sourceKey} from "./schemas.js";
import {$,node,button} from "./ui.js";
import {keyOf} from "./project.js";
import {sourceInputs,describeStep} from "./pipeline-controls.js";
import {measureJoin} from "./join-grain.js";

const count=(n,label)=>n.toLocaleString()+" "+label+(n===1?"":"s");

// The full join is measured before downstream filters. Never imply that a
// custom step still uses the inputs selected in its paused controls.
export function checkJoin(steps,index,session) {
  const source=steps[0];
  if (!["left","inner"].includes(source.mode) || steps.slice(0,index+1).some(s=>s.custom)) return;
  return measureJoin(source,sql=>session.request({op:"run",sql}));
}

export function getJoinCount(source,{left,unmatched,extra}) {
  return left+(source.rightSum?0:extra)-(source.mode==="left"?0:unmatched);
}

export function showImpact(source,stats) {
  const root=$("joinImpact");
  root.replaceChildren();
  root.hidden=!stats;
  if (!stats) return;
  const {left,unmatched,multiple,extra,repeated,many}=stats;
  const kept=source.mode==="left";
  const out=getJoinCount(source,stats);
  const keys=source.rightKey2?source.rightKey+" and "+source.rightKey2:source.rightKey;
  const available=source.right.columns.length>(source.rightKey2?2:1);
  root.classList.toggle("expanded-join",!!(source.rightSum?repeated:multiple));
  root.append(node("strong",(kept?"Left":"Inner")+" join"+(source.rightKey2?" · 2 keys":"")),
    node("span",count(left,"left row")+" → "+count(out,"output row")+" · "+
      unmatched.toLocaleString()+" unmatched "+(kept?"kept":"excluded")));
  if (source.rightSum) root.append(node("div","Summed "+source.rightSum+" per "+keys+
    " before joining. Check the invalid amount count for incomplete totals."));
  else if (multiple) root.append(node("div",count(multiple,"left row")+" matched more than once, adding "+
    count(extra,"row")+". Totals from "+source.first.name+" can repeat. "+
    (available?"Use Sum before join in Source to total a field per "+keys+".":
      "Check that the right table has one row per "+keys+".")));
  if (repeated) root.append(node("div",many && !source.rightSum?
    "Many-to-many · "+count(many,"key pair")+" repeated on both sides.":
    count(repeated,"matched key pair")+" repeated on the left. Right-side amounts can repeat."));
}

export function inputHint(s) {
  if (s.mode==="append" && !s.others.size) return "Select another table to append its rows.";
  if (["left","inner"].includes(s.mode) && (!s.leftKey || !s.rightKey))
    return "Choose a matching column on each side of the join.";
  if (s.leftKey2!==undefined && (!s.leftKey2 || !s.rightKey2))
    return "Choose both columns for the second key or remove it.";
  return "";
}

function matching(tables) {
  const first=new Map(tables[0].columns);
  return !tables[0].columns.some(([k])=>k.toLowerCase()==="dv_input") &&
    tables.every(t=>t.columns.length===first.size && t.columns.every(([k,v])=>first.get(k)===v));
}

function inputDetails(table,source,tag) {
  const item=node("details");
  const row=node("summary");
  const name=node("div",keyOf(table));
  const file=source?.file?.name || source?.pattern || (source?.fileCount && source.fileCount+" combined files");
  if (file) name.append(node("small",file));
  row.append(name,node("span",tag));
  item.append(row);
  item.ontoggle=()=>{
    if (!item.open || item.childElementCount>1) return;
    const schema=node("dl");
    const renamed=new Map(source?.renames);
    for (const [key,type] of table.columns) {
      const label=renamed.has(key)?renamed.get(key)+" → "+key:key;
      schema.append(node("dt",label),node("dd",type));
    }
    item.append(schema);
  };
  return item;
}

export function renderInputs(state,steps,index,preview,append) {
  const root=$("pipelineInputs"), s=steps[0];
  const custom=steps.slice(0,index+1).some(t=>t.custom);
  root.replaceChildren();
  root.hidden=false;
  if (custom && !preview) {
    root.append(node("p","Run the SQL to see its inputs.","explain"));
    return;
  }
  const tables=custom?preview.depends.map(k=>state.catalog.find(t=>keyOf(t)===k)).filter(Boolean):
    index===2?[steps[2].table]:sourceInputs(s);
  const available=index===0 && !custom;
  const all=available?s.tables:tables;
  const selected=new Set(tables);
  const title=available?tables.length+" of "+count(all.length,s.layer?"input":"table")+" selected":
    (custom?"Query inputs":"Inputs")+" · "+tables.length;
  const heading=node("h3",title);
  heading.setAttribute("role","status");
  root.append(heading);
  if (all.length) {
    const sources=new Map(state.project.sources.map(t=>[sourceKey(t),t]));
    const list=node("div",null,"input-details");
    for (const t of all) {
      const tag=!selected.has(t)?"Unused":available?(
        ["left","inner"].includes(s.mode)?(t===s.first?"Left":"Right"):"Selected"):count(t.columns.length,"column");
      const item=inputDetails(t,relationKind(t)==="table"?sources.get(keyOf(t)):null,tag);
      if (selected.has(t)) item.className="included";
      list.append(item);
    }
    root.append(list);
  }
  if (available && s.mode==="single" && all.length>1 && all.every(t=>relationKind(t)==="table") && matching(all)) {
    const quick=button(all.length===2?"Append both tables":"Append all "+all.length+" tables",append);
    quick.id="appendAll";
    heading.after(quick,node("p","Matching columns. Append keeps every row, including repeats.","explain"));
  }
}

export function stepLabels(tabs,steps,index) {
  const source=steps[0];
  const first=source.mode==="append" && !source.custom?"Append "+(source.others.size+1)+"/"+source.tables.length:describeStep(0,source);
  const output=s=>s?.layer && s.name?keyOf(s):s?.name;
  const names=[source.layer && source.mode==="single" && !source.custom?keyOf(source.first):first,output(steps[1]),output(steps[2])];
  $("steps").classList.toggle("flexible",!!source.layer);
  for (const [i,tab] of tabs.entries()) {
    tab.querySelector("span").textContent=source.layer?["Input","Transform","Optional"][i]:["Bronze","Silver","Gold"][i];
    const caption=tab.querySelector("small");
    const label=names[i] || (i===1?"Clean rows":"Aggregate");
    if (caption.textContent!==label) caption.textContent=label;
    tab.title=label;
    if (i===index) tab.setAttribute("aria-current","step");
    else tab.removeAttribute("aria-current");
  }
}
