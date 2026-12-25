import {equalName} from "./workspace.js";

export const pageNames=board=>board.pages || ["Overview"];
export const pageOf=item=>item.page ?? 0;
export const onPage=(board,page=pageOf(board))=>board.widgets.flatMap((w,i)=>pageOf(w)===page?[i]:[]);
export const matches=(a,b)=>a.source===b.source && a.column===b.column;

// A control without explicit targets follows the dataset. Bind a selection
// to today's scope, including marks selected directly in the chart.
export function activeFilters(board,values) {
  return values.map(({source,column,value})=>{
    const filter={source,column,value};
    const scope=board.filters.find(f=>matches(f,filter))?.targets;
    return scope?{...filter,targets:scope}:filter;
  });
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
    const targets=f.targets.map(i=>next.indexOf(board.widgets[i]))
      .filter(i=>i>=0 && next[i].source===f.source).sort((a,b)=>a-b);
    if (targets.length) filters.push({...f,targets});
    else values=values.filter(v=>!matches(v,f));
  }
  board.filters=filters;
  return values.filter(v=>next.some(w=>w.source===v.source));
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
