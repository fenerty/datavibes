import {$,button} from "./dom.js";

// A heading owns every following cell up to its next sibling or ancestor.
// Keep the source list and the execution queue independent of this view.
export function sectionTree(levels) {
  const stack=[];
  return levels.map((level,index)=>{
    while (level && stack.length && stack.at(-1).level>=level) stack.pop().end=index;
    const item={level,parent:stack.at(-1),depth:stack.length,index,end:levels.length};
    if (level) stack.push(item);
    return item;
  });
}

export function notebookSections({book,view,focus,selection}) {
  const folded=new WeakSet();
  const collapse=$("nbCollapse"),expand=$("nbExpand");
  let tree=[];

  function display() {
    const items=book().cells;
    let canExpand=false,canCollapse=false;
    for (const row of tree) {
      const cell=items[row.index],ui=view(cell),parent=row.parent && items[row.parent.index];
      const hidden=!!parent && (view(parent).root.hidden || folded.has(parent));
      if (ui.root.hidden!==hidden) {
        ui.root.hidden=hidden;
        if (!hidden) ui.update();
      }
      const size=row.end-row.index-1;
      const available=!!row.level && size>0;
      ui.depth=row.depth;
      ui.fold.hidden=!available;
      if (!available) folded.delete(cell);
      const closed=folded.has(cell);
      ui.count.hidden=!closed;
      if (!available) continue;
      canExpand ||= closed;
      canCollapse ||= !closed;
      ui.fold.setAttribute("aria-expanded",String(!closed));
      ui.fold.title=closed?"Expand section":"Collapse section";
      ui.fold.setAttribute("aria-label",ui.fold.title);
      if (closed) {
        const failed=items.slice(row.index+1,row.end).some(c=>view(c).root.dataset.state==="failed");
        ui.count.textContent=size+(size===1?" cell":" cells")+" collapsed"+(failed?" · Check failed cells":"");
        ui.count.classList.toggle("failed",failed);
      }
    }
    collapse.hidden=!canCollapse;
    expand.hidden=!canExpand;
    selection.update();
  }
  function reveal(cell,redraw=false) {
    const items=book().cells;
    for (let p=tree[items.indexOf(cell)]?.parent;p;p=p.parent)
      if (folded.delete(items[p.index])) redraw=true;
    if (redraw) display();
  }
  function layout() {
    // Editing a heading or moving a cell can change its ancestors.
    tree=sectionTree(book().cells.map(cell=>view(cell).heading?.level || 0));
    reveal(book().cells[book().active],true);
  }
  function controls(cell) {
    function toggle() {
      if (!folded.delete(cell)) folded.add(cell);
      display();
      fold.focus({preventScroll:true});
    }
    const fold=button("",toggle,"nb-fold");
    const count=button("",toggle,"nb-fold-count");
    count.title="Expand section";
    fold.hidden=count.hidden=true;
    return {fold,count};
  }
  collapse.onclick=()=>{
    const items=book().cells;
    let target=tree[book().active];
    while (target.parent) target=target.parent;
    for (const row of tree) if (row.level) folded.add(items[row.index]);
    display();
    focus(items[target.index],true);
  };
  expand.onclick=()=>{
    for (const cell of book().cells) folded.delete(cell);
    display();
    focus(book().cells[book().active],true);
  };
  return {layout,controls,reveal,forget(item){for (const cell of item.cells) folded.delete(cell);}};
}
