import {$} from "./dom.js";

// The cursor can move across unselected cells. Bind picks to the live
// cell objects and read them in document order only when the user runs.
export function notebookSelection({book,view,focus,running,execute,mod}) {
  const bar=$("nbSelection"),run=$("runSelected"),reset=$("clearCellSelection");
  const picked=new Set();
  let anchor;
  const ordered=()=>book().cells.filter(cell=>picked.has(cell));
  const current=()=>book().cells[book().active];
  function update() {
    bar.hidden=!picked.size;
    if (!picked.size) return;
    const count=picked.size;
    const hidden=ordered().filter(c=>view(c).root.hidden).length;
    $("nbSelectionCount").textContent=count+(count===1?" cell":" cells")+" selected"+(hidden?" · "+hidden+" collapsed":"");
    const code=ordered().some(c=>c.type!=="text" && c.source.trim());
    run.disabled=running() || !code;
    reset.disabled=running();
    run.title=code?"Run selected code cells in order ("+mod+"+Enter)":"Select a cell with code";
  }
  function replace(next,base) {
    anchor=base;
    $("nbFeedback").querySelector("[data-retry]")?.remove();
    for (const cell of new Set([...picked,...next])) {
      const chosen=next.includes(cell),ui=view(cell);
      ui.ordinal.setAttribute("aria-pressed",String(chosen));
      ui.root.classList.toggle("picked",chosen);
    }
    picked.clear();
    for (const cell of next) picked.add(cell);
    update();
  }
  function clear() {
    if (picked.size) replace([]);
    anchor=undefined;
  }
  function extend(cell) {
    const list=book().cells.filter(c=>!view(c).root.hidden),start=list.includes(anchor)?anchor:current();
    const a=list.indexOf(start),b=list.indexOf(cell);
    replace(list.slice(Math.min(a,b),Math.max(a,b)+1),start);
    focus(cell,true);
  }
  function toggle(cell,includeActive=false) {
    const next=new Set(picked);
    if (!next.size && includeActive && cell!==current()) next.add(current());
    if (next.has(cell)) next.delete(cell);
    else next.add(cell);
    replace([...next],next.size?cell:undefined);
    focus(cell,true);
  }
  function bind(cell,{root,ordinal,strip}) {
    const modified=e=>e.ctrlKey || e.metaKey || e.shiftKey;
    const chrome=target=>!target.closest("button,input,select,textarea,a,.codebox,.nb-result,.nb-insert,.nb-menu");
    // Prevent pointer focus from changing the anchor before a range click.
    root.addEventListener("mousedown",e=>{
      if (e.button===0 && modified(e) && (chrome(e.target) || e.target===ordinal)) e.preventDefault();
    });
    root.addEventListener("click",e=>{
      if (running() || e.altKey) return;
      if (e.target!==ordinal && !chrome(e.target)) return;
      if (e.shiftKey) return extend(cell);
      if (e.target===ordinal || modified(e)) return toggle(cell,modified(e));
      if (e.target===root || strip.contains(e.target)) {
        clear();
        focus(cell,true);
      }
    });
    ordinal.title="Select this cell · Shift+click for a range";
    ordinal.setAttribute("aria-pressed","false");
  }
  function start() {
    if (picked.size && !running()) execute(ordered());
  }
  run.onclick=start;
  reset.onclick=()=>{
    clear();
    focus(current(),true);
  };
  return {bind,clear,extend,toggle,update,start,any:()=>!!picked.size};
}
