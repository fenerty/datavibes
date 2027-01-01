import {calculatedMeasures} from "./dashboard-calculations.js";
import {relationKind} from "./schemas.js";
import {dashboardLabel} from "./dashboard-source.js";
import { equalName } from "./workspace.js";
import {bindings} from "./dashboard-data.js";
import {dateField,readChoice} from "./dashboard-choices.js";
import { $, action, button, dismiss, field, modal, node, select, textbox } from "./ui.js";
import { caption, colors, dateType, formats, kinds, kindsFor, labelOf, operations, suggested, widget } from "./dashboard-presets.js";
import { category } from "./dashboard-chart.js";
import {shortChoice,choiceText} from "./dashboard-controls.js";
import { numeric } from "./dashboard-sql.js";
import { exportChangeNote, remapExport } from "./export-bindings.js";
import { keyOf } from "./project.js";
import { onPage,pageNames,pageOf } from "./dashboard-layout.js";

const options=columns=>columns.map(([name])=>[name,name]);
const sources=catalog=>catalog.map(t=>[keyOf(t),dashboardLabel(keyOf(t))]);
const rows=[["","Count rows"]];
export const dashboardName=(title,names)=>{
  const name=title.trim();
  if (!name || name.length>80 || /[\x00-\x1f\x7f]/.test(name)) throw Error("Enter a dashboard name up to 80 characters.");
  if (names.some(n=>equalName(n,name))) throw Error("Choose a different dashboard name.");
  return name;
};

export function createBoard(catalog,preferred,names,destination,save) {
  const choices=catalog.map(t=>[keyOf(t),dashboardLabel(keyOf(t))+" · "+(relationKind(t)==="table"?"Table":"View")]);
  if (!choices.length) return;
  if (names.length>=12) {
    modal("Dashboard limit",node("p","This project has 12 dashboards. Remove one before adding another."));
    return;
  }
  const source=select(choices,choices.some(([key])=>key===preferred)?preferred:choices[0][0]);
  const title=textbox("");
  title.maxLength=80;
  const layout=select([["suggested","Suggested visualizations"],["empty","Blank canvas"]]);
  const form=node("div",null,"dashForm dashCreate");
  let measure,group,automatic="";
  function setup() {
    const table=catalog.find(t=>keyOf(t)===source.value);
    if (title.value===automatic) {
      const base=labelOf(table.name);
      automatic=base;
      for (let i=2;names.some(n=>equalName(n,automatic));i++) automatic=base+" "+i;
      title.value=automatic;
    }
    const file=relationKind(table)==="table";
    const numbers=table.columns.filter(([,type])=>numeric(type));
    const dimension=table.columns.find(([,type])=>dateType(type)) ||
      table.columns.find(([name,type])=>!numeric(type) && !/(^|_)id$/i.test(name)) ||
      table.columns.find(([,type])=>!numeric(type));
    const total=numbers.find(([name])=>/^(total|row_count|miles)$/i.test(name));
    measure=select([...rows,...numbers.map(([name])=>[name,"Sum of "+name])],file?"":total?.[0] || "");
    group=select([["","No grouping"],...options(table.columns)],file?"":dimension?.[0] || "");
    form.replaceChildren(field("Main metric",measure),field("Group by",group),
      node("p",file?"Start with a count. Choose a grouping to chart values, or add a table on the canvas to see records.":"Check what each row represents before summing. Group values appear on charts."));
  }
  source.onchange=setup;
  layout.onchange=()=>form.hidden=layout.value==="empty";
  setup();
  modal("Create dashboard",field("Table or view",source),field("Dashboard name",title),
    field("Destination",destination),field("Start with",layout),form);
  action("Create dashboard",()=>{
    const name=dashboardName(title.value,names);
    const table=catalog.find(t=>keyOf(t)===source.value);
    const board=form.hidden?{source:source.value,name,widgets:[],filters:[]}:
      suggested(table,name,measure.value || null,group.value || null);
    const folder=Number(destination.value);
    if (folder) board.folder=folder;
    dismiss();
    save(board);
  },"accent");
  title.select();
}

