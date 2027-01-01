import {editCalculations} from "./dashboard-calculation-editor.js";
import {catalogKey,dashboardKey,dashboardLabel} from "./dashboard-source.js";
import {relationKind} from "./schemas.js";
import { $, action, button, dismiss, field, grid, modal, node, select, textbox } from "./ui.js";
import { dashboardSQL, optionsSQL } from "./dashboard-sql.js";
import { editFilter, addWidget, createBoard, inspector, manageBoard } from "./dashboard-editor.js";
import { category, displayValue, plotArea } from "./dashboard-chart.js";
import { describeMetric, labelOf, rideBoard, rideView } from "./dashboard-presets.js";
import { keyOf, maxProjectBytes, recipe } from "./project.js";
import { exportDashboard } from "./share-dialog.js";
import { exportChangeNote, remapExport } from "./export-bindings.js";

import {activeFilters,choiceScopes,clonePage,filterTargets,matches,onPage,pageOf,remapControls} from "./dashboard-layout.js";
import {layoutHistory} from "./dashboard-history.js";
import {resizeGrip} from "./dashboard-resize.js";
import {pageStrip} from "./dashboard-pages.js";
import {qualityScope} from "./catalog-impact.js";
import {renderExtra} from "./dashboard-extra.js";
import {dateAxis,dateViews} from "./dashboard-dates.js";
import {dashboardParameters} from "./dashboard-parameters.js";
import {bindDatasets,bindings,dashboardTables,dashboardRead,inputsOf} from "./dashboard-data.js";
import {activeChip,advancedPicker,applyBar,choiceText,scopeText,widgetFilter} from "./dashboard-controls.js";
import {contains,filterChanges,readChoice} from "./dashboard-choices.js";
import {editDatasets,hasDatasetDraft} from "./dashboard-datasets.js";
import {validateBoards} from "./dashboard-model.js";

const info=text=>node("p",text,"dashMessage");
function iconButton(name,fn,path,cls="") {
  const b=button("",fn,"dashIcon "+cls);
  const image=document.createElementNS("http://www.w3.org/2000/svg","svg");
  image.setAttribute("viewBox","0 0 20 20");
  image.setAttribute("aria-hidden","true");
  const shape=document.createElementNS(image.namespaceURI,"path");
  shape.setAttribute("d",path);
  image.append(shape);
  b.append(image);
  b.title=name;
  b.setAttribute("aria-label",name);
  return b;
}

