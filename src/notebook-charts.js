import {node,button,field,select,modal,action,dismiss,problem} from "./ui.js";
import {maxCellCharts,equalName} from "./workspace.js";

let nextId=0;
// Keep the selected label visible when the notebook or its outline resizes.
// Pan just the tab strip, without moving focus or scrolling the notebook.
function reveal(tabs) {
  const tab=tabs.querySelector('[aria-selected=true]');
  if (!tab) return;
  const right=tab.offsetLeft+tab.offsetWidth;
  if (tab.offsetLeft<tabs.scrollLeft) tabs.scrollLeft=tab.offsetLeft;
  else if (right>tabs.scrollLeft+tabs.clientWidth) tabs.scrollLeft=right-tabs.clientWidth;
}
let resize;

// One immutable result, one set of preview filters, several named views.
// Keep a local copy so stale outputs can still be explored without saving.
export function notebookCharts({fields,series,unique,saved,body,editable,commit,render}) {
  const id="cell-result-"+(++nextId);
  body.id=id;
  body.setAttribute("role","tabpanel");
  const bar=node("div",null,"nb-charts"),tabs=node("div",null,"nb-chart-tabs");
  tabs.setAttribute("role","tablist");
  tabs.setAttribute("aria-label","Cell results");
  const add=button("+",()=>configure(false),"nb-add-chart");
  add.setAttribute("aria-label","Add visualization");
  const edit=button("Edit visualization",()=>configure(true),"linkAction");
  bar.append(tabs,add,edit);
  resize??=new ResizeObserver(entries=>entries.forEach(({target})=>reveal(target)));

  const usable=i=>unique(i) && fields[i]?.trim() && fields[i].length<=16000;
  const measures=usable(0)?series.filter(usable):[];
  let legacy=saved && !saved.items?saved:null;
  let items=saved?.items || (legacy?[{name:legacy.kind,kind:legacy.kind,dimension:fields[0],field:legacy.field}]:[]);
  let active=legacy && !legacy.table?0:saved?.active??null;
  const current=()=>active===null?null:items[active];
  const index=chart=>chart && chart.dimension===fields[0]?measures.find(i=>fields[i]===chart.field):undefined;
  function selected() {
    const chart=current(),measure=index(chart);
    return {mode:measure===undefined?"Table":chart.kind,measure,missing:measure===undefined?chart:null};
  }
  function focus(){
    const tab=tabs.querySelector('[aria-selected=true]');
    tab.focus({preventScroll:true});
    reveal(tabs);
  }
  function activate(i) {
    if (i!==active && editable()) {
      try {
        // Switching a legacy tab alone must not upgrade its saved project.
        if (legacy) {
          const {kind,field}=legacy;
          commit(i===null?{kind,field,table:true}:{kind,field});
        } else commit({items,active:i});
      } catch (error) {problem(error);return;}
    }
    active=i;
    draw();
    render();
    focus();
  }
  function draw() {
    tabs.replaceChildren();
    [null,...items].forEach((chart,at)=>{
      const i=at?at-1:null;
      const tab=button(chart?.name??"Table",()=>activate(i));
      tab.id=id+"-"+at;
      tab.title=tab.textContent;
      tab.setAttribute("role","tab");
      tab.setAttribute("aria-controls",body.id);
      tab.setAttribute("aria-selected",String(i===active));
      tab.tabIndex=i===active?0:-1;
      if (i===active) body.setAttribute("aria-labelledby",tab.id);
      tab.onkeydown=e=>{
        if (e.altKey || e.metaKey || e.ctrlKey) return;
        const count=items.length+1;
        const to={ArrowRight:(at+1)%count,ArrowLeft:(at+count-1)%count,Home:0,End:count-1}[e.key];
        if (!Number.isInteger(to)) return;
        e.preventDefault();
        activate(to?to-1:null);
      };
      tabs.append(tab);
    });
    edit.hidden=active===null;
    const repair=legacy && index(items[0])===undefined;
    add.disabled=!measures.length || items.length>=maxCellCharts || !!repair;
    add.title=!measures.length?"Use a unique first column and a numeric column with values":
      repair?"Edit or remove the unavailable chart before adding another":
      add.disabled?"Up to "+maxCellCharts+" visualizations per cell":"Add visualization";
    reveal(tabs);
  }
  function configure(editing){
    if (!editable()) return;
    const item=editing?current():null;
    const name=node("input");
    name.maxLength=64;
    const taken=value=>items.some((v,i)=>(!editing || i!==active) && equalName(v.name,value));
    let n=1;
    while(taken("Chart "+n)) n++;
    name.value=item?.name??"Chart "+n;
    const kind=select([["Bar","Bar"],["Line","Line"]],item?.kind);
    const cols=measures.map(i=>[i,fields[i]]);
    if (item && index(item)===undefined) cols.unshift(["","Choose a numeric column"]);
    const pick=select(cols,item?index(item)??"":measures[0]);
    modal(editing?"Edit visualization":"Add visualization",field("Visualization name",name),
      field("Visualization type",kind),field("Chart measure",pick),
      node("p",measures.length?"Plot by "+fields[0]+" in preview order. Filters apply to every tab.":
        "Run the cell with unique column names and a numeric measure to plot a chart."));
    function apply(next,i){
      if (!editable() || !bar.isConnected) throw Error("Run the cell again before editing charts.");
      commit(next.length?{items:next,active:i}:undefined);
      legacy=null;
      items=next;
      active=i;
      dismiss();
      draw();
      render();
      focus();
    }
    if (item) action("Remove chart",()=>apply(items.filter((_,i)=>i!==active),null),"linkAction");
    action("Cancel",dismiss);
    const save=action(item?"Save":"Add",()=>{
      const value=name.value.trim();
      if (!value || /[\u0000-\u001f\u007f-\u009f]/.test(value) || /^table$/i.test(value) || taken(value)) {
        name.select();
        throw Error("Choose a unique name other than Table.");
      }
      if (pick.value==="") {pick.focus();throw Error("Choose a numeric column.");}
      const next=items.slice(),i=editing?active:items.length;
      next[i]={name:value,kind:kind.value,dimension:fields[0],field:fields[Number(pick.value)]};
      apply(next,i);
    },"accent");
    save.disabled=!measures.length;
    name.onkeydown=e=>{if (e.key==="Enter" && !e.isComposing) {e.preventDefault();save.click();}};
    name.select();
  }
  draw();
  resize.observe(tabs);
  return {bar,selected,dispose:()=>resize.unobserve(tabs)};
}
