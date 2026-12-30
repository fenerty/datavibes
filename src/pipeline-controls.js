import {formulaControls} from "./pipeline-formula-controls.js";
import { $, button, field, node, select, textbox } from "./ui.js";
import { keyOf } from "./project.js";
import { markers, maxAggregates, maxAggregateAlias } from "./transforms.js";
import { sourceSQL, prepareSQL, summarySQL } from "./pipeline-sql.js";

const modes = [["single","One table"],["append","Append rows"],["left","Left join"],["inner","Inner join"]];
const comparisons = [["eq","Equals"],["neq","Does not equal"],["contains","Contains"],
  ["gt","Greater than"],["gte","Greater than or equal"],["lt","Less than"],["lte","Less than or equal"],
  ["blank","Is blank"],["present","Is not blank"]];
const conversions = [["keep","Original type"],["text","Text"],["trim","Trim spaces"],["number","Decimal"],
  ["integer","Whole number"],["date","Date"],["timestamp","Date and time"]];
const calculations = [["count","Count rows"],["sum","Sum"],["avg","Average"],["min","Minimum"],["max","Maximum"]];
const counts=[["values","Count values"],["distinct","Count distinct"]];
const functions=[...calculations,...counts];
const labels={count:"row_count",sum:"total",avg:"average",min:"minimum",max:"maximum",values:"value_count",distinct:"distinct_count"};
// Reopened names and user edits are explicit. Only suggest a new alias
// while the user is still choosing a function on a freshly added row.
const automaticNames=new WeakSet();
const periods = [["none","Exact value"],["day","Day"],["month","Month"],["year","Year"]];
const option = value => [value,value];
const names = table => table.columns.map(([name])=>option(name));
const hint = text => node("p",text,"explain");

