import { $, node, button, select, grid, paint, modal, disclosure } from "./ui.js";
import { notebookName, maxNotebookCells } from "./workspace.js";
import { applyPosition } from "./session-tabs.js";
import { attachCompletion } from "./completion.js";
import { parameterBar } from "./parameter-bar.js";
import { markerNames } from "./parameters.js";

function blank(type="sql") {
  return {type,source:""};
}

// Keep rendered previews separate from the portable source document. Bound
// both DOM size and retained text across a long Run all, even on wide tables.
function previews() {
  const sizes=new Map();
  function clear(ui) {
    sizes.delete(ui);
    ui.output.replaceChildren();
    ui.output.hidden=true;
    ui.root.classList.remove("stale");
  }
  function render(ui,data) {
    clear(ui);
    let count=data.fields.length*(data.rows.length+1);
    let chars=data.fields.join("").length;
    for (const row of data.rows) for (const value of row) chars+=value?.length || 0;
    const size={count,chars};
    for (const old of sizes.values()) {count+=old.count;chars+=old.chars;}
    for (const [other,old] of sizes) {
      if (count<=60000 && chars<=5000000) break;
      count-=old.count;
      chars-=old.chars;
      clear(other);
      other.status.textContent="Preview cleared · Run again";
    }
    sizes.set(ui,size);
    ui.output.hidden=false;
    ui.output.append(grid(data.fields,data.rows,data.types));
    ui.output.firstChild.setAttribute("aria-label","Cell "+ui.ordinal.textContent+" results");
  }
  return {clear,render,reset:()=>sizes.clear()};
}

