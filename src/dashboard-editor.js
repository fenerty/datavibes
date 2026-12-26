import { equalName } from "./workspace.js";
import { $, action, button, dismiss, field, modal, node, select, textbox } from "./ui.js";
import { caption, colors, dateType, kinds, labelOf, operations, suggested, widget } from "./dashboard-presets.js";
import { numeric } from "./dashboard-sql.js";
import { exportChangeNote, remapExport } from "./export-bindings.js";
import { keyOf } from "./project.js";
import { onPage,pageNames,pageOf } from "./dashboard-layout.js";

const options=columns=>columns.map(([name])=>[name,name]);
const sources=catalog=>catalog.filter(t=>t.layer==="gold").map(t=>[keyOf(t),keyOf(t)]);
const rows=[["","Count rows"]];
const named=(title,names)=>{
  const name=title.trim();
  if (!name || name.length>80 || /[\x00-\x1f\x7f]/.test(name)) throw Error("Enter a dashboard name up to 80 characters.");
  if (names.some(n=>equalName(n,name))) throw Error("Choose a different dashboard name.");
  return name;
};

export function createBoard(catalog,preferred,names,destination,save) {
  const gold=sources(catalog);
  if (!gold.length) return;
  if (names.length>=12) {
    modal("Dashboard limit",node("p","This project has 12 dashboards. Remove one before adding another."));
    return;
  }
  const source=select(gold,gold.some(([key])=>key===preferred)?preferred:gold[0][0]);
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
    const numbers=table.columns.filter(([,type])=>numeric(type));
    const dimension=table.columns.find(([,type])=>dateType(type)) ||
      table.columns.find(([name,type])=>!numeric(type) && !/(^|_)id$/i.test(name)) ||
      table.columns.find(([,type])=>!numeric(type));
    const total=numbers.find(([name])=>/^(total|row_count|miles)$/i.test(name));
    measure=select([...rows,...numbers.map(([name])=>[name,"Sum of "+name])],total?.[0] || "");
    group=select([["","No grouping"],...options(table.columns)],dimension?.[0] || "");
    form.replaceChildren(field("Main metric",measure),field("Group by",group),
      node("p","Use Sum for values that add up across Gold rows. You can change each visualization later."));
  }
  source.onchange=setup;
  layout.onchange=()=>form.hidden=layout.value==="empty";
  setup();
  modal("Create dashboard",field("Gold table",source),field("Dashboard name",title),
    field("Destination",destination),field("Start with",layout),form);
  action("Create dashboard",()=>{
    const name=named(title.value,names);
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
  modal("Dashboard settings",field("Dashboard name",name),field("Default Gold table for new visualizations",source),
    node("p","Save the project to keep layouts and fields. Only filters saved for export carry over."));
  action("Delete dashboard",()=>{
    const target=board.exportSettings?"this dashboard and its saved export settings":"this dashboard";
    modal("Delete "+board.name+"?",node("p","Remove "+target+" from the workspace. Your Gold tables and other dashboards stay intact."));
    action("Delete dashboard",remove,"accent");
  },"remove");
  action("Version history",versions);
  action("Apply",()=>{
    board.name=named(name.value,others);
    board.source=source.value;
    dismiss();
    change();
  },"accent");
  name.select();
}

export function addWidget(catalog,board,add) {
  const source=select(sources(catalog),board.source);
  const kind=select(kinds,"bar");
  modal("Add visualization",field("Gold table",source),field("Visualization",kind));
  action("Add visualization",()=>{
    const item=widget(catalog.find(t=>keyOf(t)===source.value),kind.value);
    dismiss();
    add(item);
  },"accent");
}

// An omitted target list follows the entire dataset, including future
// visualizations. A custom selection always binds to specific widgets.
export function editFilter(catalog,board,apply,current) {
  const used=sources(catalog).filter(([key])=>board.widgets.some(w=>w.source===key));
  const source=select(used,current?.source || (used.some(([key])=>key===board.source)?board.source:used[0][0]));
  const area=node("div",null,"dashScope");
  let column,checks,mode;
  function setup() {
    const table=catalog.find(t=>keyOf(t)===source.value);
    column=select(options(table.columns.filter(([name])=>!board.filters.some(f=>f!==current &&
      f.source===source.value && f.column===name))),current?.source===source.value?current.column:undefined);
    if (!column.length) {
      area.replaceChildren(node("p","All fields on this table already have filters."));
      return;
    }
    mode=select([["all","All visualizations on this table"],["custom","Selected visualizations"]],
      current?.source===source.value && current.targets?"custom":"all");
    const list=node("div",null,"scopeList");
    const help=node("p",null,"dashScopeNote");
    checks=[];
    for (const [page,name] of pageNames(board).entries()) {
      const indices=onPage(board,page).filter(i=>board.widgets[i].source===source.value);
      if (!indices.length) continue;
      const group=node("div",null,"scopeGroup");
      group.setAttribute("role","group");
      group.setAttribute("aria-label",name);
      const title=node("strong",name);
      if (board.pages) title.append(button("Only this page",()=>{
        mode.value="custom";
        for (const {index,input} of checks) input.checked=indices.includes(index);
        explain();
      },"linkAction"));
      group.append(title);
      for (const index of indices) {
        const w=board.widgets[index],input=node("input");
        input.type="checkbox";
        input.checked=current?.source===source.value && current.targets?current.targets.includes(index):true;
        input.onchange=()=>{mode.value="custom";explain();};
        checks.push({index,input});
        const line=node("label");
        line.append(input,node("span",w.title),node("small",kinds.find(([kind])=>kind===w.kind)[1]));
        group.append(line);
      }
      list.append(group);
    }
    function explain() {
      help.textContent=mode.value==="all"?"Also applies to future visualizations on this table.":
        checks.filter(c=>c.input.checked).length+" of "+checks.length+" selected. New visualizations start excluded.";
    }
    mode.onchange=()=>{
      if (mode.value==="all") for (const c of checks) c.input.checked=true;
      explain();
    };
    explain();
    area.replaceChildren(field("Filter field",column),field("Apply to",mode),help,list);
  }
  source.onchange=setup;
  setup();
  modal(current?"Edit filter":"Add filter",field("Gold table",source),area);
  action("Cancel",dismiss);
  action(current?"Apply":"Add filter",()=>{
    if (!column.value) throw Error("Choose an unused column.");
    const def={source:source.value,column:column.value};
    if (mode.value==="custom") {
      def.targets=checks.filter(c=>c.input.checked).map(c=>c.index).sort((a,b)=>a-b);
      if (!def.targets.length) throw Error("Select at least one visualization for this filter.");
    }
    if (current) board.filters[board.filters.indexOf(current)]=def;
    else board.filters.push(def);
    dismiss();
    apply(def);
  },"accent");
}

// Property changes update a valid design in one operation. Never retain
// obsolete column references when switching kind or dataset.
export function inspector(board,index,catalog,{card,update,move,movePage,remove,inspect}) {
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
  function choose(label,values,current,key,apply) {
    const control=select(values,current);
    control.dataset.setting=key;
    control.onchange=()=>{
      if (control.value===item[key]) return;
      const changes=apply?apply(control.value):{[key]:control.value};
      const loss=!["width","color","limit","sort"].includes(key) && exportChangeNote(board,index);
      const change=()=>{
        const next={...item,...changes};
        if (item.title===caption(item)) next.title=caption(next);
        if (loss) {
          const widgets=board.widgets.slice();
          widgets[index]=next;
          board.exportSettings=remapExport(board,widgets);
          board.widgets[index]=next;
          dismiss();
        } else Object.assign(item,next);
        update(key);
      };
      if (!loss) return change();
      // Closing the dialog in any way must leave the inspector unchanged.
      control.value=current;
      modal("Change visualization?",node("p",loss));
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
  choose("Gold table",sources(catalog),item.source,"source",key=>
    widget(catalog.find(t=>keyOf(t)===key),item.kind,{color:item.color,width:item.width,title:item.title}));
  choose("Visualization",kinds,item.kind,"kind",kind=>{
    const next=widget(table,kind,{color:item.color,title:item.title});
    if (kind!=="table" && item.kind!=="table") {
      next.op=item.op;
      next.measure=item.measure;
      if (kind!=="counter" && item.group) next.group=item.group;
    }
    return next;
  });
  if (item.kind!=="table") {
    choose("Calculation",numbers.length?operations:operations.slice(0,2),item.op,"op",op=>{
      const choices=op==="distinct"?table.columns:numbers;
      const measure=choices.find(([name])=>name===item.measure)?.[0] || choices[0]?.[0];
      return {op,measure:op==="count"?null:measure};
    });
    if (item.op!=="count")
      choose("Field",options(item.op==="distinct"?table.columns:numbers),item.measure,"measure");
  }
  if (chart) choose("Group by",options(table.columns),item.group,"group");
  if (item.kind==="table")
    choose("Order by",[["","Unsorted"],...options(table.columns)],item.group || "","group",value=>({group:value || null}));
  if (item.group) {
    const choices=chart?[["value","Highest value first"],["label","Group ascending"],["recent","Last groups"]]:
      [["label","Ascending"],["recent","Descending"]];
    choose("Sort",choices,item.sort,"sort");
  }
  if (item.kind!=="counter") {
    const limits=[...new Set([5,10,20,25,30,50,100,item.limit])].sort((a,b)=>a-b);
    choose(chart?"Show up to (groups)":"Show up to (rows)",limits.map(n=>[n,n]),item.limit,"limit",n=>({limit:Number(n)}));
  }
  choose("Width",[["third","One third"],["half","Half"],["full","Full"]],item.width,"width");
  if (item.kind!=="table") choose("Color",colors,item.color,"color");
  if (board.pages?.length>1) {
    const page=select(board.pages.map((name,i)=>[i,name]),pageOf(item));
    page.dataset.setting="page";
    page.onchange=()=>movePage(index,Number(page.value));
    box.append(field("Move to page",page));
  }
  const buttons=node("div",null,"dashRow");
  const indices=onPage(board),i=indices.indexOf(index);
  const before=button("← Earlier",()=>move(indices[i-1])),after=button("Later →",()=>move(indices[i+1]));
  before.disabled=i===0;
  after.disabled=i===indices.length-1;
  buttons.append(before,after);
  box.append(buttons,button("Data & SQL",inspect),button("Remove visualization",remove,"remove"));
}
