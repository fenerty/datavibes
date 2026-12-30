import {equalName} from "./workspace.js";
import {bindings} from "./dashboard-data.js";

export const pageNames=board=>board.pages || ["Overview"];
export const pageOf=item=>item.page ?? 0;
export const onPage=(board,page=pageOf(board))=>board.widgets.flatMap((w,i)=>pageOf(w)===page?[i]:[]);
export const matches=(a,b)=>a.source===b.source && a.column===b.column;

// A control without explicit targets follows the dataset. Bind a selection
// to today's scope, including marks selected directly in the chart.
export function activeFilters(board,values) {
  return values.flatMap(v=>{
    const def=board.filters.find(f=>matches(f,v));
    return bindings(def || v).map(({source,column})=>{
      const filter={source,column,value:v.value};
      const scope=def?.targets?.filter(i=>board.widgets[i].source===source);
      return scope?{...filter,targets:scope}:filter;
    });
  });
}

// Match the rows available to at least one target. Two widgets can have
// different constraints, even on one table. The picker must not filter itself.
export function choiceScopes(board,control,field,applied){
  const others=applied.filter(f=>f.source===field.source && f.column!==field.column);
  if(!others.length) return [];
  const scopes=[];
  for(const [index,w] of board.widgets.entries()){
    if(w.kind==="text" || w.source!==field.source || control.targets && !control.targets.includes(index)) continue;
    const filters=others.filter(f=>!f.targets || f.targets.includes(index));
    if(!filters.length) return [];
    if(!scopes.some(list=>list.length===filters.length && list.every((f,i)=>f===filters[i])))
      scopes.push(filters);
  }
  return scopes;
}

// Indexes are a file format, not identities. Dropping the final target
// removes the scoped control and the choice, never its restriction alone.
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
  return values.filter(v=>next.some(w=>w.kind!=="text" && w.source===v.source) ||
    filters.find(f=>matches(f,v))?.mappings?.some(b=>next.some(w=>w.source===b.source && w.kind!=="text")));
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
}
