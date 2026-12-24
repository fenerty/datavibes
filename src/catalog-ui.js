import { $, action, button, dismiss, field, modal, node, problem, select, textbox } from "./ui.js";
import { keyOf } from "./project.js";
import { numeric } from "./dashboard-sql.js";
import { compatibleAmount, lineageFor, qualitySQL } from "./catalog-model.js";

const panels = [["columns","Overview"],["sample","Sample data"],["quality","Quality"],["lineage","Lineage"]];
const rules = {
  nonempty:["Has rows", "The table must contain at least one row."],
  not_null:["Not null", "Every row must have a value. Empty text is allowed."],
  not_blank:["Not blank", "Nulls, empty text, and whitespace fail this check."],
  unique:["Unique", "Every occurrence of a repeated value fails. Nulls are ignored."],
  range:["In range", "Include at least one bound. Both ends are inclusive. Nulls are ignored."],
  accepted_values:["Accepted values", "Enter one value per line. Case and spaces must match exactly. Nulls are ignored."],
  relationship:["Relationship", "Each non-null value must appear in the reference column. Only matching data types are shown."],
  balance:["Balance", "Check that each value equals the total minus the selected amount. Nulls fail."],
  reconcile:["Reconcile by key", "Compare each value to the sum of matching details. No matches count as zero. A missing key here or a missing amount in a match fails."]
};

function icon(path) {
  const create = tag => document.createElementNS("http://www.w3.org/2000/svg",tag);
  const svg = create("svg"), line = create("path");
  svg.setAttribute("viewBox","0 0 20 20");
  svg.setAttribute("aria-hidden","true");
  line.setAttribute("d",path);
  svg.append(line);
  return svg;
}

function editButton(title, callback) {
  const edit = button(null,callback,"catalogEdit");
  edit.append(icon("M3 13 14 2l4 4L7 17l-5 1zM11 5l4 4"));
  edit.setAttribute("aria-label",title);
  edit.title = title;
  return edit;
}

function tags(values, remove) {
  const list = node("div",null,"catalogTags");
  for (const tag of values) {
    const chip = node("span",tag);
    if (remove) {
      const clear = button("×",()=>remove(tag));
      clear.setAttribute("aria-label","Remove tag " + tag);
      chip.append(clear);
    }
    list.append(chip);
  }
  return list;
}

function editDetails(entry, commit) {
  const form = node("div",null,"catalogForm");
  const description = node("textarea"), tag = textbox("");
  description.rows = 4;
  description.maxLength = 2000;
  description.value = entry.description || "";
  description.placeholder = entry.column === undefined ? "What does one row represent?" : "What does this value mean?";
  tag.maxLength = 60;
  tag.placeholder = "Add a tag";
  const list = node("div"), values = new Set(entry.tags);
  function draw() {
    list.replaceChildren(tags(values, value => {
      values.delete(value);
      draw();
      tag.focus();
    }));
  }
  function add() {
    const value = tag.value.trim();
    if (!value) return;
    if (values.size >= 12 && !values.has(value)) throw Error("Use up to 12 tags.");
    values.add(value);
    tag.value = "";
    draw();
  }
  const addTag = button("Add",()=>{
    $("error").hidden = true;
    try { add(); } catch (error) { problem(error); }
    tag.focus();
  });
  tag.onkeydown = e => {
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); addTag.click(); }
  };
  const input = node("div",null,"catalogTagInput");
  input.append(field("Tag",tag), addTag);
  form.append(node("code",entry.table + (entry.column === undefined ? "" : " · " + entry.column)),
    field("Description",description),input,list,node("p","Tags help you find data. They do not control access.","catalogHint"));
  draw();
  modal(entry.column === undefined ? "Edit table details" : "Edit column details",form);
  action("Cancel",dismiss);
  action("Save changes",()=>{
    add();
    const updated = {...entry, description:description.value.trim(), tags:[...values]};
    if (!updated.description) delete updated.description;
    if (!values.size) delete updated.tags;
    commit(updated);
  },"accent");
  description.focus();
}

