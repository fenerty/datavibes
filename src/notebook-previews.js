import {resultPane} from "./result-pane.js";

// The cell object belongs to the open workspace. Never attach output to a
// saved cell, or keep a detached editor or its chart observers alive.
export function notebookPreviews(changed,saveChart,setStatus) {
  const entries=new Map();
  let evicted=new WeakSet();
  function release(ui) {
    ui.dispose?.();
    ui.dispose=null;
    ui.output.replaceChildren();
    ui.output.hidden=ui.error.hidden=true;
    ui.error.textContent="";
    ui.root.classList.remove("stale");
    ui.completed=null;
  }
  function clear(ui) {
    entries.delete(ui.cell);
    evicted.delete(ui.cell);
    release(ui);
  }
  function mount(ui,entry) {
    entry.ui=ui;
    ui.completed=entry.time;
    if (entry.error!==undefined) {
      ui.error.hidden=false;
      ui.error.textContent=entry.error;
      return;
    }
    const cell=entry.full?ui.cell:null;
    ui.output.hidden=false;
    ui.output.append(resultPane(entry.data,cell,changed,{saveChart:cell?viz=>saveChart(cell,viz):null,
      onDispose:fn=>{ui.dispose=fn;},previous:()=>ui.root.classList.contains("stale")}));
  }
  function record(ui,entry) {
    clear(ui);
    entry.time=new Date();
    let count=entry.count, chars=entry.chars;
    for (const old of entries.values()) {count+=old.count;chars+=old.chars;}
    for (const [cell,old] of entries) {
      if (count<=60000 && chars<=5000000) break;
      count-=old.count;
      chars-=old.chars;
      entries.delete(cell);
      evicted.add(cell);
      if (old.ui) {
        release(old.ui);
        setStatus(old.ui,"Preview cleared · Run again");
      }
    }
    entries.set(ui.cell,entry);
    mount(ui,entry);
  }
  function render(ui,data,cell) {
    const count=data.fields.length*(data.rows.length+1);
    let chars=data.fields.join("").length;
    for (const row of data.rows) for (const value of row) chars+=value?.length || 0;
    record(ui,{count,chars,data,full:!!cell});
  }
  function failure(ui,error) {
    record(ui,{count:1,chars:error.length,error});
  }
  function detach(ui) {
    const entry=entries.get(ui.cell);
    if (!entry) return;
    entry.label=ui.label;
    entry.state=ui.root.dataset.state;
    entry.ui=null;
    release(ui);
  }
  function resume(ui) {
    const entry=entries.get(ui.cell);
    if (entry) {
      ui.root.classList.toggle("stale",entry.state==="stale");
      mount(ui,entry);
      setStatus(ui,entry.label,entry.state);
    } else if (evicted.has(ui.cell)) setStatus(ui,"Preview cleared · Run again");
  }
  function forget(book) {
    for (const cell of book.cells) {
      entries.delete(cell);
      evicted.delete(cell);
    }
  }
  function reset(inactiveOnly=false) {
    for (const [cell,entry] of entries) {
      if (inactiveOnly && entry.ui) continue;
      if (entry.ui) release(entry.ui);
      entries.delete(cell);
    }
    evicted=new WeakSet();
  }
  return {clear,render,failure,detach,resume,forget,reset};
}
