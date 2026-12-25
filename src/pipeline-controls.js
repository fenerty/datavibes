import { $, button, field, node, select, textbox } from "./ui.js";
import { keyOf } from "./project.js";
import { markers } from "./transforms.js";
import { sourceSQL, prepareSQL, summarySQL } from "./pipeline-sql.js";

const modes = [["single","One table"],["append","Append rows"],["left","Left join"],["inner","Inner join"]];
const comparisons = [["eq","Equals"],["neq","Does not equal"],["contains","Contains"],
  ["gt","Greater than"],["gte","Greater than or equal"],["lt","Less than"],["lte","Less than or equal"],
  ["blank","Is blank"],["present","Is not blank"]];
const conversions = [["keep","Original type"],["text","Text"],["trim","Trim spaces"],["number","Decimal"],
  ["integer","Whole number"],["date","Date"],["timestamp","Date and time"]];
const calculations = [["count","Count rows"],["sum","Sum"],["avg","Average"],["min","Minimum"],["max","Maximum"]];
const periods = [["none","Exact value"],["day","Day"],["month","Month"],["year","Year"]];
const option = value => [value,value];
const names = table => table.columns.map(([name])=>option(name));
const hint = text => node("p",text,"explain");

function choice(label,options,value,onChange) {
  const control = select(options,value);
  control.onchange = () => onChange(control.value);
  return field(label,control);
}
function check(label,checked,onChange) {
  const control = node("input");
  control.type = "checkbox";
  control.checked = checked;
  control.onchange = () => onChange(control.checked);
  const row = node("label",null,"check");
  row.append(control,label);
  return row;
}
function entry(label,value,onInput) {
  const input = textbox(value);
  input.maxLength = 1024;
  input.oninput = () => onInput(input.value);
  return field(label,input);
}

export function sourceStep(tables,selected,demo) {
  const first = tables.find(t=>keyOf(t)===selected) || tables[0];
  return {tables,first,mode:demo?"append":"single",others:new Set(demo?tables.filter(t=>t!==first):[]),
    right:tables.find(t=>t!==first),leftKey:"",rightKey:"",demo};
}

export function sourceInputs(s) {
  if (s.mode==="single") return [s.first];
  return [s.first,...(s.mode==="append"?[...s.others]:[s.right])];
}

function sources(box,s,change) {
  const options = s.tables.map(t=>option(keyOf(t)));
  const others = s.tables.filter(t=>t!==s.first);
  const find = key => s.tables.find(t=>keyOf(t)===key);
  box.append(choice("Source table",options,keyOf(s.first),key=>{
    s.first = find(key);
    s.others.delete(s.first);
    if (s.right===s.first) s.right = s.tables.find(t=>t!==s.first);
    s.leftKey = s.rightKey = s.rightSum = "";
    change(true);
  }));
  if (!others.length) {
    box.append(hint("Import another file to append rows or join tables."));
    return;
  }
  box.append(choice("Combine tables",modes,s.mode,value=>{
    s.mode=value;
    if (value==="single" || value==="append") s.rightSum="";
    change(true);
  }));
  if (s.mode==="append") {
    box.append(node("h3","Append from"));
    for (const t of others) box.append(check(keyOf(t),s.others.has(t),on=>{
      if (on) s.others.add(t);
      else s.others.delete(t);
      change();
    }));
    box.append(hint("Stack tables with matching column names and types. Keep the source for each row."));
  } else if (s.mode!=="single") {
    const pick = table => [["","Choose a column"],...names(table)];
    box.append(choice("Right table",others.map(t=>option(keyOf(t))),keyOf(s.right),key=>{
      s.right=find(key);s.rightKey=s.rightSum="";change(true);
    }), choice("Left column",pick(s.first),s.leftKey,v=>{s.leftKey=v;change();}),
    choice("Right column",pick(s.right),s.rightKey,v=>{
      s.rightKey=v;
      if (!v || s.rightSum===v) s.rightSum="";
      change(true);
    }));
    if (s.rightKey && s.right.columns.length>1) {
      box.append(choice("Sum before join",[["","Keep all matches"],...names(s.right).filter(([k])=>k!==s.rightKey)],
        s.rightSum || "",v=>{s.rightSum=v;change(true);}));
    }
    box.append(hint((s.mode==="left"?"Keep every left row. ":"Keep matching left rows. ")+
      (s.rightSum?"Sum "+s.rightSum+" per "+s.rightKey+". Missing or invalid amounts make the group total NULL.":
      "Multiple matches create extra rows. Different key types compare as text.")));
  }
}