function ruleText(rule) {
  if (rule.type === "accepted_values") {
    const values = rule.values.slice(0,3).map(v=>"“" + v + "”").join(", ");
    return "One of " + values + (rule.values.length>3 ? " and " + (rule.values.length-3) + " more" : "");
  }
  if (rule.type === "relationship") return "Exists in " + rule.source + "." + rule.sourceColumn;
  if (rule.type === "balance") return "Equals " + rule.totalColumn + " − " + rule.subtract;
  if (rule.type === "reconcile") return "Sum of " + rule.source + "." + rule.measure +
    " by " + (rule.key===rule.sourceKey ? rule.key : rule.key + " → " + rule.sourceKey);
  if (rule.type !== "range") return rules[rule.type][0];
  if (rule.min === undefined) return "At most " + rule.max;
  if (rule.max === undefined) return "At least " + rule.min;
  return rule.min + " to " + rule.max + " inclusive";
}

function pair(first, second) {
  const line = node("div",null,"catalogPair");
  line.append(first,second);
  return line;
}

function picker(label, input) {
  input.setAttribute("aria-label",label);
  return field(label,input);
}

// Restrict joins to equally typed columns. A same-name match can be suggested
// after a table is chosen, but never silently join unrelated first columns.
function referenceFields(root, {t,state}, column, rule) {
  const sum = rule.type === "reconcile";
  const targetType = t.columns.find(([name])=>name===column)[1];
  const numbers = table=>table.columns.filter(([,type])=>compatibleAmount(targetType,type));
  const local = sum ? t.columns : t.columns.filter(([name])=>name===column);
  const types = new Set(local.map(([,type])=>type));
  const tables = state.catalog.filter(table=>
    table.columns.some(([,type])=>types.has(type)) && (!sum || numbers(table).length));
  const source = select([["","Choose a table"],...tables.map(s=>[keyOf(s),keyOf(s)])],rule.source);
  const key = node("select"), other = node("select"), measure = node("select");
  const fields = node("div");
  if (sum) fields.append(picker("Column to sum",measure),
    pair(picker("Key in this table",key),picker("Key in detail table",other)));
  else fields.append(picker("Reference column",other));
  root.append(picker(sum ? "Detail table" : "Reference table",source),fields);
  function fill(input, columns, preferred) {
    input.replaceChildren(new Option("Choose a column",""),
      ...columns.map(([name])=>new Option(name,name)));
    if (columns.some(([name])=>name===preferred)) input.value = preferred;
  }
  function chooseTable() {
    const table = tables.find(s=>keyOf(s)===source.value);
    fields.hidden = !table;
    if (!table) return;
    const saved = rule.source===source.value;
    if (!sum) {
      fill(other,table.columns.filter(([,type])=>types.has(type)),
        saved ? rule.sourceColumn : table!==t ? column : "");
      return;
    }
    const available = new Set(table.columns.map(([,type])=>type));
    fill(measure,numbers(table),saved ? rule.measure : column);
    fill(key,local.filter(([,type])=>available.has(type)),saved ? rule.key : key.value);
    key.onchange = () => {
      const fieldType = local.find(([name])=>name===key.value)?.[1];
      other.disabled = !fieldType;
      fill(other,table.columns.filter(([,type])=>type===fieldType),
        saved && key.value===rule.key ? rule.sourceKey : key.value);
    };
    key.onchange();
  }
  source.onchange = chooseTable;
  chooseTable();
  return ()=> {
    if (!source.value || !other.value || (sum && (!key.value || !measure.value)))
      throw Error("Choose a table and each matching column.");
    return sum ? {source:source.value,measure:measure.value,key:key.value,sourceKey:other.value} :
      {source:source.value,sourceColumn:other.value};
  };
}

