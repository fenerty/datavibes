import {pageOf,remapControls} from "./dashboard-layout.js";
import {remapExport} from "./export-bindings.js";
import {equalName} from "./workspace.js";

const labels={move:"Move widget",width:"Resize widget",page:"Move widget to page",clone:"Clone widget"};

function copyTitle(widgets,title) {
  title=title.replace(/ copy(?: [0-9]+)?$/,"");
  for (let n=1;;n++) {
    const suffix=n===1?" copy":" copy "+n;
    const base=title.slice(0,120-suffix.length).replace(/[\uD800-\uDBFF]$/,"").trimEnd();
    const name=base+suffix;
    if (!widgets.some(w=>equalName(w.title,name))) return name;
  }
}

// Only store positions and widths. Replaying a command always uses today's
// results and sharing decisions. Structural edits end this history.
function command(board,{type,index,to}) {
  const item=board.widgets[index];
  if (!Number.isInteger(index) || !item) return;
  if (type==="move" && Number.isInteger(to) && board.widgets[to] && to!==index)
    return {type,index,to};
  if (type==="width" && ["third","half","full"].includes(to) && to!==item.width)
    return {type,index,to,from:item.width};
  if (type==="page" && Number.isInteger(to) && board.pages?.[to] && to!==pageOf(item))
    return {type,index,to,from:item.page};
  if (type==="clone" && board.widgets.length<16) return {type,index};
}

function perform(board,results,{type,index,from,to},reverse=false) {
  const {widgets}=board, item=widgets[index];
  let selected=index;
  if (type==="width") item.width=reverse?from:to;
  else if (type==="page") {
    if (reverse && from===undefined) delete item.page;
    else item.page=reverse?from:to;
  } else {
    const next=widgets.slice();
    let copy;
    if (type==="move") {
      selected=reverse?index:to;
      next.splice(selected,0,...next.splice(reverse?to:index,1));
    } else if (reverse) next.splice(index+1,1);
    else {
      copy={...item,title:copyTitle(widgets,item.title)};
      selected=index+1;
      next.splice(selected,0,copy);
    }
    const saved=remapExport(board,next);
    // All original targets survive. Only interactive scopes gain the clone.
    remapControls(board,next,[]);
    if (copy) for (const f of board.filters) {
      if (f.targets?.includes(index)) f.targets.splice(f.targets.indexOf(index)+1,0,selected);
    }
    if (results.length) {
      const offset=board.filters.length;
      const ordered=next.map(w=>results[offset+widgets.indexOf(w===copy?item:w)]);
      results.splice(offset,widgets.length,...ordered);
    }
    if (saved) board.exportSettings=saved;
    else delete board.exportSettings;
    board.widgets=next;
  }
  if (board.pages) board.page=pageOf(board.widgets[selected]);
  return selected;
}

export function layoutHistory() {
  const steps=[];
  let cursor=0;
  return {
    get undoType() {return steps[cursor-1]?.type;},
    get redoType() {return steps[cursor]?.type;},
    get undoLabel() {return cursor?labels[steps[cursor-1].type]:"";},
    get redoLabel() {return cursor<steps.length?labels[steps[cursor].type]:"";},
    clear() {steps.length=cursor=0;},
    apply(board,results,action) {
      const step=command(board,action);
      if (!step) return;
      const selected=perform(board,results,step);
      steps.splice(cursor,steps.length-cursor,step);
      if (steps.length>32) steps.shift();
      cursor=steps.length;
      return selected;
    },
    undo(board,results) {
      if (!cursor) return;
      const selected=perform(board,results,steps[cursor-1],true);
      cursor--;
      return selected;
    },
    redo(board,results) {
      if (cursor===steps.length) return;
      const selected=perform(board,results,steps[cursor]);
      cursor++;
      return selected;
    }
  };
}