export function manageBoard(board,catalog,others,change,remove,versions) {
  const name=textbox(board.name);
  const source=select(sources(catalog),board.source);
  name.maxLength=80;
  const applyMode=select([["","Immediately"],["manual","With Apply button"]],board.applyMode || "");
  modal("Dashboard settings",field("Dashboard name",name),field("Default table or view for new visualizations",source),
    field("Apply filters",applyMode),
    node("small","With an Apply button, viewers can change several filters at once. Edits preview immediately."),
    node("p","Save the project to keep layouts, datasets, filter defaults and reviewed export settings."));
  action("Delete dashboard",()=>{
    const target=board.exportSettings?"this dashboard and its saved export settings":"this dashboard";
    modal("Delete "+board.name+"?",node("p","Remove "+target+" from the workspace. Your data and other dashboards stay intact."));
    action("Delete dashboard",remove,"accent");
  },"remove");
  action("Version history",versions);
  action("Apply",()=>{
    board.name=dashboardName(name.value,others);
    board.source=source.value;
    if(applyMode.value) board.applyMode=applyMode.value;
    else delete board.applyMode;
    dismiss();
    change();
  },"accent");
  name.select();
}

export function addWidget(catalog,board,add) {
  const source=select(sources(catalog),board.source);
  const active=()=>catalog.find(t=>keyOf(t)===source.value);
  const kind=select(kinds,"bar");
  const hint=node("p");
  function updateList() {
    const available=kindsFor(active());
    for (const option of kind.options) option.disabled=!available.some(([id])=>id===option.value);
    if (kind.selectedOptions[0]?.disabled) kind.value="bar";
    source.disabled=kind.value==="text";
    hint.hidden=!source.disabled && available.length===kinds.length;
    hint.textContent=source.disabled?"Text belongs to the dashboard and needs no dataset.":
      "Scatter needs two numeric fields. Pivot tables need two different fields.";
  }
  source.onchange=kind.onchange=updateList;
  updateList();
  modal("Add visualization",field("Dataset",source),field("Visualization",kind),hint);
  action("Add visualization",()=>{
    const item=widget(active(),kind.value);
    if (item.kind==="text") item.source=board.source;
    dismiss();
    add(item);
  },"accent");
}