function ruleFields(root, ctx, column, rule) {
  root.replaceChildren();
  if (rule.type === "relationship" || rule.type === "reconcile")
    return referenceFields(root,ctx,column,rule);
  if (rule.type === "accepted_values") {
    const list = node("textarea");
    list.spellcheck = false;
    list.rows = 4;
    list.value = rule.values?.join("\n") || "";
    list.placeholder = "One value per line";
    root.append(field("Accepted values",list));
    return ()=>({values:list.value.replace(/\n$/,"").split("\n")});
  }
  if (rule.type === "balance") {
    const targetType = ctx.t.columns.find(([name])=>name===column)[1];
    const numbers = ctx.t.columns.filter(([,type])=>compatibleAmount(targetType,type)).map(([name])=>[name,name]);
    const options = [["","Choose a column"],...numbers];
    const total = select(options,rule.totalColumn), subtract = select(options,rule.subtract);
    root.append(pair(picker("Total column",total),picker("Subtract column",subtract)));
    return ()=> {
      if (!total.value || !subtract.value) throw Error("Choose the total and the column to subtract.");
      return {totalColumn:total.value,subtract:subtract.value};
    };
  }
  if (rule.type === "range") {
    const min = textbox(rule.min ?? ""), max = textbox(rule.max ?? "");
    for (const input of [min,max]) {
      input.inputMode = "decimal";
      input.placeholder = "No bound";
    }
    root.append(pair(field("Minimum",min),field("Maximum",max)));
    return ()=> {
      const bounds = {};
      if (min.value.trim()) bounds.min = min.value.trim();
      if (max.value.trim()) bounds.max = max.value.trim();
      return bounds;
    };
  }
  return ()=>({});
}

function editRule(ctx, lookup, commit, column, rule) {
  const {t} = ctx;
  const form = node("div",null,"catalogForm");
  const target = select([["","Entire table"],...t.columns.map(([key])=>[key,key])],column || "");
  target.disabled = !!rule;
  const type = node("select"), hint = node("p",null,"catalogHint");
  const params = node("div");
  hint.id = "ruleHint";
  type.setAttribute("aria-describedby",hint.id);
  let read;
  function help() {
    hint.textContent = rules[type.value][1];
    read = ruleFields(params,ctx,target.value,rule?.type===type.value ? rule : {type:type.value});
  }
  function options() {
    const selected = t.columns.find(([key])=>key===target.value);
    const choices = selected ? ["not_null","not_blank","unique","accepted_values","relationship"] : ["nonempty"];
    if (selected && numeric(selected[1])) choices.push("range","balance","reconcile");
    const used = lookup(target.value || undefined).expectations || [];
    type.replaceChildren();
    for (const key of choices) {
      const option = new Option(rules[key][0],key);
      option.disabled = used.some(r=>r.type===key && r!==rule);
      type.add(option);
    }
    type.value = rule?.type || Array.from(type.options).find(o=>!o.disabled)?.value || choices[0];
    help();
    if (type.selectedOptions[0]?.disabled) hint.textContent = "Every available expectation has been added. Choose another column.";
  }
  target.onchange = options;
  type.onchange = help;
  options();
  form.oninput = () => { $("error").hidden = true; };
  form.append(node("code",keyOf(t)),pair(picker("Column",target),picker("Expectation",type)),hint,params);
  modal(rule ? "Edit expectation" : "Add expectation",form);
  action("Cancel",dismiss);
  action(rule ? "Save changes" : "Add expectation",()=>{
    try {
      if (type.selectedOptions[0]?.disabled) throw Error("Choose a column with an available expectation.");
      const entry = lookup(target.value || undefined);
      const replacement = {type:type.value,...read()};
      const expectations = rule ? entry.expectations.map(r=>r===rule ? replacement : r) :
        [...(entry.expectations || []), replacement];
      commit({...entry,expectations});
    } catch (error) {
      problem(error);
      $("error").scrollIntoView({block:"nearest"});
    }
  },"accent");
  (rule ? type : target).focus();
}

function rowsGrid(fields,label) {
  const wrap = node("div",null,"grid catalogGrid");
  wrap.setAttribute("role","region");
  wrap.setAttribute("aria-label",label);
  wrap.tabIndex = 0;
  const table = node("table"), head = table.createTHead().insertRow();
  for (const title of fields) {
    const cell = node("th",title);
    cell.scope = "col";
    head.append(cell);
  }
  wrap.append(table);
  return {wrap, body:table.createTBody()};
}

