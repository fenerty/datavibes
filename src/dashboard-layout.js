import {equalName} from "./workspace.js";
import {bindings} from "./dashboard-data.js";

export const pageNames=board=>board.pages || ["Overview"];
export const pageOf=item=>item.page ?? 0;
export const onPage=(board,page=pageOf(board))=>board.widgets.flatMap((w,i)=>pageOf(w)===page?[i]:[]);
export const matches=(a,b)=>a.source===b.source && a.column===b.column;
const controlFor=(board,field)=>board.filters.find(f=>bindings(f).some(b=>matches(b,field)));

// Undefined follows the dataset. A page with no matching widgets has an
// empty target list and must not fall back to the entire dataset.
export function filterTargets(board,def) {
  if (def?.page===undefined) return def?.targets;
  const fields=bindings(def);
  return onPage(board,def.page).filter(i=>{
    const w=board.widgets[i];
    return w.kind!=="text" && fields.some(b=>b.source===w.source);
  });
}

// A fixed chart can drive an explicit selection, but a chart on another
// page cannot drive this page's control. Links only follow the same source.
export function linkedTargets(board,index) {
  const {source,group}=board.widgets[index];
  const control=controlFor(board,{source,column:group});
  const targets=filterTargets(board,control);
  if (control?.page!==undefined && !targets.includes(index)) return [];
  return targets?.filter(i=>i!==index && board.widgets[i].source===source);
}

// Bind a selection to today's scope, including marks selected in a chart.
export function activeFilters(board,values) {
  return values.flatMap(v=>{
    const def=controlFor(board,v);
    const targets=filterTargets(board,def);
    return bindings(def || v).map(({source,column})=>{
      const filter={source,column,value:v.value};
      const scope=targets?.filter(i=>board.widgets[i].source===source);
      return scope?{...filter,targets:scope}:filter;
    });
  });
}

// Match the rows available to at least one target. Two widgets can have
// different constraints, even on one table. The picker must not filter itself.
export function choiceScopes(board,control,field,applied){
  const targets=filterTargets(board,control);
  // No recipients means no query. [] instead means an unrestricted query.
  if(targets && !targets.some(i=>board.widgets[i].source===field.source)) return null;
  const others=applied.filter(f=>f.source===field.source && f.column!==field.column);
  if(!others.length) return [];
  const scopes=[];
  for(const [index,w] of board.widgets.entries()){
    if(w.kind==="text" || w.source!==field.source || targets && !targets.includes(index)) continue;
    const filters=others.filter(f=>!f.targets || f.targets.includes(index));
    if(!filters.length) return [];
    if(!scopes.some(list=>list.length===filters.length && list.every((f,i)=>f===filters[i])))
      scopes.push(filters);
  }
  return scopes;
}

// Losing the last explicit target removes that control and choice. A page
// control stays in place even when every widget moves off that page.
export function remapControls(board,next,values) {
  const filters=[];
  for (const f of board.filters) {
    if (!f.targets) {
      filters.push(f);
      continue;
    }
    const fields=bindings(f);
    const targets=f.targets.map(i=>next.indexOf(board.widgets[i]))
      .filter(i=>i>=0 && next[i].kind!=="text" && fields.some(b=>b.source===next[i].source)).sort((a,b)=>a-b);
    if (targets.length) {
      const active=fields.filter(b=>targets.some(i=>next[i].source===b.source));
      const {source,column}=active[0];
      const updated={...f,source,column,targets};
      if(active.length>1) updated.mappings=active.slice(1);
      else delete updated.mappings;
      filters.push(updated);
      values=values.map(v=>matches(v,f)?{...v,source,column}:v);
    }
    else values=values.filter(v=>!matches(v,f));
  }
  board.filters=filters;
  return values.filter(v=>{
    const def=controlFor(board,v);
    return def?.page!==undefined || next.some(w=>w.kind!=="text" && w.source===v.source) ||
      def?.mappings?.some(b=>next.some(w=>w.source===b.source && w.kind!=="text"));
  });
}

export function uniqueTitle(names,base) {
  let title=base.slice(0,60);
  for (let n=2;names.some(s=>equalName(s,title));n++) {
    const suffix=" "+n;
    title=base.slice(0,60-suffix.length)+suffix;
  }
  return title;
}

export function clonePage(board) {
  const names=pageNames(board), page=pageOf(board), indices=onPage(board);
  board.pages=[...names,uniqueTitle(names,names[page].slice(0,55)+" copy")];
  board.page=names.length;
  for (const i of indices) {
    const position=board.widgets.push({...board.widgets[i],page:board.page})-1;
    for (const f of board.filters) if (f.targets?.includes(i)) f.targets.push(position);
  }
}

export function reorderPage(board,to) {
  const names=pageNames(board), order=names.map((_,i)=>i);
  order.splice(to,0,...order.splice(pageOf(board),1));
  board.pages=order.map(i=>names[i]);
  board.page=to;
  for (const item of board.widgets) item.page=order.indexOf(pageOf(item));
  for (const filter of board.filters) if (filter.page!==undefined) filter.page=order.indexOf(filter.page);
}