// All pages and One page follow new visualizations. Only a custom
// selection saves the current widget list.
export function editFilter(catalog,board,apply,current,suggestions=[]) {
  const used=sources(catalog).filter(([key])=>board.widgets.some(w=>w.kind!=="text" && w.source===key) ||
    current && bindings(current).some(b=>b.source===key));
  const source=select(used,current?.source || (used.some(([key])=>key===board.source)?board.source:used[0][0]));
  const area=node("div",null,"dashScope");
  const type=select([["single","Single value"],["multi","Multiple values"],["range","Date range"]],current?.mode || "single");
  const available=key=>catalog.find(t=>keyOf(t)===key).columns.filter(([name,kind])=>
    (type.value!=="range" || dateField(kind)) &&
    !board.filters.some(f=>f!==current && bindings(f).some(b=>b.source===key && b.column===name)));
  let column,checks,mode,mapped=[],pageIndex=current?.page ?? pageOf(board);
  const choices=current && !current.mode?[...new Set([current.initial,...suggestions].filter(v=>v!==undefined))]:[];
  const initial=select([["","All"],...choices.map((v,i)=>[i,category(v)])],
    current?.initial===undefined?"":choices.indexOf(current.initial));
  const defaultField=field("Default value",initial);
  defaultField.append(node("small"," Saved in plain text with the project."));
  const sameSingle=()=>current && !current.mode && type.value==="single" &&
    source.value===current.source && column.value===current.column;
  function fields(){
    return mapped.filter(m=>m.input.value).map(m=>({source:m.key,column:m.input.value}));
  }
  function setup(event) {
    const links=event?.target===type && mode?fields():undefined;
    const choices=available(source.value);
    const before=column?.value ?? (current?.source===source.value?current.column:"");
    column=select(options(choices),choices.some(([name])=>name===before)?before:undefined);
    if(!choices.length){
      area.replaceChildren(node("p",type.value==="range"?"Choose a dataset with an unused DATE or TIMESTAMP field.":"All fields on this table already have filters."));
      return;
    }
    const mappings=node("div",null,"dvMapping");
    mapped=[];
    for(const [key] of used){
      if(key===source.value) continue;
      const candidates=available(key);
      if(!candidates.length) continue;
      const prior=links?links.find(m=>m.source===key):
        current?.source===source.value && current.mappings?.find(m=>m.source===key);
      const input=select([["","Not linked"],...options(candidates)],candidates.some(([s])=>s===prior?.column)?prior.column:"");
      input.onchange=()=>scope(true);
      mapped.push({key,input});
      mappings.append(field("Map to "+dashboardLabel(key),input));
    }
    const controls=[field("Filter field",column),mappings];
    if(current && !current.mode){
      controls.push(defaultField);
      column.onchange=()=>{defaultField.hidden=!sameSingle();};
      column.onchange();
    }
    area.replaceChildren(...controls);
    scope(!!mode);
  }
  function scope(changing) {
    const keys=[source.value,...fields().map(f=>f.source)];
    const previous=changing && mode.value==="custom"?new Map(checks.map(c=>[c.index,c.input.checked])):null;
    const prior=changing?mode.value:current?.targets?"custom":current?.page!==undefined?"page":"all";
    mode=select([["all","All pages"],["page","One page"],["custom","Selected visualizations"]],prior);
    const pageSelect=select(pageNames(board).map((name,index)=>[index,name]),pageIndex);
    const pageField=field("Page",pageSelect);
    const list=node("div",null,"scopeList");
    const help=node("p",null,"dashScopeNote");
    checks=[];
    for (const [page,name] of pageNames(board).entries()) {
      const indices=onPage(board,page).filter(i=>board.widgets[i].kind!=="text" && keys.includes(board.widgets[i].source));
      if (!indices.length) continue;
      const group=node("div",null,"scopeGroup");
      group.setAttribute("role","group");
      group.setAttribute("aria-label",name);
      const title=node("strong",name);
      if (board.pages) title.append(button("Only this page",()=>{
        mode.value="page";
        pageIndex=page;
        explain();
      },"linkAction"));
      group.append(title);
      for (const index of indices) {
        const w=board.widgets[index],input=node("input");
        input.type="checkbox";
        input.checked=previous?(previous.get(index)??true):current?.source===source.value && current.targets?current.targets.includes(index):true;
        input.onchange=()=>{mode.value="custom";explain();};
        checks.push({index,input});
        const line=node("label");
        line.append(input,node("span",w.title+(keys.length>1?" · "+dashboardLabel(w.source):"")),node("small",kinds.find(([kind])=>kind===w.kind)[1]));
        group.append(line);
      }
      list.append(group);
    }
    function explain() {
      const byPage=mode.value==="page";
      pageField.hidden=!byPage;
      pageSelect.value=String(pageIndex);
      for(const {index,input} of checks){
        if(byPage) input.checked=pageOf(board.widgets[index])===pageIndex;
        if(mode.value==="all") input.checked=true;
      }
      const count=checks.filter(c=>c.input.checked).length;
      help.textContent=mode.value==="all"?"Applies to current and future visualizations on the selected datasets.":
        byPage?count+(count===1?" visualization":" visualizations")+" on this page. Includes new matches. Change a checkbox to choose individual visualizations.":
        count+" of "+checks.length+" selected. New visualizations start excluded.";
    }
    mode.onchange=explain;
    pageSelect.onchange=()=>{pageIndex=Number(pageSelect.value);explain();};
    explain();
    area.querySelector(".dvTargets")?.remove();
    const targets=node("div",null,"dvTargets");
    targets.append(field("Apply to",mode),pageField,help,list);
    area.append(targets);
  }
  type.onchange=source.onchange=setup;
  setup();
  modal(current?"Edit filter":"Add filter",field("Dataset",source),field("Filter type",type),area);
  action("Cancel",dismiss);
  action(current?"Apply":"Add filter",()=>{
    if (!column.value) throw Error("Choose an unused column.");
    const def={source:source.value,column:column.value};
    if(type.value!=="single") def.mode=type.value;
    const links=fields();
    if(links.length) def.mappings=links;
    if(sameSingle()){
      if(initial.value!=="") def.initial=readChoice(choices[Number(initial.value)],"single");
    }else if(current?.source===def.source && current.column===def.column && current.mode===def.mode && current.initial!==undefined)
      def.initial=current.initial;
    if (mode.value==="custom") {
      def.targets=checks.filter(c=>c.input.checked).map(c=>c.index).sort((a,b)=>a-b);
      if (!def.targets.length) throw Error("Select at least one visualization for this filter.");
    }
    if(def.targets && bindings(def).some(b=>!def.targets.some(i=>board.widgets[i].source===b.source)))
      throw Error("Select a visualization for each mapped dataset or unlink the unused field.");
    if(mode.value==="page"){
      board.pages??=pageNames(board);
      board.page=def.page=pageIndex;
    }
    if (current) board.filters[board.filters.indexOf(current)]=def;
    else board.filters.push(def);
    dismiss();
    apply(def);
  },"accent");
}

