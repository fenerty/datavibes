import { $, action, button, dismiss, download, modal, node, problem } from "./ui.js";
import { binary } from "./engine.js";
import { category } from "./dashboard-chart.js";
import { readExportSettings } from "./dashboard-model.js";
import { serializeSnapshot } from "./share-model.js";
import { exact, groups, valueTable, viewName } from "./share-display.js";
import { sameScope, scopeFor } from "./export-queries.js";

export const note=text=>node("p",text,"shareNote");

export function scopeNote({board,values},settings) {
  const scope=node("div",null,"shareScope");
  const {filters,widgets}=settings;
  const different=!sameScope(filters,scopeFor(board,widgets,values));
  scope.append(node("strong",filters.length?"Filters used for this export":"All rows · No export filters"));
  for (const f of filters) scope.append(node("div",f.source+" · "+f.column+" = "+category(f.value)));
  if (different) {
    scope.classList.add("different");
    scope.append(note("Your dashboard has different filters. This export uses the selection shown here."));
  }
  return scope;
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

function remember(context,settings,status) {
  const {board,storeExport,saveProject}=context;
  if (settings.filters.length>64 || [...settings.groups,...settings.filters.map(f=>f.value)]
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
  if (settings.filters.length) scope.append(note("The HTML omits these filter settings. Check the resulting labels and values below."));
  box.append(status,scope,
    node("p","Anyone with the HTML can read every included value. Check names, small groups, and differences between views for private information."),
    node("h3",snapshot.title),note("Snapshot · "+new Date(snapshot.created).toLocaleString()),
    note(snapshot.driver===null?"Check the exact values below.":"Review all "+snapshot.views.length+" views before downloading."));
  for (const [i,view] of snapshot.views.entries()) {
    if (snapshot.driver!==null) box.append(node("h3",i?view[snapshot.driver].title+" · "+viewName(snapshot,i):"Overview"));
    box.append(inventory(view));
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
  action("Download HTML",()=>{
    download(new Blob([html],{type:"text/html;charset=utf-8"}),"dashboard.html");
    dismiss();
  },"accent");
}