function overview(ctx, lookup, commit) {
  const {inspect, t, showPanel} = ctx;
  const details = lookup();
  const header = node("div",null,"catalogRow");
  const edit = button("Edit details",()=>editDetails(details,commit),"catalogText");
  edit.prepend(icon("M3 13 14 2l4 4L7 17l-5 1zM11 5l4 4"));
  header.append(node("h3","Description"),edit);
  inspect.append(header,node("p",details.description || "Add a description to explain what one row represents.",
    "catalogDescription" + (details.description ? "" : " catalogHint")));
  if (details.tags?.length) inspect.append(tags(details.tags));
  const toolbar = node("div",null,"catalogRow");
  const filter = node("input");
  filter.type = "search";
  filter.placeholder = "Filter columns";
  filter.setAttribute("aria-label","Filter columns");
  const title = node("h3","Columns");
  title.append(node("span",t.columns.length,"catalogCount"));
  toolbar.append(title,filter);
  const {wrap,body} = rowsGrid(["Name","Type","Description","Tags",""],"Columns");
  wrap.classList.add("catalogColumns");
  const empty = node("p","No matching columns.","catalogHint");
  empty.hidden = true;
  const matches = t.columns.map(([key,type])=>{
    const row = body.insertRow();
    const entry = lookup(key);
    const name = button(key,()=>showPanel("lineage",key),"catalogField");
    name.title = "Trace " + key;
    row.insertCell().append(name);
    row.insertCell().textContent = type;
    if (!entry.description) row.insertCell().className = "catalogMissing";
    else row.insertCell().textContent = entry.description;
    const cell = row.insertCell();
    if (entry.tags?.length) cell.append(tags(entry.tags));
    else cell.className = "catalogMissing";
    row.insertCell().append(editButton("Edit " + key,()=>editDetails(entry,updated=>commit(updated,key))));
    return {row,text:[key,type,entry.description,...(entry.tags || [])].join(" ").toLowerCase()};
  });
  filter.oninput = () => {
    const find = filter.value.trim().toLowerCase();
    for (const {row,text} of matches) row.hidden = !text.includes(find);
    empty.hidden = matches.some(({row})=>!row.hidden);
  };
  inspect.append(toolbar,wrap,empty);
}

function quality(ctx, entries, lookup, commit) {
  const {inspect,state,t,openQuery,check,stop,showPanel} = ctx;
  const toolbar = node("div",null,"catalogRow");
  const title = node("h3","Expectations");
  const controls = node("div",null,"catalogControls");
  const checks = entries.flatMap(entry=>(entry.expectations || []).map(rule=>({entry,rule})));
  const add = button("Add expectation",()=>editRule(ctx,lookup,commit));
  const message = node("p",null,"catalogHint");
  message.setAttribute("role","status");
  async function run() {
    try {
      const pending = check();
      message.textContent = "Checking all rows…";
      wrap.hidden = true;
      runButton.hidden = true;
      const halt = button("Stop",stop,"stop");
      halt.dataset.stop = "";
      controls.append(halt);
      await pending;
      showPanel("quality");
      $("runExpectations")?.focus();
    } catch (error) {
      showPanel("quality");
      problem(error);
    }
  }
  const runButton = button("Run checks",run,"primary");
  runButton.setAttribute("aria-label","Run checks");
  runButton.id = "runExpectations";
  controls.append(add);
  if (checks.length) controls.append(runButton);
  else add.className = "primary catalogAdd";
  toolbar.append(title,controls);
  inspect.append(toolbar,message);
  if (!checks.length) {
    message.textContent = "Check values, verify relationships, or reconcile totals against another table.";
    return;
  }
  const {wrap,body} = rowsGrid(["Column","Expectation","Failed rows","Result","Actions"],"Quality checks");
  wrap.classList.add("catalogQuality");
  let total;
  for (const {entry,rule} of checks) {
    const row = body.insertRow();
    const result = state.quality?.find(r=>r.table===entry.table && r.column===entry.column && r.type===rule.type);
    const label = ruleText(rule), subject = entry.column ?? "Entire table";
    row.insertCell().textContent = subject;
    row.insertCell().textContent = label;
    if (result) total = result.total;
    row.insertCell().textContent = result && rule.type!=="nonempty" ? result.failed.toLocaleString() : "—";
    row.insertCell().append(node("span",result ? result.passed ? "Passed" : "Failed" : "Not run",
      "catalogStatus " + (result ? result.passed ? "pass" : "fail" : "")));
    const actions = node("div",null,"catalogControls");
    const inspectQuery = (failed) => {
      try {
        const sql = qualitySQL(entry,rule,t,failed);
        openQuery({title:"Check "+keyOf(t),target:keyOf(t),sql},failed);
      } catch (error) { problem(error); }
    };
    actions.append(button("View SQL",()=>inspectQuery(false),"catalogText"));
    if (result?.failed && rule.type !== "nonempty")
      actions.append(button("View failed rows",()=>inspectQuery(true),"catalogText"));
    const desc = label + " on " + subject;
    actions.append(editButton("Edit " + desc,()=>editRule(ctx,lookup,commit,entry.column,rule)));
    const remove = button(null,()=>{
      modal("Remove expectation?",node("p",desc),node("p","The table and its rows will stay in the workspace."));
      action("Cancel",dismiss);
      action("Remove",()=>{
        const updated = {...entry,expectations:entry.expectations.filter(r=>r!==rule)};
        if (!updated.expectations.length) delete updated.expectations;
        commit(updated);
      },"accent");
    },"catalogEdit");
    remove.append(icon("M3 5h14M7 5V2h6v3M5 5l1 13h8l1-13M8 8v7M12 8v7"));
    remove.title = "Remove " + desc;
    remove.setAttribute("aria-label",remove.title);
    actions.append(remove);
    row.insertCell().append(actions);
  }
  message.textContent = total === undefined ?
    "Run checks against all rows. Expectations report issues without changing the table." :
    total.toLocaleString() + (total===1 ? " row" : " rows") + " checked. A row can fail more than one expectation.";
  inspect.append(wrap);
}