// Property changes update a valid design in one operation. Never retain
// obsolete column references when switching kind or dataset.
export function inspector(board,index,catalog,{card,update,layout,remove,inspect,filterWidget}) {
  const box=$("dashInspector"),item=board.widgets[index];
  const titleBar=node("div",null,"dashRow propertyTitle");
  const heading=node("h3","Visualization");
  heading.tabIndex=-1;
  titleBar.append(heading);
  box.replaceChildren(titleBar);
  if (!item) {
    box.append(node("p","Select a visualization or add one to the dashboard."));
    return;
  }
  const table=catalog.find(t=>keyOf(t)===item.source);
  titleBar.append(button("Back to chart",()=>{
    const target=card(index);
    target.querySelector(".tileEdit").focus({preventScroll:true});
    target.scrollIntoView({block:"center"});
  },"linkAction"));
  const numbers=table.columns.filter(([,type])=>numeric(type));
  const chart=item.kind==="bar" || item.kind==="line";
  const pivot=item.kind==="pivot", scatter=item.kind==="scatter", note=item.kind==="text";
  const aggregate=chart || pivot || item.kind==="counter";
  function choose(label,values,current,key,apply) {
    const control=select(values,current);
    control.dataset.setting=key;
    control.onchange=()=>{
      if (control.value===item[key]) return;
      if (key==="width") return layout({type:"width",index,to:control.value},control);
      const changes=apply?apply(control.value):{[key]:control.value};
      const loss=!["width","color","limit","sort"].includes(key) && exportChangeNote(board,index);
      const dropFilter=item.fixedFilter && (key==="source" || key==="kind" && control.value==="text");
      const warning=[note && key==="kind" && item.text?"Changing the type removes this note.":"",
        dropFilter?"Changing the source or switching to text removes this widget’s filter.":"",loss].filter(Boolean).join(" ");
      const change=()=>{
        const next={...item};
        if (key==="kind" || key==="source") {
          delete next.split;
          delete next.text;
          delete next.format;
          delete next.secondMeasure;
        }
        if (dropFilter) delete next.fixedFilter;
        Object.assign(next,changes);
        if (!next.format) delete next.format;
        if (!next.secondMeasure) delete next.secondMeasure;
        if (item.title===caption(item)) next.title=caption(next);
        if (loss) {
          const widgets=board.widgets.slice();
          widgets[index]=next;
          board.exportSettings=remapExport(board,widgets);
          board.widgets[index]=next;
        } else {
          for (const name of Object.keys(item)) if (!Object.hasOwn(next,name)) delete item[name];
          Object.assign(item,next);
        }
        if (warning) dismiss();
        update(key);
      };
      if (!warning) return change();
      // Closing the dialog in any way must leave the inspector unchanged.
      control.value=current;
      modal("Change visualization?",node("p",warning));
      action("Cancel",dismiss);
      action("Apply change",change,"accent");
    };
    box.append(field(label,control));
  }
  const title=textbox(item.title);
  title.maxLength=120;
  title.oninput=()=>{
    item.title=title.value.trim().replace(/[\x00-\x1f\x7f]/g," ") || caption(item);
    update("title");
  };
  title.onblur=()=>title.value=item.title;
  box.append(field("Widget title",title));
  if (!note) {
    const compatible=sources(catalog).filter(([key])=>{
      const table=catalog.find(t=>keyOf(t)===key);
      return kindsFor(table).some(([kind])=>kind===item.kind);
    });
    choose("Dataset",compatible,item.source,"source",key=>
      widget(catalog.find(t=>keyOf(t)===key),item.kind,{color:item.color,width:item.width,title:item.title}));
    const fixed=item.fixedFilter;
    const edit=button(fixed?labelOf(fixed.column)+" · "+shortChoice(fixed.value):"+ Filter field",filterWidget,"widgetField");
    edit.dataset.setting="fixedFilter";
    edit.setAttribute("aria-haspopup","dialog");
    if(fixed){
      edit.setAttribute("aria-label","Edit widget filter");
      edit.title=labelOf(fixed.column)+" · "+choiceText(fixed.value);
      edit.setAttribute("aria-description",edit.title);
    }
    box.append(edit);
  }
  choose("Visualization",kindsFor(table),item.kind,"kind",kind=>{
    const next=widget(table,kind,{color:item.color,title:item.title});
    if (kind==="text") next.source=board.source;
    if (aggregate && ["counter","bar","line"].includes(kind)) {
      next.op=item.op;
      next.measure=item.measure;
      if (kind!=="counter" && item.group) next.group=item.group;
      if (kind!=="counter" && item.secondMeasure) next.secondMeasure=item.secondMeasure;
      if (item.format) next.format=item.format;
    }
    return next;
  });
  if (note) {
    const content=node("textarea");
    content.value=item.text;
    content.maxLength=2000;
    content.rows=6;
    content.placeholder="Add context or assumptions…";
    content.oninput=()=>{
      item.text=content.value;
      update("title");
    };
    box.append(field("Text",content),node("small","Plain text. This note stays in the workspace.","dashHint"));
  }
  function pair(first,second,names,key) {
    // Swapping the fields also works when there are exactly two choices.
    choose(first,names,item.group,"group",group=>group===item[key]?{group,[key]:item.group}:{group});
    choose(second,names,item[key],key,value=>value===item.group?{group:item[key],[key]:value}:{[key]:value});
  }
  if (scatter) pair("X axis","Y axis",options(numbers),"measure");
  if (pivot) pair("Rows","Columns",options(table.columns),"split");
  if (aggregate) {
    const measures=calculatedMeasures(table).map(({name})=>[name]);
    const fields=op=>op==="calculated"?measures:op==="distinct"?table.columns:numbers;
    const available=numbers.length?operations.slice():operations.slice(0,2);
    if(measures.length) available.push(["calculated","Custom measure"]);
    choose("Calculation",available,item.op,"op",op=>{
      const choices=fields(op);
      const measure=choices.find(([name])=>name===item.measure)?.[0] || choices[0]?.[0];
      return {op,measure:op==="count"?null:measure,secondMeasure:["count","distinct","calculated"].includes(op)?undefined:item.secondMeasure};
    });
    if (item.op!=="count")
      choose("Field",options(fields(item.op)),item.measure,"measure",measure=>
        measure===item.secondMeasure?{measure,secondMeasure:item.measure}:{measure});
    if (chart && numbers.length>1 && !["count","distinct","calculated"].includes(item.op))
      choose("Second measure",[["","None"],...options(numbers.filter(([name])=>name!==item.measure))],
        item.secondMeasure || "","secondMeasure");
  }
  if (chart) choose("Group by",options(table.columns),item.group,"group");
  if (aggregate || scatter) choose(scatter?"Y format":"Number format",formats,item.format || "","format");
  if (item.kind==="table")
    choose("Order by",[["","Unsorted"],...options(table.columns)],item.group || "","group",value=>({group:value || null}));
  if (item.group) {
    const choices=chart?[["value","Highest value first"],["label","Group ascending"],["recent","Last groups"]]:
      [["label","Ascending"],["recent","Descending"]];
    choose(scatter?"Sort by X":pivot?"Row order":"Sort",choices,item.sort,"sort");
  }
  if (!note && item.kind!=="counter") {
    const limits=[...new Set([5,10,20,25,30,50,100,item.limit])].sort((a,b)=>a-b);
    const unit=chart?"groups":pivot?"pairs":scatter?"points":"rows";
    choose("Show up to ("+unit+")",limits.map(n=>[n,n]),item.limit,"limit",n=>({limit:Number(n)}));
  }
  choose("Width",[["third","One third"],["half","Half"],["full","Full"]],item.width,"width");
  box.append(node("small","Cards stack when space is tight. Your width is saved for wider screens.","dashHint widthHint"));
  if (chart || scatter || item.kind==="counter") choose("Color",colors,item.color,"color");
  if (board.pages?.length>1) {
    const page=select(board.pages.map((name,i)=>[i,name]),pageOf(item));
    page.dataset.setting="page";
    page.onchange=()=>layout({type:"page",index,to:Number(page.value)});
    box.append(field("Move to page",page));
  }
  const buttons=node("div",null,"dashRow");
  const indices=onPage(board),i=indices.indexOf(index);
  const move=to=>layout({type:"move",index,to});
  const before=button("← Earlier",()=>move(indices[i-1])),after=button("Later →",()=>move(indices[i+1]));
  before.disabled=i===0;
  after.disabled=i===indices.length-1;
  buttons.append(before,after);
  const clone=button("Clone",()=>layout({type:"clone",index}));
  clone.disabled=board.widgets.length>=16;
  clone.title=clone.disabled?"Up to 16 visualizations per dashboard":"Copy this widget and its dashboard filters. Saved exports stay unchanged.";
  buttons.classList.add("layoutActions");
  buttons.append(clone);
  box.append(buttons);
  if (!note) box.append(button("Data & SQL",inspect));
  box.append(button("Remove visualization",remove,"remove"));
}