function choice(label,options,value,onChange) {
  const control = select(options,value);
  // Paired keys can be wider than a compact selector.
  control.title=control.selectedOptions[0]?.text || "";
  control.onchange = () => {
    control.title=control.selectedOptions[0]?.text || "";
    onChange(control.value);
  };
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
  const options = s.tables.map(t=>s.layer?[keyOf(t),keyOf(t)+(t.kind==="view"?" · View":" · Table")]:option(keyOf(t)));
  const others = s.tables.filter(t=>t!==s.first);
  const find = key => s.tables.find(t=>keyOf(t)===key);
  const clearPair=()=>{delete s.leftKey2;delete s.rightKey2;};
  box.append(choice(s.layer?"Table or view":"Source table",options,keyOf(s.first),key=>{
    s.first = find(key);
    s.others.delete(s.first);
    if (s.right===s.first) s.right = s.tables.find(t=>t!==s.first);
    s.leftKey = s.rightKey = s.rightSum = "";
    clearPair();
    change(true);
  }));
  if (!others.length) {
    box.append(hint("Import another file to append rows or join tables."));
    return;
  }
  box.append(choice("Combine tables",modes,s.mode,value=>{
    s.mode=value;
    if (value==="single" || value==="append") {s.rightSum="";clearPair();}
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
    box.append(choice("Right table",others.map(t=>option(keyOf(t))),keyOf(s.right),key=>{
      s.right=find(key);
      s.rightKey=s.rightSum="";
      clearPair();
      change(true);
    }));
    const paired=s.leftKey2!==undefined;
    function keys(second) {
      const row=node("div",null,"joinPair");
      const pick=(table,omit)=>[["","Choose…"],...names(table).filter(([k])=>k!==omit)];
      const left=second?"leftKey2":"leftKey",right=second?"rightKey2":"rightKey";
      row.append(choice(second?"Left column 2":"Left column",pick(s.first,second?s.leftKey:s.leftKey2),s[left],v=>{
        s[left]=v;
        change(true);
      }),choice(second?"Right column 2":"Right column",pick(s.right,second?s.rightKey:s.rightKey2),s[right],v=>{
        s[right]=v;
        if (!v || s.rightSum===v) s.rightSum="";
        change(true);
      }));
      box.append(row);
    }
    keys(false);
    if (paired) {
      keys(true);
      box.append(button("Remove second key",()=>{clearPair();change(true);box.querySelector(".joinPair select")?.focus();},"stepLink"));
    } else if (s.leftKey && s.rightKey && s.first.columns.length>1 && s.right.columns.length>1)
      box.append(button("+ Add join key",()=>{s.leftKey2=s.rightKey2="";change(true);},"stepLink"));
    const amounts=names(s.right).filter(([k])=>k!==s.rightKey && k!==s.rightKey2);
    if (s.rightKey && (!paired || s.rightKey2) && amounts.length) {
      box.append(choice("Sum before join",[["","Keep all matches"],...amounts],
        s.rightSum || "",v=>{s.rightSum=v;change(true);}));
    }
    const per=paired?s.rightKey+" and "+s.rightKey2:s.rightKey;
    box.append(hint((s.mode==="left"?"Keep every left row. ":"Keep matching left rows. ")+
      (s.rightSum?"Sum "+s.rightSum+" per "+per+". Missing or invalid amounts make the group total NULL.":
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
  let refresh;
  box.append(projection(s,redraw=>{
    if(!redraw) refresh();
    change(redraw);
  }));
  refresh=formulaControls(box,s,change);
  box.append(check("Filter rows",s.filtering,on=>{s.filtering=on;change(true);}));
  if (s.filtering) {
    const fields=s.columns.map(c=>option(c.name));
    function condition(filter,second) {
      box.append(choice(second?"Filter column 2":"Filter column",fields,filter.name,v=>{filter.name=v;change();}),
        choice(second?"Comparison 2":"Comparison",comparisons,filter.op,v=>{filter.op=v;change(true);}));
      if (!["blank","present"].includes(filter.op))
        box.append(entry(second?"Filter value 2":"Filter value",filter.value,v=>{filter.value=v;change();}));
    }
    condition(s.filter,false);
    if (s.filter2) {
      box.append(choice("Match rows",[["and","All conditions (AND)"],["or","Any condition (OR)"]],
        s.logic,v=>{s.logic=v;change();}));
      condition(s.filter2,true);
      box.append(button("Remove second condition",()=>{
        delete s.filter2;
        delete s.logic;
        change(true);
        box.querySelector(".addCondition")?.focus();
      },"stepLink"));
    } else box.append(button("+ Add condition",()=>{
      s.filter2={name:s.filter.name,op:"eq",value:""};
      s.logic="and";
      change(true);
    },"stepLink addCondition"));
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
      hint(s.layer?"The detail view keeps flagged rows. A summary uses accepted rows only.":"Silver keeps flagged rows. Gold uses accepted rows only. Numbers need plain decimals with up to six fractional digits."));
  }
}

export function summaryStep(table,stats,checkedMeasure,formulas) {
  const checked = !!checkedMeasure;
  const formulaFields=formulas?.map(f=>f.as.trim());
  const initial=formulaFields?.length===1?formulaFields[0]:table.columns[0][0];
  return {table,formulaFields,operation:checked?"sum":"count",measure:checked?"dv_value":initial,
    group:"",period:"none",stats,checked,checkedMeasure};
}

// A single legacy calculation keeps its original SQL and project format
// until the user adds another calculation or chooses a field count.
function aggregateControls(box,s,opts,change) {
  const fallback=s.checkedMeasure?"dv_value":opts[0][0];
  function focus(i) {
    change(true);
    box.querySelectorAll(".aggregateRow")[i]?.querySelector("select").focus();
  }
  function fresh(operation,measure,others=[]) {
    const used=new Set([s.group,s.group2,...others.map(a=>a.as)].filter(Boolean).map(a=>a.trim().toLowerCase()));
    const base=labels[operation];
    let as=base;
    for (let i=2;used.has(as);i++) as=base+"_"+i;
    const item={operation,measure:operation==="count"?"":measure,as};
    automaticNames.add(item);
    return item;
  }
  function convert(operation) {
    s.aggregates=[fresh(operation,s.measure || fallback)];
    delete s.measure;
    delete s.operation;
  }
  if (!s.aggregates) {
    box.append(choice("Calculation",functions,s.operation,v=>{
      if (v==="distinct" || v==="values") {
        convert(v);
        focus(0);
      } else {s.operation=v;change(true);}
    }));
    if (s.operation!=="count")
      box.append(choice("Measure",opts,s.measure,v=>{s.measure=v;change();}));
  } else {
    const list=s.aggregates;
    for (const [i,a] of list.entries()) {
      const row=node("fieldset",null,"aggregateRow");
      const legend=node("legend","Aggregation "+(i+1));
      const pair=node("div",null,"joinPair");
      const fn=choice("Function",functions,a.operation,v=>{
        if (automaticNames.has(a)) a.as=fresh(v,a.measure,list.filter(x=>x!==a)).as;
        a.operation=v;
        a.measure=v==="count"?"":a.measure || fallback;
        focus(i);
      });
      pair.append(fn);
      if (a.operation!=="count") pair.append(choice("Column",opts,a.measure,v=>{a.measure=v;change();}));
      const alias=textbox(a.as);
      alias.maxLength=maxAggregateAlias;
      alias.oninput=()=>{
        automaticNames.delete(a);
        // Spreadsheet headers can include pasted tabs. Keep a single-line name.
        if (/[\x00-\x1f\x7f]/.test(alias.value)) alias.value=alias.value.replace(/[\x00-\x1f\x7f]/g," ");
        a.as=alias.value;
        change();
        if (alias.matches(":focus[aria-invalid=true]"))
          row.scrollIntoView({block:"nearest",inline:"nearest"});
      };
      row.append(legend,pair,field("Output name",alias));
      if (list.length>1) {
        const remove=button("Remove aggregation",()=>{
          list.splice(i,1);
          focus(Math.min(i,list.length-1));
        },"removeAggregate");
        remove.title="Remove aggregation "+(i+1);
        row.append(remove);
      }
      box.append(row);
    }
  }
  if (s.aggregates?.length===maxAggregates) box.append(hint("Limit of "+maxAggregates+" aggregations per summary."));
  else box.append(button("+ Add aggregation",()=>{
    if (!s.aggregates) convert(s.operation);
    s.aggregates.push(fresh("count","",s.aggregates));
    focus(s.aggregates.length-1);
  },"stepLink addAggregate"));
  if (s.aggregates?.some(a=>a.operation==="distinct" || a.operation==="values"))
    box.append(hint("Count values skips NULL. Count distinct also skips duplicates."));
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
  aggregateControls(box,s,opts,change);
  box.append(choice("Group by",[["","All rows"],...opts],s.group,v=>{
    s.group=v;
    s.period="none";
    if (!v || v===s.group2) delete s.group2;
    change(true);
  }));
  if (s.group) {
    box.append(choice("Group values by",periods,s.period,v=>{s.period=v;change(true);}));
    if (s.period!=="none") box.append(hint("Use a calendar date. Missing or unreadable dates appear together under NULL."));
    if (opts.length>1) box.append(choice("Then by",[["","None"],...opts.filter(([name])=>name!==s.group)],
      s.group2 || "",v=>{if(v) s.group2=v;else delete s.group2;change();}));
  }
  if ((s.aggregates || [s]).some(a=>["sum","avg","min","max"].includes(a.operation)))
    box.append(hint("Numbers that are missing or invalid count toward the invalid total and are skipped in calculations."));
}

export function describeStep(index,s) {
  if (s.custom) return "Custom SQL";
  if (index===0) return s.mode==="single"?(s.tables.length>1?"1 of "+s.tables.length+(s.layer?" inputs":" tables"):keyOf(s.first)):
    s.mode==="append"?"Append · "+(1+s.others.size)+" of "+s.tables.length:
    modes.find(([k])=>k===s.mode)[1]+(s.leftKey2?" · 2 keys":"");
  if (index===1) {
    if (s.checking) return "Check "+s.dedup.key+" · "+s.dedup.measure;
    return (s.filtering?(s.filter2?"2 conditions · ":"Filtered · "):"")+(s.columns.filter(c=>c.keep).length+(s.formulas?.length || 0))+" columns";
  }
  if (s.aggregates) {
    const n=s.aggregates.length;
    return n+(n===1?" measure":" measures")+" · "+(s.group2?"2 groups":s.group?"1 group":"All rows");
  }
  const what = s.checkedMeasure && s.measure==="dv_value"?s.checkedMeasure:s.measure;
  const group = s.period==="none"?s.group:s.period+" of "+s.group;
  return calculations.find(([k])=>k===s.operation)[1]+(s.operation==="count"?"":" "+what)+
    (group?" by "+group:"")+(s.group2?" and "+s.group2:"")+(s.checked?" · accepted only":group?"":" · all rows");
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
    const controls={columns:s.columns,formulas:s.formulas,filter:s.filtering?s.filter:null,dedup:s.checking?s.dedup:null,provenance:s.provenance};
    if (s.filtering && s.filter2) Object.assign(controls,{filter2:s.filter2,logic:s.logic});
    const sql=prepareSQL(s.sqlInput,columns,controls);
    // Old generated steps must still bind to their exact saved Silver SQL.
    // Only reuse an earlier definition when these controls reproduce it.
    if (s.saved && sql!==s.saved.sql && (s.checking || ["blank","present"].includes(controls.filter?.op))) {
      const previous=prepareSQL(s.sqlInput,columns,{...controls,legacyBlank:true});
      if (previous===s.saved.sql) return previous;
    }
    return sql;
  }
  if (s.aggregates) return summarySQL(s.table,s);
  return summarySQL(s.table,{...s,measure:s.operation==="count"?"":s.measure});
}
