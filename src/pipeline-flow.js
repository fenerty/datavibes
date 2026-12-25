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

export function showImpact(source,stats) {
  const root=$("joinImpact");
  root.replaceChildren();
  root.hidden=!stats;
  if (!stats) return;
  const {left,unmatched,multiple,extra}=stats;
  const kept=source.mode==="left";
  const out=left+(source.rightSum?0:extra)-(kept?0:unmatched);
  root.classList.toggle("expanded-join",!!multiple && !source.rightSum);
  root.append(node("strong",(kept?"Left":"Inner")+" join"),
    node("span",count(left,"left row")+" → "+count(out,"output row")+" · "+
      unmatched.toLocaleString()+" unmatched "+(kept?"kept":"excluded")));
  if (source.rightSum) root.append(node("div","Summed "+source.rightSum+" per "+source.rightKey+
    " before joining. Check the invalid amount count for incomplete totals."));
  else if (multiple) root.append(node("div",count(multiple,"left row")+" matched more than once, adding "+
    count(extra,"row")+". Totals from "+source.first.name+" can repeat. "+
    (source.right.columns.length>1?"Use Sum before join in Source to total a field per "+source.rightKey+".":
      "Check that the right table has one row per "+source.rightKey+".")));
}

export function inputHint(s) {
  if (s.mode==="append" && !s.others.size) return "Select another table to append its rows.";
  if (["left","inner"].includes(s.mode) && (!s.leftKey || !s.rightKey))
    return "Choose a matching column on each side of the join.";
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
  const file=source?.file?.name || source?.pattern;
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
  const title=available?tables.length+" of "+count(all.length,"table")+" selected":
    (custom?"Query inputs":"Inputs")+" · "+tables.length;
  const heading=node("h3",title);
  heading.setAttribute("role","status");
  root.append(heading);
  if (all.length) {
    const sources=new Map(state.project.sources.map(t=>[t.name,t]));
    const list=node("div",null,"input-details");
    for (const t of all) {
      const tag=!selected.has(t)?"Unused":available?(
        ["left","inner"].includes(s.mode)?(t===s.first?"Left":"Right"):"Selected"):count(t.columns.length,"column");
      const item=inputDetails(t,t.layer==="bronze"?sources.get(t.name):null,tag);
      if (selected.has(t)) item.className="included";
      list.append(item);
    }
    root.append(list);
  }
  if (available && s.mode==="single" && all.length>1 && matching(all)) {
    const quick=button(all.length===2?"Append both tables":"Append all "+all.length+" tables",append);
    quick.id="appendAll";
    heading.after(quick,node("p","Matching columns. Append keeps every row, including repeats.","explain"));
  }
}

export function stepLabels(tabs,steps,index) {
  const source=steps[0];
  const first=source.mode==="append" && !source.custom?"Append "+(source.others.size+1)+"/"+source.tables.length:describeStep(0,source);
  const names=[first,steps[1]?.name,steps[2]?.name];
  for (const [i,tab] of tabs.entries()) {
    const caption=tab.querySelector("small");
    const label=names[i] || (i===1?"Clean rows":"Aggregate");
    if (caption.textContent!==label) caption.textContent=label;
    tab.title=label;
    if (i===index) tab.setAttribute("aria-current","step");
    else tab.removeAttribute("aria-current");
  }
}
