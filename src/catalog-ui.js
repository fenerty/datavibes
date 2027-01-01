import {rowLabel} from "./folder-rows.js";
import { $, action, button, dismiss, field, modal, node, problem, select, textbox } from "./ui.js";
import { keyOf, quoted } from "./project.js";
import { relationKind, schemaSQL } from "./schemas.js";
import { numeric } from "./dashboard-sql.js";
import {keyMarkers,relationships} from "./catalog-relationships.js";
import {lineage} from "./catalog-lineage.js";
import {renderProfile} from "./catalog-profile.js";
import { compatibleAmount, qualitySQL } from "./catalog-model.js";

const panels = [["columns","Overview"],["sample","Sample data"],["profile","Profile"],["quality","Quality"],["lineage","Lineage"]];
const rules = {
  nonempty:["Has rows", "At least one row is required."],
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

export function relationIcon(t) {
  return icon(relationKind(t)==="view"
    ? "M2 13V2h12M6 6h12v12H6zM6 10h12M11 10v8"
    : "M2.5 3.5h15v13h-15zM2.5 8h15M7.5 8v8.5");
}

function editButton(title, callback) {
  const edit = button(null,callback,"catalogEdit");
  edit.append(icon("M3 13 14 2l4 4L7 17l-5 1zM11 5l4 4"));
  edit.setAttribute("aria-label",title);
  edit.title = title;
  return edit;
}

function tags(values, {remove,search}) {
  const list = node("div",null,"catalogTags");
  for (const tag of values) {
    if (search) {
      const find=button(tag,()=>search(tag),"catalogTag");
      find.title="Search for this tag";
      find.setAttribute("aria-label","Search for tag "+tag);
      list.append(find);
      continue;
    }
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

function editDetails(entry, commit, kind="column") {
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
    list.replaceChildren(tags(values, {remove:value=>{
      values.delete(value);
      draw();
      tag.focus();
    }}));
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
  modal("Edit "+kind+" details",form);
  action("Cancel",dismiss);
  action("Save changes",()=>{
    add();
    const updated = {...entry, description:description.value.trim(), tags:[...values]};
    if (!updated.description) delete updated.description;
    if (!values.size) delete updated.tags;
    return commit(updated);
  },"accent");
  description.focus();
}

export function ruleText(rule) {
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
  const target = select([["","Entire "+relationKind(t)],...t.columns.map(([key])=>[key,key])],column || "");
  target.disabled = !!rule;
  const type = node("select"), hint = node("p",null,"catalogHint");
  const params = node("div");
  const block = node("input"), policy = node("label",null,"check");
  const note = node("div","Only allow exports that use this data after the check passes.","catalogHint");
  note.id = "blockExportHint";
  block.type = "checkbox";
  block.checked = rule?.blockExport === true;
  block.setAttribute("aria-describedby",note.id);
  policy.append(block,"Block dashboard export");
  const refresh=node("input"), onFailure=node("label",null,"check");
  refresh.type="checkbox";
  refresh.checked=rule?.blockRefresh===true;
  const keep=node("div","Keep the current tables and reports if this check fails. Holds up to 256 MiB of individual files in this tab.","catalogHint");
  keep.id="blockRefreshHint";
  refresh.setAttribute("aria-describedby",keep.id);
  onFailure.append(refresh,"Block data refresh");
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
  form.append(node("code",keyOf(t)),pair(picker("Column",target),picker("Expectation",type)),hint,params,onFailure,keep,policy,note);
  modal(rule ? "Edit expectation" : "Add expectation",form);
  action("Cancel",dismiss);
  action(rule ? "Save changes" : "Add expectation",async()=>{
    try {
      if (type.selectedOptions[0]?.disabled) throw Error("Choose a column with an available expectation.");
      const entry = lookup(target.value || undefined);
      const replacement = {type:type.value,...read()};
      if (refresh.checked) replacement.blockRefresh = true;
      if (block.checked) replacement.blockExport = true;
      const expectations = rule ? entry.expectations.map(r=>r===rule ? replacement : r) :
        [...(entry.expectations || []), replacement];
      await commit({...entry,expectations});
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
  const edit = button("Edit details",()=>editDetails(details,commit,relationKind(t)),"catalogText");
  edit.prepend(icon("M3 13 14 2l4 4L7 17l-5 1zM11 5l4 4"));
  const links=button("View relationships",()=>relationships(ctx),"catalogText");
  links.prepend(icon("M2 2h6v5H2zM12 13h6v5h-6zM5 7v7h4m6-1V6h-4"));
  links.id="viewRelationships";
  links.setAttribute("aria-haspopup","dialog");
  const actions=node("div",null,"catalogControls");
  actions.append(links,edit);
  header.append(node("h3","Description"),actions);
  inspect.append(header,node("p",details.description || "Add a description to explain what one row represents.",
    "catalogDescription" + (details.description ? "" : " catalogHint")));
  if (details.tags?.length) inspect.append(tags(details.tags,{search:ctx.searchTag}));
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
    if (key===ctx.column) row.className="catalogSelected";
    const name = button(key,()=>showPanel("lineage",key),"catalogField");
    name.title = "Trace " + key;
    const column=row.insertCell();
    column.append(name);
    keyMarkers(details,key,column);
    row.insertCell().textContent = type;
    if (!entry.description) row.insertCell().className = "catalogMissing";
    else row.insertCell().textContent = entry.description;
    const cell = row.insertCell();
    if (entry.tags?.length) cell.append(tags(entry.tags,{search:ctx.searchTag}));
    else cell.className = "catalogMissing";
    const profile=button(null,()=>showPanel("profile",key),"catalogEdit");
    profile.title="Profile "+key;
    profile.setAttribute("aria-label",profile.title);
    profile.append(icon("M2 2v15h16M6 13V9m5 4V4m5 9V7"));
    const tools=node("div",null,"catalogControls");
    tools.append(profile,editButton("Edit " + key,()=>editDetails(entry,updated=>commit(updated,key))));
    row.insertCell().append(tools);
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
  const {inspect,state,t,inspectQuery,check,stop,showPanel} = ctx;
  const toolbar = node("div",null,"catalogRow");
  const title = node("h3","Expectations");
  const controls = node("div",null,"catalogControls");
  const checks = entries.flatMap(entry=>(entry.expectations || []).map(rule=>({entry,rule})));
  const add = button("Add expectation",()=>editRule(ctx,lookup,commit,ctx.column));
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
      halt.focus();
      await pending;
      showPanel("quality");
      $("runExpectations")?.focus();
    } catch (error) {
      showPanel("quality");
      if (error.message==="Stopped.") {
        $("catalogContent").querySelector('[role="status"]').textContent="Stopped. Run checks to try again.";
        $("runExpectations").focus();
      } else problem(error);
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
    message.textContent = "No expectations yet. Add one to check values, verify relationships or reconcile totals.";
    return;
  }
  const {wrap,body} = rowsGrid(["Column","Expectation","Failed rows","Result","Actions"],"Quality checks");
  wrap.classList.add("catalogQuality");
  let total,passed=0,failed=0;
  for (const {entry,rule} of checks) {
    const row = body.insertRow();
    const result = state.quality?.find(r=>r.table===entry.table && r.column===entry.column && r.type===rule.type);
    const label = ruleText(rule), subject = entry.column ?? "Entire "+relationKind(t);
    if (entry.column===ctx.column && rule.type===ctx.rule) row.className="catalogSelected";
    if (entry.column) {
      const trace=button(subject,()=>showPanel("lineage",entry.column),"catalogField");
      trace.title="Trace "+subject;
      row.insertCell().append(trace);
    } else row.insertCell().textContent=subject;
    const expectation = row.insertCell();
    expectation.textContent = label;
    const policies=[rule.blockRefresh && "refresh",rule.blockExport && "export"].filter(Boolean);
    if (policies.length) expectation.append(node("div","Required for "+policies.join(" and "),"catalogHint"));
    if (result) {
      total=result.total;
      if (result.passed) passed++;
      else failed++;
    }
    row.insertCell().textContent = result && rule.type!=="nonempty" ? result.failed.toLocaleString() : "—";
    row.insertCell().append(node("span",result ? result.passed ? "Passed" : "Failed" : "Not run",
      "catalogStatus " + (result ? result.passed ? "pass" : "fail" : "")));
    const actions = node("div",null,"catalogControls");
    const seeSQL = (failed) => {
      try {
        const sql = qualitySQL(entry,rule,t,failed);
        const note=rules[rule.type][0]+" on "+subject+" · "+(failed?"Rows that failed this expectation.":"Review the check, then run it to count failed rows.");
        inspectQuery({title:(failed?"Failed rows · ":"Check · ")+keyOf(t),target:keyOf(t),sql,note},failed,
          {column:entry.column,type:rule.type});
      } catch (error) { problem(error); }
    };
    actions.append(button("View SQL",()=>seeSQL(false),"catalogText"));
    if (result?.failed && rule.type !== "nonempty")
      actions.append(button("View failed rows",()=>seeSQL(true),"catalogText"));
    const desc = label + " on " + subject;
    actions.append(editButton("Edit " + desc,()=>editRule(ctx,lookup,commit,entry.column,rule)));
    const remove = button(null,()=>{
      modal("Remove expectation?",node("p",desc),node("p","The "+relationKind(t)+" and its rows will stay in the workspace."));
      action("Cancel",dismiss);
      action("Remove",()=>{
        const updated = {...entry,expectations:entry.expectations.filter(r=>r!==rule)};
        if (!updated.expectations.length) delete updated.expectations;
        return commit(updated);
      },"accent");
    },"catalogEdit");
    remove.append(icon("M3 5h14M7 5V2h6v3M5 5l1 13h8l1-13M8 8v7M12 8v7"));
    remove.title = "Remove " + desc;
    remove.setAttribute("aria-label",remove.title);
    actions.append(remove);
    row.insertCell().append(actions);
  }
  const pending=checks.length-passed-failed;
  const summary=[passed && passed+" passed",failed && failed+" failed",pending && pending+" not run"].filter(Boolean);
  message.textContent = total === undefined ?
    "Run checks against all rows. Expectations report issues without changing the data." :
    summary.join(" · ")+" · "+
    total.toLocaleString() + (total===1 ? " row" : " rows") + " checked."+
    (failed>1?" A row can fail more than one expectation.":"");
  inspect.append(wrap);
}

function header({state, t, inspect, view, source, createDashboard, startPipeline, openQuery, remove, back}) {
  const row = node("div",null,"catalogRow catalogHeading");
  const info = node("div");
  const title = node("h2",keyOf(t));
  title.prepend(relationIcon(t));
  info.append(title);
  const fields = t.columns.length + (t.columns.length===1 ? " column" : " columns");
  const detail = source?.files ? (source.pattern || "Combined") + " · " + source.files.length +
      (source.files.length===1 ? " file" : " files") + " · " + source.stats.kept.toLocaleString() + " rows · Read only" :
    source ? source.file.name + " · " + source.file.size.toLocaleString() + " bytes · Read only" :
    "Saved view · Recomputed from its inputs";
  info.append(node("p",fields + " · " + detail,"catalogHint"));
  row.append(info);
  const controls = node("div",null,"catalogControls");
  controls.append(button("Create dashboard",createDashboard));
  if (view) {
    controls.append(button("Edit definition",()=>openQuery({...view,title:"Edit "+state.selected,target:state.selected})));
  }
  const removeTitle=source?.files ? "Remove table" : source ? "Remove file" : "Remove view";
  const menu=node("div",null,"catalogMenu");
  const options=node("div");
  const more=button("•••",()=>toggle(options.hidden),"catalogMore");
  const copyTitle=view?"Copy view name":"Copy table name";
  const reference=schemaSQL(t.layer)+"."+quoted(t.name);
  function toggle(open) {
    options.hidden=!open;
    more.setAttribute("aria-expanded",String(open));
    if (open) {
      options.firstChild.textContent=copyTitle;
      options.firstChild.focus();
    }
  }
  options.append(button(copyTitle,async()=>{
    try {
      await navigator.clipboard.writeText(reference);
      options.firstChild.textContent="Copied";
    } catch {
      if (options.hidden || !more.isConnected) return;
      toggle(false);
      more.focus();
      modal(copyTitle,node("code",reference));
    }
  }),button("Start pipeline",()=>{toggle(false);startPipeline();}),button(removeTitle,()=>{toggle(false);more.focus();remove();},"remove"));
  menu.addEventListener("focusout",event=>{if (!menu.contains(event.relatedTarget)) toggle(false);});
  menu.onkeydown=event=>{if (event.key==="Escape") {toggle(false);more.focus();}};
  toggle(false);
  more.title=view?"View actions":"Table actions";
  more.setAttribute("aria-label",more.title);
  menu.append(more,options);
  controls.append(menu);
  row.append(controls);
  if (back) inspect.append(back);
  inspect.append(row);
  if (source?.fileCount) {
    const details=node("details",null,"projectReview");
    details.append(node("summary","Combined files · All rows"),
      node("pre",source.files.map((file,i)=>{
        const n=source.stats.contributions[i].kept;
        return file.name+" · "+n.toLocaleString()+(n===1?" row":" rows");
      }).join("\n"),"readout"));
    inspect.append(details);
  }
  if (source?.pattern) {
    const details = node("details",null,"projectReview");
    details.append(node("summary","Folder inputs · "+rowLabel(source)),
      node("pre",source.manifest.map(f=>f.name+(f.duplicateOf?" · copy skipped":"")).join("\n"),"readout"));
    inspect.append(details);
  }
}

function tabs({inspect, panel, showPanel, view}, count) {
  const strip = node("div",null,"catalogTabs");
  strip.setAttribute("role","tablist");
  strip.setAttribute("aria-label",view?"View details":"Table details");
  for (const [id,label] of panels) {
    const tab = button(label,()=>{
      showPanel(id);
      $("catalogTab-" + id)?.focus();
    });
    tab.id = "catalogTab-" + id;
    if (id==="sample") {
      tab.setAttribute("aria-label",label);
      tab.replaceChildren("Sample",node("span"," data","sampleSuffix"));
    }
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
  const {state, t, inspect, panel, showPanel, save, view, sample} = ctx;
  const table = keyOf(t);
  const entries = (state.project.annotations ?? []).filter(a=>a.table===table);
  const notes = new Map(entries.map(item=>[item.column,item]));
  const lookup = column => notes.get(column) ?? (column === undefined ? {table} : {table,column});
  async function commit(next, key) {
    await save(next);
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
  else if (panel==="lineage") lineage(content,rules);
  else if (panel==="profile") renderProfile({...content,addRule:column=>editRule(ctx,lookup,async next=>{
    await save(next);
    dismiss();
    showPanel("quality",next.column ?? null,next.expectations.at(-1).type);
  },column)});
  else if (panel==="sample") {
    const target = node("div","Reading sample…");
    target.id = "sample";
    body.append(node("p","Up to five rows"+(t.columns.length>150?" · Ten columns":"")+
      (ctx.column?" · "+ctx.column+" highlighted":"")),target);
  }
  if (view && (panel==="lineage" || panel==="columns"))
    body.append(node("h3","View definition"),node("pre",view.sql,"readout"));
  if (panel==="sample") sample(ctx.column);
}