export function prepareStep(source,data,demo) {
  const columns = data.allColumns.map(([name,originalType])=>({name,originalType,as:name,type:"keep",keep:true}));
  const provenance = source.mode==="append" && !source.custom;
  const originals = columns.map(c=>c.name).filter(n=>!provenance || n!=="dv_input");
  const key = originals.find(n=>/(^|_)id$/i.test(n)) || originals[0];
  const measure = originals.find(n=>n!==key && /^(miles|amount|value|distance|price|steps)$/i.test(n)) ||
    originals.find(n=>n!==key);
  return {sqlInput:data.canonicalSql,columns,provenance,originals,selected:0,filtering:false,
    filter:{name:columns[0].name,op:"eq",value:""},checking:demo && originals.length>=2,dedup:{key,measure},demo};
}

// One reusable column editor keeps the settings pane small even on wide files.
function projection(s,change) {
  const panel = node("details",null,"projection");
  panel.open = !!s.expanded;
  panel.ontoggle = () => s.expanded = panel.open;
  const title = node("summary","Columns & types");
  const count = node("span");
  const refresh = () => count.textContent = s.columns.filter(c=>c.keep).length+" of "+s.columns.length;
  refresh();
  title.append(count);
  const list = node("div",null,"columnList"), edit = node("div");
  function draw() {
    const current = s.columns[s.selected];
    edit.replaceChildren(entry("Output column",current.as,v=>{current.as=v;change();}),
      choice("Convert to",conversions,current.type,v=>{current.type=v;change();}));
    for (const b of list.querySelectorAll("button")) b.setAttribute("aria-pressed",String(b.textContent===current.name));
  }
  for (const [i,c] of s.columns.entries()) {
    const row = node("div");
    const box = check("",c.keep,on=>{c.keep=on;refresh();change();});
    box.firstChild.setAttribute("aria-label","Keep "+c.name);
    const b = button(c.name,()=>{
      s.selected=i;
      draw();
      edit.scrollIntoView({block:"nearest"});
    });
    b.title = c.name;
    row.append(box,b);
    list.append(row);
  }
  const bulk = on => {for (const c of s.columns) c.keep=on;change(true);};
  const toolbar = node("div",null,"columnTools");
  toolbar.append("Keep columns",button("All",()=>bulk(true)),button("None",()=>bulk(false)));
  draw();
  panel.append(title,toolbar,list,edit,hint("Select a name to edit it. Failed conversions become NULL. Decimals allow six fractional digits."));
  return panel;
}

function prepare(box,s,change) {
  box.append(projection(s,change));
  const filter = s.filter;
  box.append(check("Filter rows",s.filtering,on=>{s.filtering=on;change(true);}));
  if (s.filtering) {
    box.append(choice("Filter column",s.columns.map(c=>option(c.name)),filter.name,v=>{filter.name=v;change();}),
      choice("Comparison",comparisons,filter.op,v=>{filter.op=v;change(true);}));
    if (!["blank","present"].includes(filter.op))
      box.append(entry("Filter value",filter.value,v=>{filter.value=v;change();}));
    box.append(hint("Uses the original values before other changes. Text matches are case-sensitive."));
  }
  if (s.originals.length<2) {
    box.append(hint("Checking repeats needs a record ID and a numeric field."));
    return;
  }
  box.append(check("Check repeats",s.checking,on=>{s.checking=on;change(true);}));
  if (s.checking) {
    const opts = s.originals.map(option);
    box.append(choice("Record key",opts,s.dedup.key,v=>{s.dedup.key=v;change();}),
      choice("Numeric measure",opts,s.dedup.measure,v=>{s.dedup.measure=v;change();}),
      hint("Check the suggested fields. Identical rows count once. Different records with the same key are flagged as conflicts."),
      hint("Silver keeps flagged rows. Gold uses accepted rows only. Numbers need plain decimals with up to six fractional digits."));
  }
}

