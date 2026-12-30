import { $, action, button, dialogSignal, dismiss, field, modal, node, problem, select, textbox } from "./ui.js";
import { category } from "./dashboard-chart.js";
import {shareable} from "./dashboard-model.js";
import { buildSnapshot, conflicts, differentLinks, driverTargets, groupPositions, projected, savedAnswers, sameScope, scopeFor } from "./export-queries.js";
import { note, review, reviewTitle, scopeNote } from "./export-review.js";

function titleInput(title) {
  const input=textbox(title);
  input.maxLength=120;
  return input;
}

async function run(context,queries) {
  const progress=node("div","Preparing export… ","shareProgress");
  progress.append(button("Stop",context.stop));
  $("actions").before(progress);
  progress.scrollIntoView({block:"nearest"});
  try { return await context.queryBatch(queries); }
  finally { progress.remove(); }
}

function removeSettings(context,back) {
  modal("Remove export settings?",note("This clears the saved setup for this dashboard in this tab. Save your project again to keep the change. Existing downloads stay unchanged."));
  action("Cancel",back);
  action("Remove settings",()=>{
    context.storeExport();
    dismiss();
  },"accent");
}

export function exportDashboard(context) {
  const {board,results,values}=context;
  const saved=board.exportSettings;
  const startNew=()=>edit(context,results.slice(board.filters.length),values);
  if (!saved) return startNew();

  // The private dashboard retains its own selections. Never substitute its
  // answers for a filtered saved export or open the default all-checked form
  // automatically when a saved result is unavailable.
  async function load(editing=false) {
    modal("Saved export",node("h3",saved.title),scopeNote(context,saved));
    const signal=dialogSignal();
    const execute=queries=>run(context,queries);
    try {
      const answers=await savedAnswers(context,saved,editing,execute);
      if (signal.aborted) return;
      if (editing) return edit(context,answers,saved.filters,saved);
      const snapshot=await buildSnapshot(context,saved,answers,execute);
      if (!signal.aborted) review(context,snapshot,saved,{back:()=>load(true),regenerate:true,startNew});
    } catch (error) {
      if (signal.aborted) return;
      modal("Check saved export",node("h3",saved.title),node("p",error.message,"warning"),
        note("No file was created. The saved settings are unchanged."));
      action("Remove settings",()=>removeSettings(context,()=>load()));
      action("New export",startNew);
      action(editing?"Retry":"Edit settings",()=>load(true),"accent");
    }
  }
  return load();
}