function lineage({inspect, t, state, choose, showPanel, column}) {
  const toolbar = node("div",null,"catalogRow");
  const selected = t.columns.some(([key])=>key===column) ? column : "";
  const picker = select([["","All columns"],...t.columns.map(([key])=>[key,key])],selected);
  picker.onchange = () => {
    showPanel("lineage",picker.value || undefined);
    $("catalogTrace").focus();
  };
  picker.id = "catalogTrace";
  toolbar.append(node("h3",selected ? "Column lineage" : "Table lineage"),field("Trace column",picker));
  const graph = node("div",null,"flow catalogFlow");
  const key = keyOf(t);
  const trace = selected && lineageFor(state.catalog,key,selected);
  const inputs = trace ? trace.upstream : t.depends.map(table=>({table,depth:1}));
  const outputs = trace ? trace.downstream : state.catalog.filter(item=>item.depends.includes(key))
    .map(item=>({table:keyOf(item),depth:1}));

  function link({table,column,complete}, current) {
    const card = current ? node("div",null,"node catalogTarget") :
      button(null,()=>choose(table,column),"node");
    card.classList.add(table.split(".")[0]);
    card.append(node("span",table));
    if (column !== undefined) card.append(node("strong",column));
    if (complete === false) card.append(node("small","Partial trace"));
    return card;
  }

  function branch(title, entries, none) {
    const box = node("div");
    box.append(node("h3",title));
    if (!entries.length) box.append(node("p",none,"catalogHint"));
    const direct = node("div",null,"catalogBranch");
    const more = node("details",null,"projectReview");
    const distant = entries.filter(e=>e.depth>1);
    if (distant.length) more.append(node("summary",distant.length + " indirect"));
    for (const item of entries) (item.depth>1 ? more : direct).append(link(item));
    if (distant.length) direct.append(more);
    box.append(direct);
    graph.append(box);
  }
  const center = node("div");
  center.append(node("h3",selected ? "This column" : "This table"),
    link({table:key,column:selected || undefined},true));
  branch(selected ? "Source columns" : "Inputs",inputs,
    t.layer==="bronze" ? "Original data" : trace?.complete===false ? "Unresolved" : "No column inputs");
  graph.append(center);
  branch(selected ? "Downstream columns" : "Downstream views",outputs,selected ? "No known outputs" : "None");
  inspect.append(toolbar,graph);
  if (trace && !trace.complete) inspect.append(node("p",
    "Partial lineage. Some expressions could not be resolved. Check the SQL for other inputs.","catalogCaution"));
  inspect.append(node("p",selected ?
    "Traces values in saved views. Filters and join conditions can change which rows contribute." :
    "Select a table to follow its inputs, or trace a column to see where its values come from.","catalogHint"));
}