export function summaryStep(table,stats,checkedMeasure) {
  const checked = !!checkedMeasure;
  return {table,operation:checked?"sum":"count",measure:checked?"dv_value":table.columns[0][0],
    group:"",period:"none",stats,checked,checkedMeasure};
}

function summarize(box,s,change) {
  const opts = names(s.table);
  if (s.checkedMeasure) {
    const checked = opts.find(([key])=>key==="dv_value");
    checked[1] = s.checkedMeasure+" (checked)";
  }
  box.append(node("h3","Source"),node("div",keyOf(s.table),"sourceName"));
  if (!s.checkedMeasure && markers.every(m=>s.table.columns.some(([name])=>name===m))) {
    box.append(check("Only rows marked accepted",s.checked,on=>{s.checked=on;change(true);}),
      hint("Your fields include dv_status. Apply this rule only if it represents a repeat check."));
  }
  if (s.checked) {
    const accepted = s.stats.statuses?.accepted;
    const scope = accepted===undefined?"Accepted rows only":accepted.toLocaleString()+" of "+s.stats.total.toLocaleString()+" rows accepted";
    box.append(hint(scope+(s.checkedMeasure?" · dv_value comes from "+s.checkedMeasure:"")));
  }
  box.append(choice("Calculation",calculations,s.operation,v=>{s.operation=v;change(true);}));
  if (s.operation!=="count")
    box.append(choice("Measure",opts,s.measure,v=>{s.measure=v;change();}));
  box.append(choice("Group by",[["","All rows"],...opts],s.group,v=>{s.group=v;s.period="none";change(true);}));
  if (s.group) {
    box.append(choice("Group values by",periods,s.period,v=>{s.period=v;change(true);}));
    if (s.period!=="none") box.append(hint("Unreadable dates appear together under NULL."));
  }
  if (s.operation!=="count") box.append(hint("Invalid numbers are counted separately and excluded from the calculation."));
}

export function describeStep(index,s) {
  if (s.custom) return "Custom SQL";
  if (index===0) return s.mode==="single"?(s.tables.length>1?"1 of "+s.tables.length+" tables":keyOf(s.first)):
    s.mode==="append"?"Append · "+(1+s.others.size)+" of "+s.tables.length:modes.find(([k])=>k===s.mode)[1];
  if (index===1) {
    if (s.checking) return "Check "+s.dedup.key+" · "+s.dedup.measure;
    return (s.filtering?"Filtered · ":"")+s.columns.filter(c=>c.keep).length+" columns";
  }
  const what = s.checkedMeasure && s.measure==="dv_value"?s.checkedMeasure:s.measure;
  const group = s.period==="none"?s.group:s.period+" of "+s.group;
  return calculations.find(([k])=>k===s.operation)[1]+(s.operation==="count"?"":" "+what)+
    (group?" by "+group:"")+(s.checked?" · accepted only":group?"":" · all rows");
}

export function renderControls(index,s,change) {
  const box = $("settings");
  box.replaceChildren();
  [sources,prepare,summarize][index](box,s,change);
}

export function generate(index,s) {
  if (index===0) return sourceSQL(sourceInputs(s),s);
  if (index===1) {
    const columns=s.columns.map(c=>[c.name,c.originalType]);
    const controls={columns:s.columns,filter:s.filtering?s.filter:null,dedup:s.checking?s.dedup:null,provenance:s.provenance};
    const sql=prepareSQL(s.sqlInput,columns,controls);
    // Old generated steps must still bind to their exact saved Silver SQL.
    // Only reuse an earlier definition when these controls reproduce it.
    if (s.saved && sql!==s.saved.sql && (s.checking || ["blank","present"].includes(controls.filter?.op))) {
      const previous=prepareSQL(s.sqlInput,columns,{...controls,legacyBlank:true});
      if (previous===s.saved.sql) return previous;
    }
    return sql;
  }
  return summarySQL(s.table,{...s,measure:s.operation==="count"?"":s.measure});
}