function edit(context,answers,values,saved) {
  const {board}=context;
  const form=node("div",null,"dashForm shareForm");
  const title=titleInput(saved?.title??board.name);
  const entries=[];
  const chosen=()=>entries.filter(item=>item.include.checked);
  const driver=select([]);
  driver.id="shareDriver";
  const options=node("div",null,"shareGroups");
  const linking=node("div");
  linking.append(field("Interactive filter",driver),options);
  let checks=[];
  let missing=[];
  let failed=0;
  const scopeBox=node("div");
  const pages=new Map();
  const split=board.pages?.length>1;
  const scoped=values.some(f=>f.targets) || board.widgets.some(w=>w.fixedFilter && shareable(w)) ||
    board.datasets?.some(d=>d.parameters);
  if (saved) form.append(scopeBox);
  else form.append(node("p","Share an offline copy of the current results. The file excludes detail tables, SQL, and your lakehouse."));
  form.append(field("Dashboard title",title),node("h3","Included visualizations"),
    note("Titles and group labels are public in this copy. Rename titles here to remove private field names."));
  if(board.widgets.some(w=>w.kind!=="table" && !shareable(w)))
    form.append(note("Notes, pivots, scatterplots, formatted values and multi-series charts stay private. Choose plain single-series charts and counters to share."));
  if (split) form.append(note("Selected visualizations appear in one report. Page names stay private."+
    (saved?"":" Only the current page starts selected.")));
  form.oninput=()=>{ $("error").hidden=true; };

  for (const [index,widget] of board.widgets.entries()) {
    if (!shareable(widget)) continue;
    const prior=saved?.widgets.find(item=>item.index===index);
    let rows;
    try {
      rows=projected(context,index,answers[index],widget.title,values).rows;
    } catch {
      if (prior) throw Error("“"+prior.title+"” has no usable result. Check the dashboard or start a new export.");
      failed++;
      continue;
    }
    const line=node("div",null,"shareChoice");
    const include=node("input");
    include.type="checkbox";
    const page=widget.page??0;
    include.checked=saved ? !!prior : !split || page===(board.page??0);
    include.setAttribute("aria-label","Include "+widget.title);
    const name=titleInput(prior?.title??widget.title);
    name.disabled=!include.checked;
    name.setAttribute("aria-label","Shared title for "+widget.title);
    const type=node("span",{bar:"Bar",line:"Line",counter:"Counter"}[widget.kind]);
    const unavailable=node("small","Unavailable");
    unavailable.hidden=true;
    line.append(include,type,name,unavailable);
    if (split) {
      if (!pages.has(page)) {
        const section=node("div");
        section.setAttribute("role","group");
        section.setAttribute("aria-label",board.pages[page]);
        section.append(node("h3",board.pages[page]));
        pages.set(page,section);
      }
      pages.get(page).append(line);
    } else form.append(line);
    entries.push({index,widget,include,name,rows,unavailable});
    include.onchange=()=>{
      name.disabled=!include.checked;
      updateDrivers();
      if (driver.value) limitGroups();
      showScope();
    };
    name.oninput=()=>{updateDrivers();showScope();};
  }
  if (!entries.length) {
    modal("Export dashboard",note("Use a counter or a single-measure bar or line chart with the Number format and a valid result. Detail tables, pivots, scatterplots, text and advanced formatting stay in the workspace."));
    return;
  }
  if (split) board.pages.forEach((_,i)=>{if (pages.has(i)) form.append(pages.get(i));});
  if (failed) form.append(note("Omitted "+failed+" unavailable "+(failed===1?"visualization.":"visualizations.")+" Check for dashboard errors."));
  if (!saved && scoped) form.append(scopeBox);
  else if (values.length && !saved) form.append(note("Active filters stay applied. Recipients cannot remove them."));
  form.append(linking);

  function showScope() {
    if (!saved && !scoped) return;
    const widgets=chosen();
    const scope=scopeNote(context,{widgets,filters:scopeFor(board,widgets,values)});
    if (!saved) return scopeBox.replaceChildren(scope);
    const savedScope=scopeFor(board,widgets,saved.filters);
    const linksDiffer=differentLinks(board,widgets,saved);
    if (linksDiffer) scope.append(note("Saved and current filters link different visualizations."));
    if (linksDiffer || !sameScope(scopeFor(board,widgets,context.values),savedScope)) {
      const usingSaved=values===saved.filters;
      scope.append(button(usingSaved?"Use dashboard filters":"Restore saved filters",
        ()=>switchScope(usingSaved?context.values:saved.filters),"linkAction"));
    }
    scopeBox.replaceChildren(scope);
  }

  const selectedGroups=()=>checks.flatMap((box,i)=>box.checked?[entries[driver.value].rows[i][0]]:[]);

  // Stage a new set of answers without replacing the draft controls. In
  // particular, switching filters must preserve omissions and public names.
  async function switchScope(filters) {
    const signal=dialogSignal();
    const previous=selectedGroups().concat(missing);
    $("error").hidden=true;
    try {
      const next=await savedAnswers(context,{widgets:chosen(),filters},true,queries=>run(context,queries));
      if (signal.aborted) return;
      const rows=entries.map(({index,widget,include})=>{
        try { return projected(context,index,next[index],widget.title,filters).rows; }
        catch (error) {
          if (include.checked) throw error;
          return null;
        }
      });
      entries.forEach((entry,i)=>{
        entry.rows=rows[i]??[];
        entry.include.disabled=rows[i]===null;
        entry.unavailable.hidden=!entry.include.disabled;
      });
      answers=next;
      values=filters;
      updateDrivers();
      showGroups(previous);
      showScope();
      scopeBox.querySelector("button")?.focus();
    } catch (error) {
      if (!signal.aborted) report(error);
    }
  }

  const conflictNote=note("Some groups conflict with a filter. Check the dashboard and widget filters or choose another group.");
  function limitGroups() {
    const item=entries[driver.value];
    const full=checks.filter(box=>box.checked).length>=6;
    const targets=targetsFor(item),items=chosen();
    conflictNote.hidden=true;
    for (const [i,box] of checks.entries()) {
      const blocked=conflicts(board,item.index,targets,items,values,item.rows[i][0]);
      if (blocked) conflictNote.hidden=false;
      box.disabled=(full || blocked) && !box.checked;
    }
  }

  function targetsFor(item) {
    return driverTargets(board,item.index,chosen(),saved && values===saved.filters?saved:undefined);
  }

  function showGroups(previous=[]) {
    checks=[];
    missing=[];
    options.replaceChildren();
    const item=entries[driver.value];
    if (!item) {
      options.append(note("Readers can inspect chart values. Choose a chart to let them switch between groups."));
      return;
    }
    const positions=groupPositions(item.rows,previous);
    missing=previous.filter((_,i)=>positions[i]<0);
    if (missing.length) {
      const alert=node("div",null,"shareScope different");
      alert.append(node("strong","Unavailable groups"),
        note(missing.map(category).join(" · ")),
        note("Check the chart limit or select replacement groups. You can also switch to Overview only."),
        button("Remove unavailable groups",()=>{missing=[];alert.remove();$("error").hidden=true;}));
      options.append(alert);
    }
    options.append(note(targetsFor(item)?
      "Choose up to 6 groups. Only the selected filter targets change. Check the affected titles in Review export.":
      "Choose up to 6 groups. Only other selected visualizations on this dataset can change. The overview chart and other datasets stay fixed."));
    options.append(conflictNote);
    for (const [i,[value]] of item.rows.entries()) {
      const label=node("label",null,"shareGroup");
      const input=node("input");
      input.type="checkbox";
      input.checked=positions.includes(i);
      checks.push(input);
      input.onchange=limitGroups;
      label.append(input,node("span",category(value)));
      options.append(label);
    }
    limitGroups();
  }

  function updateDrivers() {
    const old=driver.value;
    const items=chosen();
    driver.replaceChildren(new Option("Overview only",""));
    for (const item of items) {
      if (item.widget.kind==="counter" || (!item.rows.length && !saved)) continue;
      if (!items.some(other=>other!==item && other.widget.source===item.widget.source)) continue;
      if (targetsFor(item)?.length===0) continue;
      driver.add(new Option(reviewTitle(board,items,item),entries.indexOf(item)));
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
    if (missing.length) throw Error("Review the unavailable groups before continuing.");
    const control=entries[driver.value];
    const targets=control && targetsFor(control);
    const groups=selectedGroups();
    if (control && !groups.length) throw Error("Choose at least one group or select Overview only.");
    const settings={
      title:title.value.trim(),
      widgets:selected.map(item=>({index:item.index,title:item.name.value.trim()})),
      driver:control?.index??null,groups,
      ...(targets?{driverTargets:targets}:{}),
      filters:scopeFor(board,selected,values)
    };
    const snapshot=await buildSnapshot(context,settings,answers,queries=>run(context,queries));
    if (!signal.aborted) review(context,snapshot,settings,{back:show});
  }

  function report(error) {
    problem(error);
    $("error").scrollIntoView({block:"center"});
  }
  function show() {
    modal(saved?"Edit export settings":"Export dashboard",form);
    if (saved) action("Remove settings",()=>removeSettings(context,show),"removeExport");
    action("Cancel",dismiss);
    action("Review export",async()=>{
      const signal=dialogSignal();
      try { await prepare(); }
      catch (error) { if (!signal.aborted) report(error); }
    },"accent");
  }
  driver.onchange=()=>showGroups();
  showScope();
  updateDrivers();
  if (saved && saved.driver!==null) {
    driver.value=entries.findIndex(item=>item.index===saved.driver);
    if (!driver.value) throw Error("Check the saved interactive filter.");
  }
  showGroups(saved?.groups);
  show();
}