export function dashboards(state,{install,runBatch,show:enter,updateTabs,queryBatch,openQuery,openQuality,stop,importFiles,saveProject,snapshot,changed,draftChanged,destination,checkpoint,beforeDelete,openVersions}) {
  const root=$("dashboard"),head=$("dashHead"),filters=$("dashFilters"),canvas=$("dashGrid");
  const status=$("dashStatus"),panel=$("dashInspector");
  const history=layoutHistory();
  const plots=plotArea();
  const dataPane=node("div",null,"dvData");
  dataPane.dataset.tabDraft="";
  dataPane.hidden=true;
  root.append(dataPane);
  function closeData(){
    dataPane.hidden=true;
    dataPane.replaceChildren();
    $("dashBody").hidden=false;
  }
  const board=()=>state.boards?.items[state.boards.active];
  const parameters=dashboardParameters();
  const effective=current=>current?.datasets?{...current,datasets:current.datasets.map(parameters.effective)}:current;
  const catalog=()=>dashboardTables(state.catalog,effective(board()));
  const table=key=>catalog().find(t=>keyOf(t)===key);
  const control=ref=>board().filters.find(f=>bindings(f).some(b=>matches(b,ref)));
  const defaults=current=>current?.filters.flatMap(f=>f.initial===undefined?[]:[{source:f.source,column:f.column,value:f.initial}]) || [];
  const names=()=>state.boards?.items.map(item=>item.name) || [];
  let editing=false,selected=0,values=[],results=[],generation=0,dragged,loaded=false;
  // Only the applied set feeds the query planner, mark highlights and export reviews.
  let pending;
  const staged=()=>board().applyMode==="manual" && !editing;
  const draftValues=()=>pending ?? values;
  const pages=$("dashPages");
  const card=index=>canvas.querySelector('[data-widget="'+index+'"]');
  const dates=dateViews();
  const selections=()=>activeFilters(board(),values).concat(dates.restrictions(board()));
  const usedFilters=index=>selections().filter(f=>f.source===board().widgets[index].source &&
    (!f.targets || f.targets.includes(index)));

  function reveal(index) {
    const current=board(),w=current.widgets[index];
    if (!w) return;
    if (current.pages) current.page=pageOf(w);
    selected=index;
  }
  function redraw(startRename=false) {
    if (!onPage(board()).includes(selected)) selected=onPage(board())[0] ?? -1;
    renderPages(startRename);
    renderFilters();
    renderTiles();
    renderPanel();
    changed();
  }
  function renderPages(startRename=false) {
    const current=board();
    pageStrip(pages,current,editing,{
      select(page,rename) {
        if (rename) clearHistory();
        if (current.pages) current.page=page;
        selected=onPage(current)[0] ?? -1;
        redraw(rename);
      },
      redraw(){clearHistory();redraw();},
      changed(){renderFilters();changed();},
      clone(){
        clonePage(current);
        selected=onPage(current)[0] ?? -1;
        refresh({pageFocus:true});
      },
      remove(page){
        const removed=current.filters.filter(f=>f.page===page);
        values=values.filter(v=>!removed.some(f=>matches(f,v)));
        current.filters=current.filters.filter(f=>f.page!==page);
        for(const f of current.filters) if(f.page>page) f.page--;
        replaceWidgets(current,current.widgets.filter(w=>pageOf(w)!==page));
        for (const w of current.widgets) if (pageOf(w)>page) w.page--;
        current.pages.splice(page,1);
        current.page=Math.min(page,current.pages.length-1);
        selected=onPage(current)[0] ?? -1;
        refresh({pageFocus:true});
      }
    },startRename);
    if (pages.hidden) {
      canvas.removeAttribute("role");
      canvas.removeAttribute("aria-labelledby");
    } else {
      canvas.setAttribute("role","tabpanel");
      canvas.setAttribute("aria-labelledby","dashPage"+pageOf(current));
    }
  }
  function configureFilter(current,old,suggestions) {
    editFilter(catalog(),current,def=>{
      values=values.filter(v=>!(old && matches(v,old) && (!matches(def,old) || def.mode!==old.mode)) &&
        !def.mappings?.some(m=>matches(m,v)));
      if(old && old.initial!==def.initial && !def.mode){
        values=values.filter(v=>!matches(v,def));
        if(def.initial!==undefined) values.push({source:def.source,column:def.column,value:def.initial});
      }
      refresh({filter:def});
    },old,suggestions);
  }

  function leave() {
    history.clear();
    pending=undefined;
    closeData();
    generation++;
    plots.clear();
    dragged=undefined;
    canvas.style.minHeight="";
    results=[];
    loaded=false;
    editing=false;
    root.hidden=true;
    head.inert=$("dashBody").inert=false;
    root.removeAttribute("aria-busy");
    for (const box of [head,pages,status,canvas,filters,panel]) box.replaceChildren();
  }
  function restore(saved,keepSelections=false) {
    leave();
    if (!keepSelections) values=defaults(saved?.items[saved.active]);
    state.boards=saved;
    selected=0;
  }
  function append(item) {
    const items=state.boards?.items || [];
    state.boards={items:[...items,item],active:items.length};
    pending=undefined;
    values=[];
    selected=0;
    editing=!item.widgets.length;
    enter();
  }
  async function receiveChart(existing,next){
    if(existing){
      // Preserve tab, bookmark and history identity.
      Object.assign(existing,next);
      if(existing!==board()) values=defaults(existing);
      state.boards.active=state.boards.items.indexOf(existing);
    }else{
      const items=state.boards?.items || [];
      state.boards={items:[...items,next],active:items.length};
      values=[];
    }
    dates.clear(board());
    selected=next.widgets.length-1;
    editing=true;
    changed(true);
    await enter();
    if(root.hidden || !editing || board()!==(existing || next) || !status.hidden) return;
    if(matchMedia("(max-width: 800px)").matches){
      card(selected)?.scrollIntoView({block:"start"});
      card(selected)?.querySelector(".tileEdit")?.focus({preventScroll:true});
    }else focusInspector();
  }
  function create(key) {
    const selected=state.catalog.find(t=>keyOf(t)===key);
    createBoard(dashboardTables(state.catalog),selected && dashboardKey(selected),names(),destination(),append);
  }
  async function open() {
    if (!board() && state.project.demo && state.tutorial?.every(v=>state.project.views.includes(v))) {
      const sample=keyOf(rideView);
      const existing=state.project.views.find(v=>keyOf(v)===sample);
      if (!existing) await install({...state.project,views:[...state.project.views,rideView]},
        {focus:sample,guidedSave:true,validate:true});
      if (table(sample) && (!existing || existing.sql===rideView.sql)) return append(rideBoard(table(sample)));
    }
    enter();
  }
  function choose(index) {
    state.boards.active=index;
    editing=false;
    pending=undefined;
    values=defaults(board());
    selected=0;
    show();
  }
  function manage() {
    const {items,active}=state.boards;
    manageBoard(board(),dashboardTables(state.catalog),names().filter((_,i)=>i!==active),()=>{
      renderHeader();
      renderFilters();
      checkpoint("Updated "+board().name);
      head.querySelector(".dashMore").focus();
    },async()=>{
      if (!await beforeDelete("Dashboard",board())) return;
      dismiss();
      const [removed]=items.splice(active,1);
      if(hasDatasetDraft(removed)) draftChanged();
      if (items.length) return choose(Math.min(active,items.length-1));
      restore();
      show();
    },()=>openVersions("Dashboard",board()));
  }
  function empty() {
    const tables=state.catalog;
    const box=node("div",null,"dashEmpty");
    box.append(node("h2",tables.length?"Create a dashboard":"Add data to get started"),
      info(tables.length?"Choose a table or view to build interactive charts, counters, and tables.":
        "Import a local file to use as your first dashboard dataset."));
    if (tables.length) {
      for (const t of tables) {
        const key=keyOf(t),kind=relationKind(t)==="table"?"Table":"View";
        const row=node("div",null,"dashRow");
        const start=button("Create dashboard",()=>create(key));
        start.setAttribute("aria-description",kind+" "+key);
        row.append(node("strong",key),node("span",kind+" · "+t.columns.length+(t.columns.length===1?" column":" columns")),start);
        box.append(row);
      }
    } else box.append(button("Import files",()=>importFiles(),"dashPrimary"));
    canvas.replaceChildren(box);
    box.querySelector("button").focus();
  }
  function storeExport(settings) {
    const current=board();
    if (settings) {
      const workspace=snapshot();
      const items=workspace.boards.items.map(b=>b===current?{...b,exportSettings:settings}:b);
      // Run history is expendable when saving a project close to the size limit.
      const {jobs}=state.project;
      const candidate=recipe({...state.project,jobs:jobs && {...jobs,runs:[]}},state.catalog,{...workspace,boards:{...workspace.boards,items}});
      if (new Blob([JSON.stringify(candidate,null,2)]).size>maxProjectBytes)
        throw Error("These settings would exceed the 2 MB project limit. Try fewer linked groups or shorter labels.");
      current.exportSettings=settings;
    } else delete current.exportSettings;
    renderHeader();
  }
  function canLeaveFilters(){
    if(!pending) return true;
    modal("Pending dashboard filters",info("Apply or cancel the filter changes on "+board().name+" before switching editors."));
    action("Return to filters",()=>{dismiss();filters.querySelector(".dvApply button")?.focus();},"accent");
    return false;
  }

  function openDraft(target){
    const active=state.boards?.items.indexOf(target) ?? -1;
    if(active<0 || !hasDatasetDraft(target) || !canLeaveFilters()) return;
    if(dates.active(target)){
      dates.clear(target);
      if(target===board()) loaded=false;
    }
    // Keep a preview and its Apply action when returning to the same form.
    // A hidden or different board has no fresh canvas. Defer its queries
    // until the user chooses Canvas, Done or applies a dataset.
    if(target!==board() || root.hidden || (dataPane.hidden && !loaded)){
      leave();
      if(target!==board()){
        state.boards.active=active;
        values=defaults(target);
        selected=0;
      }
      editing=true;
      enter(true);
      status.hidden=true;
    }else if(!editing){
      editing=true;
      redraw();
    }
    openData();
    dataPane.querySelector("textarea")?.focus();
  }

  function checkBoard(current,next){
    validateBoards({active:0,items:[next]},state.catalog);
    const workspace=snapshot(),items=state.boards.items.map(b=>b===current?next:b);
    const {jobs}=state.project;
    const candidate=recipe({...state.project,jobs:jobs && {...jobs,runs:[]}},state.catalog,
      {...workspace,boards:{...state.boards,items}});
    if(new Blob([JSON.stringify(candidate,null,2)]).size>maxProjectBytes)
      throw Error("The project would exceed 2 MB. Shorten the dataset SQL, filters or other drafts.");
  }
  function openData(){
    const current=board();
    if(!dataPane.hidden) return;
    dataPane.hidden=false;
    $("dashBody").hidden=true;
    renderHeader();
    function calculations(applied,preferred){
      // A brand new field cannot affect an existing approved chart.
      function warning(previous){
        if(!previous) return "";
        const source=previous.source;
        return current.exportSettings?.widgets.some(({index})=>current.widgets[index].source===source)
          ? "This source is in a saved export. Clear its settings and review the results before sharing again." : "";
      }
      editCalculations(current,dashboardTables(state.catalog,current),(list,previous,item)=>{
        const next={...current,calculations:list};
        if(!list?.length) delete next.calculations;
        const reset=warning(previous,item);
        if(reset) delete next.exportSettings;
        checkBoard(current,next);
        if(reset) delete current.exportSettings;
        if(next.calculations) current.calculations=list;
        else delete current.calculations;
        history.clear();
        // Keep any dataset draft. Canvas and Done both refresh before display.
        loaded=false;
        changed(true);
        dismiss();
        applied(previous,item);
      },warning,preferred);
    }
    editDatasets(dataPane,current,state.catalog,{runBatch,stop,draftChanged,calculations,preferred:current.widgets[selected]?.source,apply(datasets,resetExport){
      const next={...current,datasets};
      if(resetExport) delete next.exportSettings;
      if(!datasets.length) delete next.datasets;
      checkBoard(current,next);
      if(resetExport) delete current.exportSettings;
      if(datasets.length) current.datasets=datasets;else delete current.datasets;
      closeData();changed(true);refresh();
    }});
  }

  function renderHeader() {
    updateTabs();
    const current=board();
    const title=select(names().map((name,i)=>[i,name]),state.boards.active);
    title.setAttribute("aria-label","Dashboard");
    title.className="dashName";
    title.onchange=()=>choose(Number(title.value));
    const settings=iconButton("Dashboard settings",manage,"M3 10h1m5.5 0h1M16 10h1","dashMore");
    const mode=node("div",null,"dvMode");
    const canvasTab=button("Canvas",()=>{
      if(dataPane.hidden) return;
      closeData();
      if(!loaded) return refresh();
      renderHeader();
      head.querySelector(".dvMode button").focus();
    });
    const dataTab=button("Data",openData);
    canvasTab.setAttribute("aria-pressed",String(dataPane.hidden));
    dataTab.setAttribute("aria-pressed",String(!dataPane.hidden));
    mode.append(canvasTab,dataTab);
    const tools=node("div",null,"dashRow dashTools");
    const toggle=button(editing?"Done":"Edit",()=>{
      const deferred=!dataPane.hidden && !loaded;
      closeData();
      editing=!editing;
      history.clear();
      if(!editing) checkpoint("Edited "+current.name);
      if(deferred) return refresh();
      renderHeader();
      redraw();
      $("dashEdit").focus({preventScroll:true});
    },"dashPrimary");
    toggle.id="dashEdit";
    toggle.disabled=settings.disabled=!!pending || dates.active(current);
    if(dates.active(current)) toggle.title=settings.title="Reset date views before editing.";
    if (editing && dataPane.hidden) {
      const add=button("Add visualization",()=>addWidget(catalog(),current,item=>{
        if (pageOf(current)) item.page=current.page;
        selected=current.widgets.push(item)-1;
        refresh({reveal:true});
      }),"dashAdd");
      const filter=button("Add filter",()=>configureFilter(current),"dashAdd");
      add.disabled=current.widgets.length>=16;
      filter.disabled=current.filters.length>=4 || !current.widgets.some(w=>w.kind!=="text");
      add.id="dashAddWidget";
      tools.append(historyButtons(),add,filter);
    } else if(!editing) {
      const share=button("Export HTML",()=>exportDashboard({
        board:current,results,values:selections(),table,queryBatch,stop,storeExport,saveProject,qualityIssues,openQuality,
        refreshWarning:state.refreshWarning
      }));
      share.id="dashExport";
      share.disabled=!loaded || !!pending || dates.active(current) || !!parameters.active(current) || hasDatasetDraft(current);
      if (current.exportSettings) {
        share.className="hasExport";
        share.title="Review saved export · "+current.exportSettings.title;
      }
      if(dates.active(current)) share.title="Reset date views to export.";
      else if(parameters.active(current)) share.title="Reset temporary parameters to export.";
      else if(hasDatasetDraft(current)) share.title="Apply or discard dataset edits to export.";
      tools.append(button("New dashboard",()=>create(catalogKey(current.source)),"dashAdd"),share);
    }
    tools.append(toggle);
    for (const b of tools.querySelectorAll(".dashAdd")) b.setAttribute("aria-label",b.textContent);
    const row=node("div",null,"dashRow dashTitle");
    row.append(title,settings);
    head.replaceChildren(row,...(editing?[mode]:[]),tools);
    if(dataPane.hidden && hasDatasetDraft(current))
      head.append(node("small","Unapplied dataset draft · "+(editing?"Data":"Edit → Data")+" to resume in this tab","dvDraft"));
    root.classList.toggle("dashEditing",editing);
    syncHistory();
  }

  function displayChoices(next,focus){
    if(!staged()){
      values=next;
      return refresh(focus);
    }
    pending=filterChanges(values,next).length?next:undefined;
    renderHeader();
    renderFilters();
    // A mark stays interactive on the last applied chart until Apply.
    if(focus.mark && document.activeElement!==document.body) return;
    focusFilter(focus.filter);
  }
  function focusFilter(filter,preventScroll=false){
    const i=filter?board().filters.filter(visibleFilter).findIndex(f=>matches(f,filter)):-1;
    const pick=filters.querySelectorAll(".dashChoice :is(select,.dvPickerButton)")[i];
    const target=pick || filters.querySelector(".dashChoice :is(select,.dvPickerButton):enabled,.dashChip,.dvApply button:enabled") || $("dashEdit");
    target.focus({preventScroll});
  }
  function setFilter(def,value,mark) {
    def=control(def) || def;
    const old=draftValues().find(f=>matches(f,def));
    if(mark && def.mode==="multi"){
      const items=new Set(old?.value || []);
      if(!items.delete(value)) items.add(value);
      value=items.size?[...items]:undefined;
    }else if(mark && def.mode==="range"){
      const day=value?.slice(0,10);
      value=old && old.value.from===day && old.value.to===day?undefined:{from:day,to:day};
    }
    if(value!==undefined){
      try {value=readChoice(value,def.mode || "single");}
      catch(e){
        renderFilters();
        modal("Check filter",info(e.message));
        action("Done",()=>{dismiss();focusFilter(def);});
        return;
      }
    }
    const next=draftValues().filter(f=>!matches(f,def));
    if (value!==undefined && !(mark && old?.value===value))
      next.push({source:def.source,column:def.column,value});
    displayChoices(next,{filter:def,mark});
  }
  const visibleFilter=def=>def.page===undefined || def.page===pageOf(board());
  function filterChoice(def,answer) {
    const old=draftValues().find(f=>matches(f,def));
    const choices=answer?.rows?.map(([value])=>value) || [];
    const outside=old && def.mode!=="range" && answer?.rows &&
      (def.mode==="multi"?old.value:[old.value]).some(v=>!choices.includes(v));
    if (!def.mode && old && !choices.includes(old.value)) choices.unshift(old.value);
    const pick=def.mode?advancedPicker(board(),def,old,answer,editing,value=>setFilter(def,value)):select([["","All"],...choices.map((v,i)=>[i,category(v)])],
      old?choices.indexOf(old.value):"");
    if (!def.mode && answer?.more) pick.add(new Option("Enter exact value…","other"));
    pick.onchange=()=>{
      if (pick.value==="other") {
        pick.value=old?choices.indexOf(old.value):"";
        const input=textbox("");
        input.maxLength=4096;
        modal("Filter "+def.column,field("Exact value",input),info("The picker lists the first 200 values."));
        action(staged()?"Done":"Apply",()=>{dismiss();setFilter(def,input.value);},"accent");
        input.focus();
      } else setFilter(def,pick.value===""?undefined:choices[Number(pick.value)]);
    };
    const wrap=node("div",null,"dashChoice");
    const targets=filterTargets(board(),def);
    const used=targets?targets.length>0:board().widgets.some(w=>w.kind!=="text" && bindings(def).some(b=>w.source===b.source));
    const multi=!def.mappings && board().widgets.some(w=>w.kind!=="text" && w.source!==def.source);
    const title=(multi?dashboardLabel(def.source)+" · ":"")+labelOf(def.column)+(used?"":" (unused)");
    pick.disabled=!used;
    wrap.append(field(title,pick));
    const context=answer?.related?" · Choices reflect other applied filters":"";
    wrap.title=scopeText(board(),def)+context+(answer?.more?" · First 200 choices":"");
    pick.setAttribute("aria-description",wrap.title);
    const empty=answer?.related && answer.rows?.length===0;
    if(used && (outside || empty)){
      const label=!outside?"No matching values":answer.more?"Outside suggestions":answer.related?
        (def.mode?"Some choices don’t match":"No match with filters"):def.mode?"Some values missing":"Value missing";
      const warning=node("small",label,"dvMissing");
      warning.title=(outside?"Selection retained. ":"")+(answer.more?"Only the first 200 choices are shown.":
        answer.related?"Check the other applied filters or clear this selection.":"Choose a replacement or clear this filter.");
      pick.setAttribute("aria-description",wrap.title+". "+warning.title);
      wrap.append(warning);
    }
    if(pending && filterChanges(values,pending).some(({before,after})=>matches(before || after,def)))
      wrap.classList.add("dvChanged");
    if (answer?.error) wrap.append(node("span",answer.error,"warning"));
    if (targets) {
      const n=targets.length;
      const label=def.page===undefined?n+(n===1?" widget":" widgets"):"Page · "+n;
      const scope=node("small",label,"dashScoped");
      scope.title=n?"Applies to "+targets.map(i=>board().widgets[i].title).join(", "):"No matching visualizations on this page";
      scope.title+=context;
      wrap.firstChild.before(scope);
      wrap.classList.add("scoped");
    }else if(def.mappings){
      wrap.prepend(node("small",bindings(def).length+" datasets","dashScoped"));
      wrap.classList.add("scoped");
    }
    if (editing && (used || def.page!==undefined)) wrap.append(iconButton("Edit filter "+title,()=>configureFilter(board(),def,choices),
      "M3 5h5m4 0h5M3 15h9m4 0h1M10 3a2 2 0 1 0 0 4 2 2 0 1 0 0-4M14 13a2 2 0 1 0 0 4 2 2 0 1 0 0-4","dashScopeButton"));
    if (editing) wrap.append(button("×",()=>{
      board().filters=board().filters.filter(f=>f!==def);
      setFilter(def,undefined);
    },"dashRemove"));
    if (editing) wrap.lastChild.setAttribute("aria-label","Remove filter "+def.column);
    return wrap;
  }
  // Read the same live results as Catalog. One source can feed several
  // charts, and the author's export can select a different set of charts.
  const qualityIssues=widgets=>qualityScope(state,widgets.filter(w=>w.kind!=="text")
    .flatMap(w=>inputsOf(board(),w.source).map(source=>({source}))));
  function renderFilters() {
    const current=board();
    filters.replaceChildren(...current.filters.flatMap((f,i)=>visibleFilter(f)?[filterChoice(f,results[i])]:[]));
    const inputs=current.datasets?.filter(d=>d.parameters) || [];
    for(const d of inputs){
      const choice=parameters.control(d,inputs.length>1,()=>refresh({parameter:d.name}));
      const pick=choice.querySelector("button");
      pick.dataset.parameter=d.name;
      if(pending){
        pick.disabled=true;
        pick.title="Apply or cancel field filters first.";
      }
      filters.append(choice);
    }
    if(parameters.active(current)){
      const reset=button("Reset parameters",()=>{
        parameters.reset(current);
        refresh({parameter:inputs[0].name});
      },"linkAction");
      reset.disabled=!!pending;
      const note=node("div",null,"dashRow dashScopeNote");
      note.append(node("span","Temporary values · Reset to export"),reset);
      filters.append(note);
    }
    const authored=defaults(current),draft=draftValues();
    if(staged() && (current.filters.length || values.length || pending)){
      const bar=applyBar(current,filterChanges(values,draft),()=>{
        if(!pending) return;
        values=pending;
        pending=undefined;
        refresh({reset:true});
      },()=>displayChoices(values,{reset:true}));
      filters.append(bar);
    }
    if(values.length || draft.length || authored.length){
      const strip=node("div",null,"dashRow dvActive");
      strip.setAttribute("role","group");
      strip.setAttribute("aria-label","Active filters");
      if(pending) strip.append(node("small",values.length?"Applied":"Applied · All"));
      for (const value of values) {
        const def=control(value) || value;
        strip.append(activeChip(current,def,value.value,()=>setFilter(def,undefined)));
      }
      if(draft.length)
        strip.append(button(authored.length || staged()?"Clear all":"Reset filters",()=>displayChoices([],{reset:true}),"linkAction"));
      if(authored.length && filterChanges(authored,draft).length)
        strip.append(button("Reset to defaults",()=>displayChoices(authored,{reset:true}),"linkAction"));
      filters.append(strip);
    }
    if(dates.active(current)) filters.append(dates.strip(current,!!pending,w=>refresh({date:{index:current.widgets.indexOf(w)}})));
    syncDateControls();
    const sources=new Set(current.widgets.map(w=>w.source));
    const visible=onPage(current).filter(i=>current.widgets[i].kind!=="text");
    if (values.length && visible.length && !visible.some(i=>usedFilters(i).length))
      filters.prepend(node("small","Active filters do not apply to this page.","dashScopeNote"));
    const {issues,summary}=qualityIssues(visible.map(i=>current.widgets[i]));
    for (const {table,target,label,failed} of issues) {
      const text=(sources.size>1 || !sources.has(table)?table+" · ":"")+label+" · View quality";
      const review=button(text,()=>openQuality(table,target.column,target.type),"dashQuality");
      review.title="View quality for "+table+" · "+summary;
      review.setAttribute("aria-description",summary);
      review.classList.toggle("failed",failed);
      filters.append(review);
    }
    if (summary && !issues.length) {
      const status=node("small",summary.split(" · ")[0],"dashQualityStatus");
      status.title=summary;
      status.setAttribute("aria-description",summary);
      filters.append(status);
    }
    if (sources.size<=1) {
      const source=[...sources][0] || current.source;
      const about=node("span",dashboardLabel(source),"dashSource");
      about.title=source.startsWith("dataset.")?"Dashboard dataset":relationKind(table(source))==="table"?"File table":"Saved view";
      filters.append(about);
    }
  }

  function inspect(index) {
    const w=board().widgets[index],result=results[board().filters.length+index];
    if (!result?.sql) return modal(w.title,info(result?.error || "Load the dashboard to inspect data."));
    const {sql,materialization}=result;
    const content=node("div",null,"dashDetails");
    const rowCount=n=>n.toLocaleString()+(n===1?" row":" rows");
    let source=dashboardLabel(w.source);
    if (result.error) source+=" · "+result.error;
    else if (materialization?.mode==="live") source+=w.source.startsWith("dataset.")?" · Dashboard query":" · Live "+relationKind(table(w.source));
    else if (materialization) {
      const {mode,rows}=materialization;
      source+=" · "+(mode==="built"?"Built":"Reused")+" in memory · "+rowCount(rows)+" before dashboard filters";
    }
    content.append(info(source),node("pre",sql,"readout"));
    if (result.rows) content.append(info("Query result · "+(result.more?"First 200 rows":rowCount(result.rows.length))),
      grid(result.fields,result.rows,result.types));
    if (w.fixedFilter || usedFilters(index).length)
      content.append(info("Edit SQL copies the selected filter values into a draft. Saved projects include drafts."));
    if(result.parameters) content.append(info("Edit SQL copies parameter names and types. Enter values in the editor."));
    modal(w.title,content);
    if (sql) action("Edit SQL",()=>{
      dismiss();
      const definitions=result.parameters?.map(({name,type})=>({name,type}));
      openQuery({title:w.title,sql,target:inputsOf(board(),w.source)[0],layer:"gold",parameters:definitions},false,!!definitions);
    },"accent");
  }
  function tile(w,index) {
    const result=results[board().filters.length+index];
    const card=node("article",null,"dashCard span-"+w.width+" tone-"+w.color);
    card.dataset.widget=index;
    const heading=node("div",null,"dashRow dashHeading");
    const title=node("h3",w.title);
    const tool=iconButton("Inspect data and SQL for "+w.title,()=>inspect(index),
      "M7 6l-4 4 4 4m6-8 4 4-4 4m-2-10L9 16","dashInspect");
    heading.append(title);
    const applied=w.kind==="text"?[]:usedFilters(index);
    const ignored=w.kind==="text"?[]:selections().filter(f=>f.source===w.source && f.targets && !f.targets.includes(index) &&
      control(f)?.page===undefined);
    if (w.fixedFilter || applied.length || ignored.length) {
      const details=[...applied.map(f=>labelOf(f.column)+" = "+choiceText(f.value)),
        ...ignored.map(f=>"Ignores "+labelOf(f.column))];
      if(w.fixedFilter) details.unshift("Widget filter · "+labelOf(w.fixedFilter.column)+" = "+choiceText(w.fixedFilter.value));
      const badge=iconButton("Filters for "+w.title,()=>{
        const lines=details.map(text=>node("p",text,"dashFilterLine"));
        modal("Filters for "+w.title,...lines);
        action("Done",dismiss,"accent");
      },"M2.5 4h15L12 10v5l-4 2v-7z","dashIndicator");
      badge.title=details.join(" · ");
      badge.setAttribute("aria-description",badge.title);
      if(w.fixedFilter) badge.append("Widget"+(applied.length?" + "+applied.length:""));
      else if (applied.length) badge.append(String(applied.length));
      else {
        badge.classList.add("dashFixed");
        badge.append("Fixed");
      }
      heading.append(badge);
    }
    const calendar=dateAxis(w,table(w.source));
    const drill=!editing && calendar && dates.controls(w,heading,()=>!!pending,label=>refresh({date:{index,label}}));
    heading.append(tool);
    card.append(heading);
    if (editing) {
      card.classList.toggle("selected",index===selected);
      const handle=node("span","⠿","dashGrip");
      handle.title="Drag to reorder";
      handle.setAttribute("aria-hidden","true");
      handle.draggable=true;
      handle.ondragstart=e=>{
        dragged=index;
        e.dataTransfer.effectAllowed="move";
        e.dataTransfer.setData("text/plain",String(index+1));
      };
      handle.ondragend=()=>{dragged=undefined;};
      heading.prepend(handle);
      card.ondragover=e=>{
        if (dragged===undefined) return;
        e.preventDefault();
        card.classList.toggle("dropTarget",dragged!==index);
      };
      card.ondragleave=()=>card.classList.remove("dropTarget");
      card.ondrop=e=>{
        if (dragged===undefined) return;
        e.preventDefault();
        layout({type:"move",index:dragged,to:index});
        dragged=undefined;
      };
      card.append(resizeGrip(w,canvas,to=>layout({type:"width",index,to})));
      const edit=button("Edit",()=>selectTile(index),"tileEdit");
      edit.setAttribute("aria-label","Edit "+w.title);
      const order=onPage(board());
      edit.setAttribute("aria-description","Widget "+(order.indexOf(index)+1)+" of "+order.length);
      heading.insertBefore(edit,tool);
      card.onclick=e=>{
        if (!e.target.closest("button")) selectTile(index);
      };
    }
    if(w.kind==="text"){
      tool.hidden=true;
      card.append(renderExtra(w));
      return card;
    }
    if (!result || result.error) {
      card.append(info(result?.error || "Waiting for data"));
      tool.disabled=!result?.sql;
      return card;
    }
    const rows=result.rows.slice(0,w.limit);
    const clipped=result.more || result.rows.length>w.limit;
    const parts=[];
    if (w.kind==="counter") {
      const value=rows[0]?.[0]??null;
      const amount=node("strong",displayValue(value,w.format),"dashNumber");
      amount.title=value===null?"No value":String(value);
      card.append(amount);
      parts.push(value===null?"No value":describeMetric(w));
    } else if (!rows.length) {
      card.append(info("No matching rows"));
      parts.push(dates.active(board())?"Clear the period or adjust filters":"Adjust filters or check the source");
    } else if (w.kind==="scatter" || w.kind==="pivot"){
      card.append(renderExtra(w,rows,clipped,plots));
      if(editing || board().widgets.some(item=>item.source!==w.source)) card.append(node("small",dashboardLabel(w.source),"dashFoot"));
      return card;
    } else if (w.kind==="table") {
      card.append(grid(result.fields,rows,result.types));
      parts.push((clipped?"First ":"")+rows.length+(rows.length===1?" row":" rows"));
      if (table(w.source).columns.length>150) parts.push("First 150 columns");
    } else {
      if (w.sort==="recent") rows.reverse();
      const choice=usedFilters(index).find(f=>f.column===w.group);
      const selectedIndices=choice?rows.flatMap(([v],i)=>contains(choice.value,v)?[i]:[]):[];
      const chart={...w,calendar,selected:selectedIndices[0]??-1,selectedIndices,pointAction:()=>editing?"Edit "+w.title:"Filter "+dashboardLabel(w.source)+" by "+w.group};
      const linked=control({source:w.source,column:w.group});
      if(!editing && linked?.page!==undefined && linked.page!==pageOf(w)){
        chart.pointAction=()=>"";
        chart.inactive="Filter on "+board().pages[linked.page]+" only";
      }
      if(drill){
        chart.pointAction=i=>drill.canDrill(rows[i][0])?drill.hint:"";
        chart.periodMenu=drill.menu;
        chart.inactive="No finer date level";
        chart.selected=-1;
        chart.selectedIndices=[];
        card.append(plots.chart(chart,rows,drill.down));
        if(rows.some(([label])=>drill.canDrill(label))) parts.push(drill.hint);
      }else card.append(plots.chart(chart,rows,(value,_,keyboard)=>editing?selectTile(index):
        setFilter({source:w.source,column:w.group},value,{index,value,keyboard})));
      parts.push(describeMetric(w)+" by "+w.group.replaceAll("_"," "));
      if (clipped) parts.push((w.sort==="recent"?"Last ":w.sort==="value"?"Top ":"First ")+rows.length+" groups");
    }
    if (parts[0]===w.title) parts.shift();
    if (editing || board().widgets.some(item=>item.source!==w.source)) parts.push(dashboardLabel(w.source));
    if (!parts.length && w.kind!=="counter") parts.push("Select a mark to filter");
    if (!parts.length) parts.push(dashboardLabel(w.source));
    card.append(node("small",parts.join(" · "),"dashFoot"));
    return card;
  }
  function syncDateControls(){
    for(const time of canvas.querySelectorAll(".dvTime")){
      const tile=time.closest(".dashCard"),up=tile.querySelector(".dvUp");
      time.disabled=!!pending;
      if(up) up.disabled=!!pending;
      const plot=tile.querySelector(".dashPlot");
      if(plot && time.value) plot.inert=!!pending;
    }
  }
  function renderTiles() {
    plots.clear();
    const {widgets}=board();
    const indices=onPage(board());
    canvas.replaceChildren(...indices.map(index=>tile(widgets[index],index)));
    syncDateControls();
    if (!indices.length) {
      const box=node("div",null,"dashPageEmpty");
      box.append(node("strong","No visualizations on this page"),
        info(editing?"Choose Add visualization or move a chart here from another page.":"Choose Edit to add a visualization."));
      canvas.append(box);
    }
  }
  function selectTile(index) {
    selected=index;
    Array.from(canvas.children).forEach(item=>item.classList.toggle("selected",Number(item.dataset.widget)===selected));
    renderPanel();
    focusInspector();
  }
  function focusInspector() {
    if (matchMedia("(max-width: 800px)").matches) {
      panel.querySelector("h3")?.focus({preventScroll:true});
      panel.scrollIntoView({block:"start"});
    } else {
      card(selected)?.scrollIntoView({block:"nearest"});
      panel.scrollTop=0;
      panel.querySelector("input")?.focus({preventScroll:true});
    }
  }
  // A layout change keeps the matching result with its widget. Avoid
  // rescanning source tables or rerunning volatile SQL for a resize.
  function replaceWidgets(current,widgets) {
    const settings=remapExport(current,widgets);
    if (settings) current.exportSettings=settings;
    else delete current.exportSettings;
    values=remapControls(current,widgets,values);
    current.widgets=widgets;
  }
  function historyButtons(local=false) {
    const group=node("div",null,"layoutHistory"+(local?" layoutLocal":""));
    for (const name of ["Undo","Redo"]) {
      const redo=name==="Redo",command=name.toLowerCase();
      const key=(redo?"Shift+":"")+"Z";
      const control=iconButton(name+(local?" layout":""),()=>layout(command),"M8 4 3 9l5 5M3 9h9a5 5 0 0 1 5 5v2");
      control.dataset.layout=command;
      if (!local) control.id="dash"+name;
      control.setAttribute("aria-keyshortcuts","Control+"+key+" Meta+"+key);
      group.append(control);
    }
    return group;
  }
  function syncHistory() {
    for (const b of root.querySelectorAll("[data-layout]")) {
      const command=b.dataset.layout,label=history[command+"Label"];
      b.disabled=!label;
      b.title=(command==="undo"?"Undo":"Redo")+(label?" · "+label:"")+" (Ctrl/⌘+"+(command==="redo"?"Shift+":"")+"Z)";
    }
    const add=head.querySelector("#dashAddWidget");
    if(add) add.disabled=board().widgets.length>=16;
  }
  function clearHistory(){
    history.clear();
    syncHistory();
  }
  root.addEventListener("keydown",e=>{
    if (!editing || !dataPane.hidden || head.inert || e.defaultPrevented || e.isComposing ||
        e.altKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase()!=="z" ||
        e.target.isContentEditable || e.target.closest("input,textarea,#dashFilters,#dashPages") ||
        $("dialog").open || !$("homePanel").hidden) return;
    const command=e.shiftKey?"redo":"undo";
    if (!history[command+"Label"]) return;
    e.preventDefault();
    layout(command);
  });
  function layout(action,widthField) {
    const type=typeof action==="string"?history[action+"Type"]:action.type;
    const index=typeof action==="string"?history[action](board(),results):history.apply(board(),results,action);
    if(index===undefined) return;
    selected=index;
    if(type==="page" && board().filters.some(f=>f.page!==undefined))
      return refresh({moved:true});
    if (widthField) {
      // Keep the native select and its focus through keyboard changes.
      renderTiles();
      changed();
      syncHistory();
      return;
    }
    redraw();
    const target=card(index);
    target.querySelector(".tileEdit").focus({preventScroll:true});
    target.scrollIntoView({block:"nearest"});
  }
  function renderPanel() {
    panel.hidden=!editing;
    if (!editing) return panel.replaceChildren();
    const current=board();
    const {widgets}=current;
    inspector(current,selected,catalog(),{
      card,layout,
      filterWidget:()=>{
        const index=selected,item=widgets[index],source=table(item.source);
        widgetFilter(item,source,async column=>{
          const sql=dashboardRead(source,optionsSQL(source,column,true));
          return (await queryBatch([sql])).get(sql);
        },exportChangeNote(current,index),fixed=>{
          const prior=item.fixedFilter;
          if(fixed && prior && fixed.column===prior.column &&
              !filterChanges([prior],[fixed]).length) return dismiss();
          const replacement={...item};
          if(fixed) replacement.fixedFilter=fixed;
          else delete replacement.fixedFilter;
          const nextWidgets=widgets.slice();
          nextWidgets[index]=replacement;
          const exportSettings=remapExport(current,nextWidgets);
          checkBoard(current,{...current,widgets:nextWidgets,exportSettings});
          current.exportSettings=exportSettings;
          widgets[index]=replacement;
          dismiss();
          clearHistory();
          changed(true);
          refresh({setting:"fixedFilter"});
        });
      },
      update:setting=>{
        clearHistory();
        if (setting==="title") {
          // Keep the heading, chart labels and accessible actions in
          // sync without rerunning queries or replacing the inspector.
          const previous=card(selected);
          plots.remove(previous.querySelector(".dashPlot"));
          previous.replaceWith(tile(widgets[selected],selected));
          if (current.filters.some(f=>filterTargets(current,f)?.includes(selected))) renderFilters();
          return;
        }
        if (setting==="source" || setting==="kind") values=remapControls(current,widgets,values);
        if (["limit","color"].includes(setting)) renderTiles();
        else refresh({setting});
      },
      remove:()=>{
        const impact=exportChangeNote(current,selected);
        modal("Remove visualization?",info(widgets[selected].title),...(impact?[info(impact)]:[]));
        action("Remove",()=>{
          dismiss();
          replaceWidgets(current,widgets.filter((_,i)=>i!==selected));
          selected=onPage(current).filter(i=>i<selected).at(-1) ?? onPage(current)[0] ?? -1;
          refresh({removed:true});
        },"accent");
      },
      inspect:()=>inspect(selected)
    });
    panel.querySelector(".layoutActions")?.after(historyButtons(true));
    syncHistory();
  }
  async function refresh({setting,date,parameter,filter,reveal,pageFocus,mark,reset,removed,moved}={}) {
    if(!moved) history.clear();
    const token=++generation;
    loaded=false;
    const current=board();
    if (!onPage(current).includes(selected)) selected=onPage(current)[0] ?? -1;
    const jobs=[];
    const applied=selections();
    const plans=[...current.filters,...current.widgets].map((item,i)=>{
      if(item.kind==="text" || item.mode==="range") return {};
      try {
        if(!item.kind){
          let related=false;
          const options=bindings(item).flatMap(f=>{
            const source=table(f.source);
            const scopes=choiceScopes(current,item,f,applied);
            if(scopes===null) return [];
            if(scopes.length) related=true;
            return [dashboardRead(source,optionsSQL(source,f.column,true,scopes))];
          });
          jobs.push(...options);
          return {options,related};
        }
        const source=table(item.source);
        const sql=dashboardSQL(source,item,usedFilters(i-current.filters.length),dates.level(item));
        const request=dashboardRead(source,sql);
        jobs.push(request);
        return {request};
      } catch(e) {return {error:e.message};}
    });
    plots.clear();
    results=[];
    canvas.style.minHeight=canvas.offsetHeight+"px";
    canvas.replaceChildren();
    status.replaceChildren("Updating dashboard… ",button("Stop",stop));
    status.hidden=false;
    root.setAttribute("aria-busy","true");
    head.inert=$("dashBody").inert=true;
    // Keep Tab one step from Stop while the rest of the dashboard is inert.
    status.focus({preventScroll:true});
    try {
      if(current.datasets?.length){
        await runBatch((_,closed,worker)=>bindDatasets({items:[effective(current)]},msg=>worker.request(msg)),"Checking dashboard datasets…");
        if(generation!==token) return;
      }
      const data=await queryBatch(jobs);
      if (generation!==token) return;
      results=plans.map(item=>{
        if(!item.options){
          const {request}=item;
          if(!request) return item;
          return {...(typeof request==="string"?{sql:request}:request),...data.get(request)};
        }
        const answers=item.options.map(sql=>data.get(sql));
        const error=answers.find(a=>a.error);
        if(error) return error;
        const choices=new Set(answers.flatMap(a=>a.rows.map(([v])=>v)));
        const missing=choices.delete(null);
        const rows=[...choices].slice(0,200).map(v=>[v]);
        if(missing) rows.push([null]);
        return {rows,related:item.related,more:choices.size>200 || answers.some(a=>a.more)};
      });
      loaded=true;
      status.hidden=true;
      renderHeader();
      renderPages();
      renderFilters();
      renderTiles();
      renderPanel();
    } catch(e) {
      if (generation!==token) return;
      status.replaceChildren(e.message+" ",button("Retry",()=>refresh()));
      status.hidden=false;
      // Keep the designer usable even when the same expensive widget
      // would time out again on Retry. Never leave the old numbers visible.
      results=plans.map(plan=>({...plan,error:"Data unavailable"}));
      renderHeader();
      renderPages();
      renderFilters();
      renderTiles();
      renderPanel();
    } finally {
      if (generation===token) {
        canvas.style.minHeight="";
        head.inert=$("dashBody").inert=false;
        root.removeAttribute("aria-busy");
      }
    }
    if (generation!==token) return;
    // A user can move elsewhere while waiting, including back to Catalog.
    if (document.activeElement!==document.body && !status.contains(document.activeElement)) return;
    if (!status.hidden) return status.querySelector("button").focus();
    if (setting) panel.querySelector('[data-setting="'+setting+'"]')?.focus({preventScroll:true});
    if (mark?.keyboard && plots.focus(card(mark.index)?.querySelector(".dashPlot"),mark.value)) return;
    if(date){
      const target=card(date.index) || canvas.querySelector(".dashCard:has(.dvTime)");
      if(date.label && plots.focus(target?.querySelector(".dashPlot"),date.label)) return;
      (target?.querySelector(".dvUp,.dvTime") || $("dashEdit")).focus({preventScroll:true});
    }
    if (parameter) filters.querySelector('[data-parameter="'+parameter+'"]')?.focus();
    if (filter || reset) focusFilter(filter,!!mark && !mark.keyboard);
    if (removed || moved) (card(selected)?.querySelector(".tileEdit") || head.querySelector(".dashAdd")).focus();
    if (reveal) focusInspector();
    if (pageFocus) pages.querySelector("[aria-selected=true]")?.focus();
    if (document.activeElement===document.body || status.contains(document.activeElement))
      head.querySelector(editing && !current.widgets.length?".dashAdd":".dashName").focus();
  }
  function show(deferred=false) {
    pending=undefined;
    closeData();
    updateTabs();
    root.hidden=false;
    root.classList.toggle("dashEditing",editing);
    panel.hidden=!editing;
    status.hidden=true;
    if (!board()) return empty();
    if (deferred) {
      status.replaceChildren(board().name+" ",button("Load dashboard",()=>refresh(),"dashPrimary"));
      status.hidden=false;
      status.querySelector("button").focus();
      return;
    }
    return refresh();
  }
  return {open,openDraft,canLeaveFilters,create,restore,show,leave,card,reveal,receiveChart};
}
