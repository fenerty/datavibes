import { $, action, button, dismiss, field, modal, node, select, textbox } from "./ui.js";
import { caption, colors, dateType, kinds, labelOf, operations, suggested, widget } from "./dashboard-presets.js";
import { numeric } from "./dashboard-sql.js";
import { exportChangeNote, remapExport } from "./export-bindings.js";
import { keyOf } from "./project.js";

const options=columns=>columns.map(([name])=>[name,name]);
const sources=catalog=>catalog.filter(t=>t.layer==="gold").map(t=>[keyOf(t),keyOf(t)]);
const rows=[["","Count rows"]];
export const named=(title,names)=>{
  const name=title.trim();
  if (!name || name.length>80 || /[\x00-\x1f\x7f]/.test(name)) throw Error("Enter a dashboard name up to 80 characters.");
  if (names.includes(name)) throw Error("Choose a different dashboard name.");
  return name;
};

export function createBoard(catalog,preferred,names,save,design) {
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
  const form=node("div",null,"dashForm");
  let measure,group,automatic="";
  function setup() {
    const table=catalog.find(t=>keyOf(t)===source.value);
    if (title.value===automatic) {
      const base=labelOf(table.name);
      automatic=base;
      for (let i=2;names.includes(automatic);i++) automatic=base+" "+i;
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
  modal("Create dashboard",field("Gold table",source),field("Dashboard name",title),field("Start with",layout),form);
  action("Design with agent",()=>design(source.value),"agentStart");
  action("Create dashboard",()=>{
    const name=named(title.value,names);
    const table=catalog.find(t=>keyOf(t)===source.value);
    const board=form.hidden?{source:source.value,name,widgets:[],filters:[]}:
      suggested(table,name,measure.value || null,group.value || null);
    dismiss();
    save(board);
  },"accent");
  title.select();
}

export function manageBoard(board,catalog,others,change,remove) {
  const name=textbox(board.name);
  const source=select(sources(catalog),board.source);
  name.maxLength=80;
  modal("Dashboard settings",field("Dashboard name",name),field("Default Gold table for new visualizations",source),
    node("p","Save the project to keep layouts and fields. Only filters saved for export carry over."));
  action("Delete dashboard",()=>{
    const target=board.exportSettings?"this dashboard and its saved export settings":"this dashboard";
    modal("Delete "+board.name+"?",node("p","Remove "+target+" from the workspace. Your Gold tables and other dashboards stay intact."));
    action("Delete dashboard",()=>{dismiss();remove();},"accent");
  },"remove");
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

export function addFilter(catalog,board,apply) {
  const used=sources(catalog).filter(([key])=>board.widgets.some(w=>w.source===key));
  const source=select(used,used.some(([key])=>key===board.source)?board.source:used[0][0]);
  const area=node("div");
  let column;
  function setup() {
    const table=catalog.find(t=>keyOf(t)===source.value);
    column=select(options(table.columns.filter(([name])=>!board.filters.some(f=>f.source===source.value && f.column===name))));
    area.replaceChildren(field("Filter field",column),node("p",column.length?
      "Filters all visualizations using "+source.value+".":"All fields on this table already have filters."));
  }
  source.onchange=setup;
  setup();
  modal("Add filter",field("Gold table",source),area);
  action("Add filter",()=>{
    if (!column.value) throw Error("Choose an unused column.");
    board.filters.push({source:source.value,column:column.value});
    dismiss();
    apply();
  },"accent");
}

// Property changes update a valid design in one operation. Never retain
// obsolete column references when switching kind or dataset.
export function inspector(board,index,catalog,{update,move,remove,inspect}) {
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
    const target=$("dashGrid").children[index];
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
    $("dashGrid").children[index].querySelector("h3").textContent=item.title;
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
  const buttons=node("div",null,"dashRow");
  const before=button("← Earlier",()=>move(index-1)),after=button("Later →",()=>move(index+1));
  before.disabled=index===0;
  after.disabled=index===board.widgets.length-1;
  buttons.append(before,after);
  box.append(buttons,button("Data & SQL",inspect),button("Remove visualization",remove,"remove"));
}
