import { $, action, button, dialogSignal, dismiss, download, field, modal, node, select, textbox } from "./ui.js";
import { binary } from "./engine.js";
import { dashboardSQL } from "./dashboard-sql.js";
import { category } from "./dashboard-chart.js";
import { makeSnapshot, projectWidget, serializeSnapshot } from "./share-model.js";
import { exact, groups, valueTable, viewName } from "./share-display.js";

const note=text=>node("p",text,"shareNote");
function titleInput(title) {
  const input=textbox(title);
  input.maxLength=120;
  return input;
}

function inventory(view) {
  const list=node("div",null,"shareList");
  for (const widget of view) {
    if (widget.kind==="counter") {
      const row=node("div",null,"shareTotal");
      row.append(node("span",widget.title),node("strong",exact(widget.rows[0][0])));
      list.append(row);
    } else {
      const details=node("details");
      details.open=true;
      const summary=node("summary");
      summary.append(node("span",widget.title),node("small",groups(widget)));
      details.append(summary);
      if (widget.rows.length) details.append(valueTable(widget));
      list.append(details);
    }
  }
  return list;
}

function review(snapshot,back) {
  const html=new TextDecoder().decode(binary("shareTemplate"))
    .replace("__DV_SNAPSHOT__",()=>serializeSnapshot(snapshot));
  const box=node("div",null,"dashForm shareForm");
  box.append(node("p","Anyone with the file can read every included value. Check names, small groups, and differences between views for private information."),
    node("h3",snapshot.title),
    note("Snapshot · "+new Date(snapshot.created).toLocaleString()+(snapshot.filtered?" · Filtered at export":"")),
    note(snapshot.driver===null?"Check the exact values below.":"Review all "+snapshot.views.length+" views before downloading."));
  for (const [i,view] of snapshot.views.entries()) {
    if (snapshot.driver!==null) box.append(node("h3",i?view[snapshot.driver].title+" · "+viewName(snapshot,i):"Overview"));
    box.append(inventory(view));
  }
  modal("Review export",box);
  action("Back",back);
  action("Download HTML",()=>{
    download(new Blob([html],{type:"text/html;charset=utf-8"}),"dashboard.html");
    dismiss();
  },"accent");
}

// A linked view narrows the current selection. Never replace an active filter
// or run a query for a table, an omitted widget, or a different source.
async function linkedViews({values,table,queryBatch,stop},selected,base,driver,choices) {
  const source=selected[driver].widget.source;
  const column=selected[driver].widget.group;
  const plans=choices.map(index=>{
    const filters=values.filter(f=>f.source===source).concat({column,value:base[driver].rows[index][0]});
    return selected.map(({widget},i)=>i===driver || widget.source!==source?
      null:dashboardSQL(table(source),widget,filters));
  });
  const progress=node("div","Preparing linked views… ","shareProgress");
  progress.append(button("Stop",stop));
  $("actions").before(progress);
  progress.scrollIntoView({block:"nearest"});
  try {
    const results=await queryBatch(plans.flat().filter(Boolean));
    return plans.map(plan=>plan.map((sql,i)=>sql===null?base[i]:
      projectWidget(selected[i].widget,results.get(sql),base[i].title)));
  } finally {
    progress.remove();
  }
}