export function createNotebook({runBatch,stop,saveView,rename,changed,historyPanel,getCatalog}) {
  const name=$("notebookName"), all=$("runAll"), cells=$("nbCells"), feedback=$("nbFeedback");
  const views=new WeakMap(), results=previews();
  let book,running=false;
  const inputs=parameterBar($("nbParameters"),(key,edit)=>{
    feedback.replaceChildren();
    for (const cell of book.cells) {
      if (cell.type==="sql" && markerNames(cell.source).includes(key)) markOld(view(cell));
    }
    if (edit) changed();
  });
  const current=()=>book.cells[book.active];
  const index=cell=>book.cells.indexOf(cell);
  const view=cell=>views.get(cell);
  const mac=/Mac|iPhone|iPad/.test(navigator.platform);
  const mod=mac?"⌘":"Ctrl";
  const setStatus=(ui,text,state="")=>{
    ui.status.textContent=text;
    ui.root.dataset.state=state;
  };

  function selectCell(cell) {
    if (current()!==cell) {
      view(current())?.root.classList.remove("active");
      book.active=index(cell);
      changed();
    }
    view(cell).root.classList.add("active");
  }

  function focus(cell,command=false) {
    selectCell(cell);
    const ui=view(cell);
    (command?ui.root:ui.input).focus({preventScroll:true});
    ui.root.scrollIntoView({block:"nearest"});
  }

  function refresh() {
    inputs.show(book);
    $("nbParameters").inert=running;
    const full=book.cells.length>=maxNotebookCells;
    $("addSql").disabled=$("addText").disabled=running || full;
    const ready=book.cells.some(cell=>cell.type==="sql" && cell.source.trim());
    all.disabled=!running && !ready;
    all.title=running?"Stop execution":ready?"Run SQL cells in order":"Enter SQL to run this notebook";
    book.cells.forEach((cell,i)=>{
      const ui=view(cell);
      ui.ordinal.textContent=i+1;
      if (!ui.output.hidden) ui.output.firstChild.setAttribute("aria-label","Cell "+(i+1)+" results");
      ui.root.setAttribute("aria-label","Cell "+(i+1));
      ui.input.setAttribute("aria-label",(cell.type==="sql"?"SQL":"Text")+" cell "+(i+1));
      ui.root.classList.toggle("active",i===book.active);
      ui.up.disabled=i===0;
      ui.down.disabled=i===book.cells.length-1;
      ui.run.disabled=running || !cell.source.trim();
      ui.save.disabled=!cell.source.trim();
      ui.more.disabled=ui.kind.disabled=ui.input.readOnly=running;
      ui.insert.hidden=full || i===book.cells.length-1;
      for (const b of ui.insert.children) b.disabled=running;
    });
  }

  function insert(at,cell=blank()) {
    if (running) return;
    if (book.cells.length>=maxNotebookCells) {
      feedback.textContent="This notebook has 100 cells. Remove a cell to add another.";
      return;
    }
    feedback.replaceChildren();
    const before=book.cells[at];
    book.cells.splice(at,0,cell);
    cells.insertBefore(createCell(cell),before?view(before).root:null);
    book.active=at;
    refresh();
    focus(cell);
    changed();
  }

  function move(cell,step) {
    const to=index(cell)+step;
    if (running || !book.cells[to]) return;
    const other=book.cells[to];
    book.cells[to-step]=other;
    book.cells[to]=cell;
    if (step>0) view(other).root.after(view(cell).root);
    else view(other).root.before(view(cell).root);
    book.active=to;
    refresh();
    focus(cell,true);
    changed();
  }

  function remove(cell) {
    const at=index(cell);
    results.clear(view(cell));
    view(cell).root.remove();
    book.cells.splice(at,1);
    let placeholder;
    if (!book.cells.length) {
      placeholder=blank();
      book.cells.push(placeholder);
      cells.append(createCell(placeholder));
    }
    book.active=Math.min(at,book.cells.length-1);
    refresh();
    focus(current(),true);
    feedback.replaceChildren("Cell deleted. ",button("Undo",()=>{
      if (running) return;
      if (placeholder && current()===placeholder && !placeholder.source) {
        view(placeholder).root.remove();
        book.cells.pop();
      }
      insert(at,cell);
    }));
    changed();
  }

  function markOld(ui,label="") {
    ui.error.hidden=true;
    ui.error.textContent="";
    if (ui.output.hidden) return setStatus(ui,label);
    ui.root.classList.add("stale");
    setStatus(ui,label?label+" · stale":"Stale · Run again","stale");
  }

  function invalidate() {
    if (!book) return;
    feedback.replaceChildren();
    for (const cell of book.cells) markOld(view(cell));
  }

  async function run(selected,advance=false,forceInsert=false) {
    if (running) return;
    const queue=selected.filter(cell=>cell.type==="sql" && cell.source.trim());
    const single=selected!==book.cells;
    const origin=book;
    let cell=queue[0],failed=false;
    if (cell) {
      // Validate the requested cells before beginning a batch. An invalid
      // value must remain focusable, and no earlier cell should run first.
      const bindings=new Map();
      try {
        for (const item of queue) bindings.set(item,inputs.bind(item.source));
      } catch (error) {
        feedback.textContent=error.message;
        return;
      }
      running=true;
      feedback.replaceChildren();
      all.textContent="Stop";
      all.classList.add("stop");
      refresh();
      for (const item of queue) markOld(view(item),"Queued");
      try {
        await runBatch(async request=>{
          for (cell of queue) {
            if (origin!==book) return;
            const ui=view(cell);
            results.clear(ui);
            setStatus(ui,"Running…","running");
            const parameters=bindings.get(cell);
            const record=historyPanel.start(cell.source,book.name+" · Cell "+(index(cell)+1),parameters);
            let data;
            try {data=await request(cell.source,parameters);}
            catch (error) {if (book===origin) record(null,error);throw error;}
            if (origin!==book) return;
            record(data);
            results.render(ui,data);
            const rows=data.more?"First 200 rows":data.rows.length+(data.rows.length===1?" row":" rows");
            setStatus(ui,"✓ "+data.ms+" ms · "+rows,"done");
          }
        },"Running notebook…");
      } catch (e) {
        if (origin!==book) return;
        failed=true;
        const ui=view(cell);
        results.clear(ui);
        const stopped=e.message==="Stopped.";
        setStatus(ui,stopped?"Stopped":"Failed","failed");
        if (!stopped) {
          ui.error.hidden=false;
          ui.error.textContent=e.message;
        }
        for (const skipped of queue.slice(queue.indexOf(cell)+1)) markOld(view(skipped),"Not run");
      } finally {
        if (origin===book) {
          running=false;
          all.textContent="Run all";
          all.classList.remove("stop");
          refresh();
        }
      }
    }
    if (origin!==book) return;
    if (failed) return focus(cell);
    if (single) {
      if (!advance) return focus(selected[0]);
      const at=index(selected[0])+1;
      if (forceInsert || !book.cells[at]) return insert(at);
      focus(book.cells[at]);
    }
  }

  function shortcut(e,cell) {
    if (running || e.isComposing) return;
    const ui=view(cell), command=e.target===ui.root;
    if (!command && e.target!==ui.input) return;
    const key=e.key.toLowerCase(), at=index(cell);
    if (key==="enter" && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) {
      e.preventDefault();
      return run([cell],e.shiftKey || e.altKey,e.altKey);
    }
    if (key==="escape") focus(cell,true);
    else if (command && key==="enter") focus(cell);
    else if ((command || e.altKey) && ["arrowup","arrowdown"].includes(key)) {
      const step=key==="arrowup"?-1:1;
      if (e.shiftKey) move(cell,step);
      else if (book.cells[at+step]) focus(book.cells[at+step],command);
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && command && ["a","b"].includes(key)) {
      insert(at+(key==="b"?1:0));
    } else return;
    e.preventDefault();
  }

  function createCell(cell) {
    const root=node("section",null,"nb-cell"), strip=node("div",null,"nb-strip");
    const ordinal=node("span",null,"nb-number"), status=node("span",null,"nb-status");
    const kind=select([["sql","SQL"],["text","Text"]],cell.type);
    kind.setAttribute("aria-label","Cell type");
    const play=button("▶",()=>run([cell]),"nb-run");
    play.title="Run cell ("+mod+"+Enter)";
    play.setAttribute("aria-label","Run cell");
    status.setAttribute("role","status");
    const menu=node("div",null,"nb-menu"), more=button("⋯",null,"nb-more");
    more.title="Cell actions";
    more.setAttribute("aria-label",more.title);
    more.setAttribute("aria-expanded","false");
    const list=node("div",null,"popList");
    list.hidden=true;
    const up=button("Move up",()=>move(cell,-1)),down=button("Move down",()=>move(cell,1));
    const save=button("Save as view",()=>{more.focus();saveView(cell.source);});
    const add=offset=>insert(index(cell)+offset);
    list.append(save,button("Insert above",()=>add(0)),button("Insert below",()=>add(1)),up,down,
      button("Delete cell",()=>remove(cell)));
    menu.append(more,list);
    disclosure(more,list);
    strip.append(play,status,ordinal,kind,menu);

    const box=node("div",null,"codebox"), code=node("div",null,"code");
    const lines=node("pre",null,"nb-lines"), syntax=node("pre",null,"nb-syntax");
    const input=node("textarea"), error=node("pre",null,"nb-error"), output=node("div",null,"nb-result");
    lines.setAttribute("aria-hidden","true");
    syntax.setAttribute("aria-hidden","true");
    input.value=cell.source;
    input.maxLength=16000;
    input.autocomplete="off";
    input.autocapitalize="off";
    input.setAttribute("autocorrect","off");
    input.setAttribute("aria-keyshortcuts","Control+Enter Meta+Enter Shift+Enter Alt+Enter");
    attachCompletion(input,getCatalog);
    input.onscroll=()=>{
      syntax.scrollTop=lines.scrollTop=input.scrollTop;
      syntax.scrollLeft=input.scrollLeft;
    };
    error.hidden=output.hidden=true;
    error.setAttribute("role","alert");
    code.append(syntax,input);
    box.append(lines,code);
    const gap=node("div",null,"nb-insert");
    gap.append(button("+ Code",()=>add(1)),button("+ Text",()=>insert(index(cell)+1,blank("text"))));
    root.tabIndex=0;
    root.append(strip,box,error,output,gap);
    const ui={root,input,ordinal,kind,run:play,up,down,more,status,error,output,save,insert:gap};
    views.set(cell,ui);

    function update() {
      const sql=cell.type==="sql";
      root.dataset.type=cell.type;
      save.hidden=play.hidden=syntax.hidden=lines.hidden=!sql;
      input.spellcheck=false;
      input.wrap=sql?"off":"soft";
      input.placeholder=sql?"Write SQL, then press "+mod+"+Enter":"Write a note";
      if (sql) {
        paint(input,lines,syntax);
        box.style.height=Math.min(340,Math.max(56,cell.source.split("\n").length*21+29))+"px";
      } else {
        box.style.height="auto";
        input.style.height="auto";
        input.style.height=Math.min(420,Math.max(44,input.scrollHeight))+"px";
      }
      if (sql) input.style.height="";
    }
    ui.update=update;
    kind.onchange=()=>{
      results.clear(ui);
      markOld(ui);
      cell.type=kind.value;
      update();
      refresh();
      focus(cell);
    };
    root.addEventListener("focusin",()=>selectCell(cell));
    root.onkeydown=e=>shortcut(e,cell);
    strip.onclick=e=>{if (e.target===strip || e.target===ordinal) focus(cell,true);};
    input.oninput=()=>{
      cell.source=input.value;
      markOld(ui);
      update();
      refresh();
    };
    update();
    return root;
  }

  const body=$("nbBody");
  const selections=new WeakMap(), offsets=new WeakMap(), pending=new WeakSet();
  function remember() {
    if (!book || $("notebookPanel").hidden || pending.has(book)) return;
    offsets.set(book,body.scrollTop);
    for (const cell of book.cells) {
      const el=view(cell).input;
      selections.set(cell,{selection:[el.selectionStart,el.selectionEnd,el.selectionDirection],
        left:el.scrollLeft,top:el.scrollTop});
    }
  }
  function session() {
    remember();
    return {selections,offsets};
  }
  // Switching books rebuilds the cell DOM. Wait for layout and focus before
  // restoring both the notebook scroll and each cell's editing position.
  function resumeVisible() {
    if (!pending.has(book) || $("notebookPanel").hidden) return;
    pending.delete(book);
    for (const cell of book.cells) {
      const position=selections.get(cell);
      if (position) applyPosition(view(cell).input,position);
    }
    body.scrollTop=offsets.get(book);
  }
  function resume(saved) {
    for (const {book,top,cells} of saved) {
      offsets.set(book,top);
      pending.add(book);
      for (const {item,position} of cells) selections.set(item,position);
    }
    resumeVisible();
  }
  function restore(savedBook) {
    remember();
    for (const cell of book?.cells || []) views.delete(cell);
    book=savedBook;
    running=false;
    all.textContent="Run all";
    all.classList.remove("stop");
    name.value=book?.name || "";
    name.removeAttribute("aria-invalid");
    feedback.replaceChildren();
    cells.replaceChildren();
    results.reset();
    inputs.show(null);
    if (!book) return;
    if (offsets.has(book)) pending.add(book);
    for (const cell of book.cells) cells.append(createCell(cell));
    refresh();
  }
  function show() {
    for (const cell of book.cells) view(cell).update();
    focus(current());
    resumeVisible();
  }

  let previous;
  let width;
  new ResizeObserver(([entry])=>{
    if (!book || !entry.contentRect.width || width===entry.contentRect.width) return;
    width=entry.contentRect.width;
    for (const cell of book.cells) if (cell.type==="text") view(cell).update();
  }).observe(cells);
  name.onfocus=()=>{previous=book.name;};
  name.oninput=()=>{
    try {
      rename(book,notebookName(name.value));
      name.removeAttribute("aria-invalid");
      feedback.textContent="";
    } catch (error) {
      // A prefix typed on the way to a conflicting name is not the
      // intended rename. Roll it back before blur so the tab clicked to
      // leave this notebook is not replaced between pointerdown and click.
      if (book.name!==previous) rename(book,previous);
      name.setAttribute("aria-invalid","true");
      feedback.textContent=error.message;
    }
  };
  name.onblur=()=>{
    if (!book) return;
    if (name.hasAttribute("aria-invalid")) feedback.textContent="";
    name.value=book.name;
    name.removeAttribute("aria-invalid");
  };
  name.onkeydown=e=>{
    if (e.isComposing) return;
    if (e.key==="Enter" && name.hasAttribute("aria-invalid")) {
      e.preventDefault();
      name.select();
      return;
    }
    if (e.key==="Escape") {
      rename(book,previous);
      feedback.textContent="";
    }
    if (e.key==="Enter" || e.key==="Escape") {
      e.preventDefault();
      focus(current());
      changed();
    }
  };
  $("addSql").onclick=()=>insert(book.cells.length);
  $("addText").onclick=()=>insert(book.cells.length,blank("text"));
  all.onclick=()=>running?stop():run(book.cells);
  $("nbHelp").onclick=()=>{
    const shortcuts=node("dl",null,"nb-keys");
    for (const [keys,description] of [
      ["Ctrl + Space","Complete SQL from the catalog"],[":name","Use a parameter across SQL cells"],
      [mod+" + Enter","Run the current cell"],["Shift + Enter","Run and advance"],["Alt + Enter","Run and insert below"],
      ["Esc / Enter","Select or edit a cell"],["Alt + ↑ / ↓","Go to the previous or next cell"],
      ["Alt + Shift + ↑ / ↓","Move the cell"],["Esc then A / B","Insert above or below"],[mod+" + S","Save the project"]
    ]) shortcuts.append(node("dt",keys),node("dd",description));
    modal("Notebook shortcuts",shortcuts,node("p","Use one SELECT or WITH query per SQL cell. Run all skips notes and empty cells. It stops on the first error."),
      node("p","Save the entire workspace to keep your notebook. Results stay in this tab. Use the cell menu to save SQL as a view."));
  };
  disclosure($("newMenu"),$("newItems"));
  return {show,restore,invalidate,snapshot:()=>book,remember,session,resume,
    closeTab(item) {
      inputs.forget(item);
      if (item===book && item.parameters) restore(item);
    },
    saved(key){feedback.textContent="Saved "+key+". Run cells again to refresh results.";focus(current());}};
}