function header({state, t, inspect, view, source, createDashboard, openQuery}) {
  const row = node("div",null,"catalogRow catalogHeading");
  const info = node("div");
  const title = node("h2",keyOf(t));
  title.prepend(icon("M2.5 3.5h15v13h-15zM2.5 8h15M7.5 8v8.5"));
  info.append(title);
  const fields = t.columns.length + (t.columns.length===1 ? " column" : " columns");
  const detail = source?.pattern ? source.pattern + " · " + source.files.length +
      (source.files.length===1 ? " file" : " files") + " · " + source.stats.kept.toLocaleString() + " rows · Read only" :
    source ? source.file.name + " · " + source.file.size.toLocaleString() + " bytes · Read only" :
    "Saved view · Recomputed from its inputs";
  info.append(node("p",fields + " · " + detail,"catalogHint"));
  row.append(info);
  if (view) {
    const controls = node("div",null,"catalogControls");
    if (view.layer === "gold") controls.append(button("Create dashboard",createDashboard));
    controls.append(button("Edit definition",()=>openQuery({...view,title:"Edit "+state.selected,target:state.selected})));
    row.append(controls);
  }
  inspect.append(row);
  if (source?.pattern) {
    const details = node("details",null,"projectReview");
    details.append(node("summary","Folder inputs · "+(source.recordKey?"Unique ID "+source.recordKey:"Match all columns")),
      node("pre",source.manifest.map(f=>f.name+(f.duplicateOf?" · copy skipped":"")).join("\n"),"readout"));
    inspect.append(details);
  }
}

function tabs({inspect, panel, showPanel}, count) {
  const strip = node("div",null,"catalogTabs");
  strip.setAttribute("role","tablist");
  strip.setAttribute("aria-label","Table details");
  for (const [id,label] of panels) {
    const tab = button(label,()=>{
      showPanel(id);
      $("catalogTab-" + id)?.focus();
    });
    tab.id = "catalogTab-" + id;
    tab.setAttribute("role","tab");
    tab.setAttribute("aria-selected",String(panel===id));
    tab.setAttribute("aria-controls","catalogContent");
    tab.tabIndex = id===panel ? 0 : -1;
    if (id==="quality" && count) {
      const total = node("span",count,"catalogCount");
      total.setAttribute("aria-hidden","true");
      tab.append(total);
    }
    strip.append(tab);
  }
  strip.onkeydown = event => {
    const start = panels.findIndex(([id])=>panel===id);
    const n = panels.length;
    const target = {Home:0, End:n-1, ArrowRight:(start+1)%n, ArrowLeft:(start+n-1)%n}[event.key];
    if (typeof target === "number") {
      event.preventDefault();
      strip.children[target].click();
    }
  };
  inspect.append(strip);
}

export function renderCatalog(ctx) {
  const {state, t, inspect, panel, showPanel, save, source, view, remove, sample} = ctx;
  const table = keyOf(t);
  const entries = (state.project.annotations ?? []).filter(a=>a.table===table);
  const notes = new Map(entries.map(item=>[item.column,item]));
  const lookup = column => notes.get(column) ?? (column === undefined ? {table} : {table,column});
  function commit(next, key) {
    save(next);
    dismiss();
    showPanel(panel);
    if (key !== undefined)
      Array.from($("catalogContent").querySelectorAll(".catalogEdit"))
        .find(b=>b.getAttribute("aria-label")==="Edit " + key)?.focus();
    else $("catalogTab-"+panel)?.focus();
  }
  header(ctx);
  tabs(ctx,entries.reduce((count,item)=>count+(item.expectations?.length ?? 0),0));
  const body = node("div");
  body.id = "catalogContent";
  body.setAttribute("role","tabpanel");
  body.setAttribute("aria-labelledby","catalogTab-"+panel);
  inspect.append(body);
  const content = {...ctx, inspect:body};
  if (panel==="columns") overview(content,lookup,commit);
  else if (panel==="quality") quality(content,entries,lookup,commit);
  else if (panel==="lineage") lineage(content);
  else if (panel==="sample") {
    const target = node("div","Reading sample…");
    target.id = "sample";
    body.append(node("p","First five records"+(t.columns.length>150?" · First ten columns":"")),target);
  }
  if (view && (panel==="lineage" || panel==="columns"))
    body.append(node("h3","View definition"),node("pre",view.sql,"readout"));
  inspect.append(button(source?.pattern ? "Remove table" : source ? "Remove file" : "Remove view",remove,"remove"));
  if (panel==="sample") sample();
}