export function exportDashboard(context) {
  const {board,results,values,table}=context;
  const form=node("div",null,"dashForm shareForm");
  const title=titleInput(board.name);
  const entries=[];
  const chosen=()=>entries.filter(item=>item.include.checked);
  const driver=select([]);
  driver.id="shareDriver";
  const options=node("div",null,"shareGroups");
  const linking=node("div");
  linking.append(field("Interactive filter",driver),options);
  let checks=[];
  let failed=0;
  form.append(node("p","Share an offline copy of the current results. The file excludes detail tables, SQL, and your lakehouse."),
    field("Dashboard title",title),node("h3","Included visualizations"),
    note("Titles and group labels are public in this copy. Rename titles here to remove private field names."));
  form.oninput=()=>{ $("error").hidden=true; };

  for (const [i,widget] of board.widgets.entries()) {
    if (widget.kind==="table") continue;
    const result=results[board.filters.length+i];
    let rows;
    try {
      const sql=dashboardSQL(table(widget.source),widget,values.filter(f=>f.source===widget.source));
      if (sql!==result?.sql) throw Error("Dashboard has changed.");
      rows=projectWidget(widget,result,widget.title).rows;
    } catch {
      failed++;
      continue;
    }
    const line=node("div",null,"shareChoice");
    const include=node("input");
    include.type="checkbox";
    include.checked=true;
    include.setAttribute("aria-label","Include "+widget.title);
    const name=titleInput(widget.title);
    name.setAttribute("aria-label","Shared title for "+widget.title);
    const type=node("span",{bar:"Bar",line:"Line",counter:"Counter"}[widget.kind]);
    line.append(include,type,name);
    form.append(line);
    entries.push({widget,include,name,rows,result});
    include.onchange=()=>{
      name.disabled=!include.checked;
      updateDrivers();
    };
    name.oninput=updateDrivers;
  }
  if (!entries.length) {
    modal("Export dashboard",note("Add a counter or grouped chart with a valid result before exporting. Detail tables are excluded to keep individual rows private."));
    return;
  }
  if (failed) form.append(note("Omitted "+failed+" unavailable "+(failed===1?"visualization.":"visualizations.")+" Check for dashboard errors."));
  if (values.length) form.append(note("Active filters stay applied. Recipients cannot remove them."));
  form.append(linking);

  function showGroups() {
    checks=[];
    options.replaceChildren();
    const item=entries[driver.value];
    if (!item) {
      options.append(note("Readers can inspect chart values. Choose a chart to let them switch between groups."));
      return;
    }
    options.append(note("Choose up to 6 groups. Each adds results for other visualizations from the same Gold table. The selected chart keeps its overview values."));
    for (const [value] of item.rows) {
      const label=node("label",null,"shareGroup");
      const input=node("input");
      input.type="checkbox";
      checks.push(input);
      input.onchange=()=>{
        const full=checks.filter(box=>box.checked).length>=6;
        for (const box of checks) box.disabled=full && !box.checked;
      };
      label.append(input,node("span",category(value)));
      options.append(label);
    }
  }

  function updateDrivers() {
    const old=driver.value;
    const items=chosen();
    driver.replaceChildren(new Option("Overview only",""));
    for (const item of items) {
      if (item.widget.kind==="counter" || !item.rows.length) continue;
      if (!items.some(other=>other!==item && other.widget.source===item.widget.source)) continue;
      driver.add(new Option(item.name.value,entries.indexOf(item)));
    }
    linking.hidden=driver.length===1;
    driver.value=old;
    if (!driver.value) driver.value="";
    if (old!==driver.value) showGroups();
  }

  async function prepare() {
    const signal=dialogSignal();
    const selected=chosen();
    if (!selected.length) throw Error("Include at least one visualization.");
    const base=selected.map(({widget,name,result})=>projectWidget(widget,result,name.value));
    const filtered=selected.some(({widget})=>values.some(f=>f.source===widget.source));
    const link=driver.value===""?null:selected.indexOf(entries[driver.value]);
    const choices=checks.flatMap((box,i)=>box.checked?[i]:[]);
    if (link!==null && !choices.length) throw Error("Choose at least one group or select Overview only.");
    const views=[base];
    if (link!==null) views.push(...await linkedViews(context,selected,base,link,choices));
    if (!signal.aborted) review(makeSnapshot({title:title.value,created:new Date().toISOString(),
      filtered,driver:link,choices,views}),edit);
  }

  function edit() {
    modal("Export dashboard",form);
    action("Cancel",dismiss);
    action("Review export",async()=>{
      const signal=dialogSignal();
      try { await prepare(); }
      catch (e) {
        if (signal.aborted) return;
        $("error").hidden=false;
        $("error").textContent=e.message;
        $("error").scrollIntoView({block:"nearest"});
      }
    },"accent");
  }
  driver.onchange=showGroups;
  updateDrivers();
  showGroups();
  edit();
}
