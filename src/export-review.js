import {dashboardLabel} from "./dashboard-source.js";
import { $, action, button, dismiss, download, modal, node, problem } from "./ui.js";
import { binary } from "./engine.js";
import { category } from "./dashboard-chart.js";
import {choiceLabel} from "./dashboard-choices.js";
import { readExportSettings } from "./dashboard-model.js";
import { serializeSnapshot } from "./share-model.js";
import { exact, groups, valueTable, viewName } from "./share-display.js";
import { differentLinks, fixedFilters, parameterizedWidgets, sameScope, scopeFor } from "./export-queries.js";

export const note=text=>node("p",text,"shareNote");

// Disambiguate cloned cards only for the author. Page names stay out
// of both the public title controls and the serialized snapshot.
export function reviewTitle(board,items,item) {
  const title=w=>(w.title ?? w.name.value).trim();
  const label=title(item);
  const duplicates=items.filter(w=>title(w)===label);
  if (duplicates.length<2) return label;
  const page=w=>board.widgets[w.index].page ?? 0;
  const prefix=board.pages?.[page(item)];
  const number=duplicates.some(w=>w!==item && page(w)===page(item))?" (#"+(item.index+1)+")":"";
  return (prefix?prefix+" / ":"")+label+number;
}

export function scopeNote({board,values},settings) {
  const scope=node("div",null,"shareScope");
  const {filters,widgets}=settings;
  const fixed=fixedFilters(board,widgets);
  const parameterized=parameterizedWidgets(board,widgets);
  const different=!sameScope(filters,scopeFor(board,widgets,values)) || differentLinks(board,widgets,settings);
  scope.append(node("strong",filters.length || fixed.length || parameterized.length?"Filters used for this export":"All rows · No export filters"));
  const titles=targets=>widgets.filter(w=>targets.includes(w.index))
    .map(w=>reviewTitle(board,widgets,w)).join(", ");
  for (const f of filters) scope.append(node("div",dashboardLabel(f.source)+" · "+f.column+" = "+choiceLabel(f.value,category)+
    (f.targets?" · Applies only to "+titles(f.targets):"")));
  for (const f of fixed) scope.append(node("div","Widget filter · "+titles(f.targets)+" · "+f.column+" = "+choiceLabel(f.value,category)));
  if (parameterized.length) scope.append(node("div","Saved dataset parameters · "+titles(parameterized)));
  if (settings.driverTargets)
    scope.append(node("div","Linked groups update only "+titles(settings.driverTargets)+"."));
  else if (different && settings.driver!=null)
    scope.append(note("Linked groups update all other selected visualizations on the same dataset."));
  if (different) {
    scope.classList.add("different");
    scope.append(note("Your dashboard has different filters. This export uses the selection shown here."));
  }
  return scope;
}

function inventory(view,board,items) {
  const list=node("div",null,"shareList");
  for (const [i,widget] of view.entries()) {
    const title=reviewTitle(board,items,items[i]);
    if (widget.kind==="counter") {
      const row=node("div",null,"shareTotal");
      row.append(node("span",title),node("strong",exact(widget.rows[0][0])));
      list.append(row);
    } else {
      const details=node("details");
      details.open=true;
      const summary=node("summary");
      summary.append(node("span",title),node("small",groups(widget)));
      details.append(summary);
      if (widget.rows.length) details.append(valueTable(widget));
      list.append(details);
    }
  }
  return list;
}

function remember(context,settings,status) {
  const {board,storeExport,saveProject}=context;
  if (settings.filters.length>64 || [...settings.groups,...settings.filters.flatMap(f=>f.value).filter(v=>typeof v==="string")]
    .some(value=>value!==null && (value.length>4096 || value.includes("\0"))))
    throw Error("Save up to 64 filters, with up to 4,096 characters per filter value or linked group.");
  storeExport(readExportSettings(settings,board.widgets));
  status.replaceChildren(node("strong","Settings saved in this tab."),
    note("Save the entire workspace to use them next month."),button("Save project",saveProject));
  status.scrollIntoView({block:"center"});
}

export function review(context,snapshot,settings,{back,regenerate,startNew}) {
  // Freeze the HTML at review time. A settings change never rewrites a
  // download or substitutes the project file for the recipient's snapshot.
  const html=new TextDecoder().decode(binary("shareTemplate"))
    .replace("__DV_SNAPSHOT__",()=>serializeSnapshot(snapshot));
  const box=node("div",null,"dashForm shareForm");
  const status=node("div",null,"shareStatus");
  status.setAttribute("role","status");
  if (regenerate) status.append(node("strong","Using saved settings"),button("New export",startNew,"linkAction"));
  else status.append(note("Save settings to reuse these titles, charts, filter values, and linked group labels. They will appear in your private project in plain text."));
  const scope=scopeNote(context,settings);
  // Keep the source and its current check status in the private review only.
  const widgets=settings.widgets.map(({index})=>context.board.widgets[index]);
  const {issues,summary}=context.qualityIssues(widgets);
  const blocked=issues.some(i=>i.blocked);
  const list=node("div",null,"shareChecks");
  for (const {table,label,failed,target} of issues)
    list.append(button(table+" · "+label,()=>{
      dismiss();
      context.openQuality(table,target.column,target.type);
    },"dashQuality"+(failed?" failed":"")));
  if (context.refreshWarning) scope.append(node("strong",context.refreshWarning,"refreshWarning"));
  if (summary) scope.append(list,note((context.refreshWarning?"Current data · ":"")+summary));
  if (blocked) scope.append(note("Open the flagged check, fix any failures and run checks again before downloading."));
  if (context.board.pages?.length>1)
    scope.append(note("Selected visualizations appear in one report. Page names stay private."));
  if (snapshot.filtered) scope.append(note("The HTML omits these filter settings. Check the resulting labels and values below."));
  box.append(status,scope,
    node("p","Anyone with the HTML can read every included value. Check names, small groups, and differences between views for private information."),
    node("h3",snapshot.title),note("Snapshot · "+new Date(snapshot.created).toLocaleString()),
    note(snapshot.driver===null?"Check the exact values below.":"Review all "+snapshot.views.length+" views before downloading."));
  for (const [i,view] of snapshot.views.entries()) {
    if (snapshot.driver!==null) box.append(node("h3",i?view[snapshot.driver].title+" · "+viewName(snapshot,i):"Overview"));
    box.append(inventory(view,context.board,settings.widgets));
  }
  modal("Review export",box);
  action(regenerate?"Edit settings":"Back",back);
  if (!regenerate) {
    const save=action(context.board.exportSettings?"Replace settings":"Save settings",()=>{
      try { remember(context,settings,status); }
      catch (error) {
        problem(error);
        $("error").scrollIntoView({block:"center"});
        return;
      }
      save.remove();
      status.querySelector("button").focus({preventScroll:true});
    });
  }
  const downloadButton=action("Download HTML",()=>{
    download(new Blob([html],{type:"text/html;charset=utf-8"}),"dashboard.html");
    dismiss();
  },"accent");
  downloadButton.disabled=blocked;
}
