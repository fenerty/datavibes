import {endSnippet,snippetSelected} from "./snippet-insert.js";
import {notebookSelection} from "./notebook-selection.js";
import {findDialog} from "./notebook-find.js";
import {formatInput,formatShortcut} from "./format-action.js";
import { $, node, button, select, paint, modal, disclosure, action, dismiss, download } from "./ui.js";
import { insertText } from "./dom.js";
import { writeNotebookSource } from "./notebook-source.js";
import { noteHeading,noteBlocks } from "./notebook-notes.js";
import {notebookSections} from "./notebook-sections.js";
import {titleControls} from "./notebook-title.js";
import { gotoError, diagnosticAtLine } from "./editor-error.js";
import { notebookPreviews } from "./notebook-previews.js";
import { notebookName, maxNotebookCells } from "./workspace.js";
import { applyPosition } from "./session-tabs.js";
import { attachCompletion } from "./completion.js";
import { parameterBar } from "./parameter-bar.js";
import { markerNames } from "./parameters.js";

import {notebookPython,rowCount} from "./notebook-python.js";

const languageName=cell=>({sql:"SQL",python:"Python",text:"Text"})[cell.type];
function blank(type="sql") {
  return {type,source:""};
}

export function createNotebook({getSnippets,openSnippets,runBatch,stop,saveView,rename,changed,historyPanel,getCatalog,checkpoint,validateChanges}) {
  const name=$("notebookName"), all=$("runAll"), cells=$("nbCells"), feedback=$("nbFeedback");
  const views=new WeakMap(), results=notebookPreviews(changed,(cell,viz)=>{
    validateChanges({...book,cells:book.cells.map(c=>c===cell?{...c,viz}:c)});
    if (viz) cell.viz=viz;
    else delete cell.viz;
    changed(true);
  },setStatus);
  const outline=$("nbIndex"), steps=$("nbSteps"), toggle=$("nbOutline");
  // Chromium may send Undo to the last edited field when the focused
  // title or editor has no native history. Never change a different cell.
  document.addEventListener("beforeinput",event=>{
    const active=document.activeElement;
    if ((event.inputType==="historyUndo" || event.inputType==="historyRedo") &&
        active!==event.target && (cells.contains(event.target) || active?.matches(".nb-title-edit")))
      event.preventDefault();
  });
  let book,running=false,undoButton;
  function invalidateUndo(){
    if (undoButton && feedback.contains(undoButton)) feedback.replaceChildren();
    undoButton=null;
  }
  const python=notebookPython({runBatch,clear:clearOutputs,stale:markStale,getBook:()=>book,view:cell=>views.get(cell),
    forgetTable(){
      for(const item of book.cells){
        const ui=view(item);
        if (ui.readsPython || ui.published) markOld(ui);
      }
    }});
  function clearOutputs(){
    if (!book || running) return;
    invalidateUndo();
    for(const cell of book.cells){results.clear(view(cell));markOld(view(cell));}
    sections.layout();
    feedback.replaceChildren();
  }
  function markStale(){
    if(book) for(const cell of book.cells) markOld(view(cell));
  }
  function interrupt(){
    python.reset();
    markStale();
    stop();
  }
  // Rendering Markdown and removing an empty title can change cell
  // height. Keep the click target in place through pointer release.
  let pressing=false,pendingLayout;
  $("nbBody").addEventListener("pointerdown",()=>{pressing=true;},true);
  function afterPress(update) {
    if (pressing) pendingLayout=update;
    else update();
  }
  function release() {
    pressing=false;
    if (pendingLayout) requestAnimationFrame(pendingLayout);
    pendingLayout=null;
  }
  document.addEventListener("pointerup",release,true);
  document.addEventListener("pointercancel",release,true);
  window.addEventListener("blur",release);
  const inputs=parameterBar($("nbParameters"),(key,edit)=>{
    feedback.replaceChildren();
    for (const cell of book.cells) {
      if (cell.type==="sql" && markerNames(cell.source).includes(key)) {
        python.edited(cell);
        markOld(view(cell));
      }
    }
    if (edit) changed(true);
  });
  const current=()=>book.cells[book.active];
  const index=cell=>book.cells.indexOf(cell);
  const view=cell=>views.get(cell);
  const mac=/Mac|iPhone|iPad/.test(navigator.platform);
  const mod=mac?"⌘":"Ctrl", alt=mac?"Option":"Alt";
  const picks=notebookSelection({book:()=>book,view,focus,running:()=>running,mod,
    execute:items=>run(items,{subset:true})});
  const sections=notebookSections({book:()=>book,view,focus,selection:picks});
  function setStatus(ui,text,state="") {
    ui.label=text;
    ui.status.textContent=text;
    ui.status.removeAttribute("title");
    if (ui.completed) {
      const time=ui.completed;
      const stamp=node("time",time.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}));
      stamp.dateTime=time.toISOString();
      ui.status.title="Run at "+time.toLocaleString();
      ui.status.append(" · ",stamp);
    }
    ui.root.dataset.state=state;
    if (ui.step) {
      ui.step.dataset.state=state;
      ui.step.lastChild.textContent=ui.status.textContent;
    }
  }

  function drawOutline() {
    if (outline.hidden) return;
    const entries=book.cells.map((cell,i)=>{
      const ui=view(cell);
      if (!ui.step) {
        const entry=button("",()=>focus(cell,cell.type==="text"));
        entry.append(node("span"),node("span"),node("small"));
        ui.step=entry;
      }
      const heading=ui.heading?.text;
      const line=cell.title || heading || cell.source.trim().split("\n",1)[0] || languageName(cell);
      ui.step.firstChild.textContent=i+1;
      const caption=line.slice(0,128)+(heading && heading!==line?" · "+heading.slice(0,128):"");
      ui.step.children[1].textContent=caption;
      ui.step.children[1].title=caption;
      ui.step.children[1].style.paddingLeft=ui.depth*8+"px";
      ui.step.classList.toggle("heading",!!ui.heading);
      ui.step.lastChild.textContent=ui.status.textContent;
      ui.step.dataset.state=ui.root.dataset.state || "";
      ui.step.setAttribute("aria-current",String(i===book.active));
      return ui.step;
    });
    if (entries.length!==steps.childElementCount || entries.some((item,i)=>item!==steps.children[i]))
      steps.replaceChildren(...entries);
  }
  function toggleOutline(open) {
    outline.hidden=!open;
    toggle.setAttribute("aria-expanded",String(open));
    if (open) {
      drawOutline();
      steps.querySelector("[aria-current=true]")?.focus();
    }
  }
  toggle.onclick=()=>toggleOutline(outline.hidden);
  $("nbHideIndex").onclick=()=>{toggleOutline(false);toggle.focus();};
  outline.onkeydown=e=>{
    if (e.key==="Escape") {e.preventDefault();$("nbHideIndex").click();}
  };

  function selectCell(cell) {
    if (current()!==cell) {
      view(current())?.root.classList.remove("active");
      view(current())?.step?.setAttribute("aria-current","false");
      book.active=index(cell);
      view(cell).step?.setAttribute("aria-current","true");
      changed();
    }
    $("nbSnippets").hidden=cell.type!=="sql";
    view(cell).root.classList.add("active");
  }

  function focus(cell,command=false) {
    if (!outline.hidden && getComputedStyle(outline).position==="absolute") toggleOutline(false);
    sections.reveal(cell);
    selectCell(cell);
    const ui=view(cell);
    if (!command) ui.edit();
    (command?ui.root:ui.input).focus({preventScroll:true});
    ui.root.scrollIntoView({block:"nearest"});
  }

  function refresh() {
    inputs.show(book);
    sections.layout();
    $("nbParameters").inert=running;
    const full=book.cells.length>=maxNotebookCells;
    $("addSql").disabled=$("addText").disabled=running || full;
    python.update(running);
    const ready=book.cells.some(cell=>cell.type!=="text" && cell.source.trim());
    all.disabled=!running && !ready;
    $("nbSnippets").hidden=current().type!=="sql";
    $("nbFile").disabled=$("nbRunOptions").disabled=$("nbClearOutputs").disabled=running;
    all.setAttribute("aria-keyshortcuts",running?"":"Alt+Shift+Enter");
    all.title=running?"Stop execution":ready?"Run code cells in order ("+alt+" + Shift + Enter)":"Enter code to run this notebook";
    book.cells.forEach((cell,i)=>{
      const ui=view(cell);
      ui.ordinal.textContent=i+1;
      ui.ordinal.disabled=running;
      ui.title.disabled=running;
      ui.ordinal.setAttribute("aria-label","Select cell "+(i+1));
      if (!ui.output.hidden) ui.output.firstChild.setAttribute("aria-label","Cell "+(i+1)+" results");
      ui.root.setAttribute("aria-label","Cell "+(i+1));
      ui.input.setAttribute("aria-label",languageName(cell)+" cell "+(i+1));
      ui.root.classList.toggle("active",i===book.active);
      ui.up.disabled=i===0;
      ui.down.disabled=i===book.cells.length-1;
      ui.above.disabled=i===0;
      ui.run.disabled=running || !cell.source.trim();
      ui.save.disabled=ui.bind.disabled=!cell.source.trim();
      ui.more.disabled=ui.kind.disabled=ui.input.readOnly=running;
      ui.insert.hidden=full || i===book.cells.length-1;
      for (const b of ui.insert.children) b.disabled=running;
    });
    drawOutline();
  }

  function insert(at,cell=blank(python.language)) {
    if (running) return;
    if (book.cells.length>=maxNotebookCells) {
      feedback.textContent="This notebook has 100 cells. Remove a cell to add another.";
      return;
    }
    feedback.replaceChildren();
    picks.clear();
    const before=book.cells[at];
    book.cells.splice(at,0,cell);
    cells.insertBefore(createCell(cell),before?view(before).root:null);
    book.active=at;
    refresh();
    focus(cell);
    changed(true);
  }

  function move(cell,step) {
    const to=index(cell)+step;
    if (running || !book.cells[to]) return;
    feedback.replaceChildren();
    picks.clear();
    const other=book.cells[to];
    book.cells[to-step]=other;
    book.cells[to]=cell;
    if (step>0) view(other).root.after(view(cell).root);
    else view(other).root.before(view(cell).root);
    book.active=to;
    refresh();
    focus(cell,true);
    changed(true);
  }

  function remove(cell) {
    picks.clear();
    python.edited(cell);
    const at=index(cell);
    results.clear(view(cell));
    view(cell).root.remove();
    book.cells.splice(at,1);
    let placeholder;
    if (!book.cells.length) {
      placeholder=blank(python.language);
      book.cells.push(placeholder);
      cells.append(createCell(placeholder));
    }
    book.active=Math.min(at,book.cells.length-1);
    refresh();
    focus(current(),true);
    feedback.replaceChildren("Cell deleted. ",button("Undo",()=>{
      if (running) return;
      if (placeholder && current()===placeholder && !placeholder.source && !placeholder.title) {
        view(placeholder).root.remove();
        book.cells.pop();
      }
      insert(at,cell);
    }));
    changed(true);
  }

  function markOld(ui,label="") {
    if (!ui.error.hidden) results.clear(ui);
    if (ui.output.hidden) return setStatus(ui,label);
    ui.root.classList.add("stale");
    setStatus(ui,label?label+" · stale":"Stale · Run again","stale");
  }

  function invalidate() {
    results.reset(true);
    python.reset();
    if (!book) return;
    feedback.replaceChildren();
    for (const cell of book.cells) markOld(view(cell));
    sections.layout();
  }

  function runText(cell) {
    if (running || cell.type!=="sql") return;
    const input=view(cell).input;
    let {selectionStart:start,selectionEnd:end}=input;
    const selected=start!==end && !snippetSelected(input);
    if (!selected) {
      start=input.value.slice(0,start).lastIndexOf("\n")+1;
      end=input.value.indexOf("\n",end);
      if (end<0) end=input.value.length;
    }
    const source=input.value.slice(start,end);
    if (!source.trim()) {
      feedback.textContent="Select SQL or place the cursor on a line with a query.";
      return focus(cell);
    }
    const line=input.value.slice(0,start).split("\n").length;
    const label=selected?"Selection":"Line "+line;
    return run([cell],{portion:{source,start,line,label,selected}});
  }

  async function run(selected,{advance=false,forceInsert=false,capture=false,portion,subset=false,range=false}={}) {
    if (running) return;
    invalidateUndo();
    const queue=selected.filter(cell=>cell.type!=="text" && cell.source.trim());
    if (!queue.length && (range || subset || selected===book.cells || selected.length!==1)) {
      feedback.textContent="No code to run in this range.";
      return;
    }
    const single=!range && !subset && selected!==book.cells && selected.length===1;
    const origin=book;
    let cell=queue[0],failure;
    if (cell) {
      // Validate the requested cells before beginning a batch. An invalid
      // value must remain focusable, and no earlier cell should run first.
      const bindings=new Map();
      try {
        for (const item of queue) if(item.type==="sql") bindings.set(item,inputs.bind(portion?.source ?? item.source));
      } catch (error) {
        feedback.textContent=error.message;
        return;
      }
      const native=queue.filter(c=>c.type==="python");
      const grant=native.length?await python.authorize(native):null;
      if(origin!==book || (native.length && !grant)) return;
      running=true;
      feedback.replaceChildren();
      all.textContent="Stop";
      all.classList.add("stop");
      refresh();
      for (const item of queue) markOld(view(item),"Queued");
      try {
        await runBatch(async (_request,closed,engine)=>{
          for (cell of queue) {
            if (origin!==book) return;
            const ui=view(cell);
            results.clear(ui);
            setStatus(ui,"Running…","running");
            if(closed()) throw Error("Stopped.");
            if(cell.type==="python"){
              const start=performance.now();
              const {text,table,order}=await python.execute(cell,grant,engine);
              if(origin!==book || closed()) throw Error("Stopped.");
              ui.published=!!table;
              if(table){
                for(const other of book.cells) if(other!==cell && view(other).readsPython) markOld(view(other));
                results.render(ui,{...table,rows:table.rows.slice(0,200),more:table.rows.length>200},null);
              }
              if(text){
                ui.output.hidden=false;
                ui.output.prepend(node("pre",text,"nb-stdout"));
              }
              setStatus(ui,"✓ ["+order+"] · "+Math.round(performance.now()-start)+" ms"+(table?" · python.result · "+rowCount(table):""),"done");
              continue;
            }
            const parameters=bindings.get(cell);
            const statement=portion ?? cell;
            const record=historyPanel.start(statement.source,book.name+" · Cell "+(index(cell)+1),parameters,
              {sourceType:"notebook",selection:!!portion,scope:portion?.label});
            let data;
            // A conversion error can quote a value from python.result.
            // Keep the diagnostic in the cell, outside query history.
            const privateTable=python.hasTable;
            try {data=await python.sql(engine,statement,parameters,capture);}
            catch (error) {
              if (book===origin) record(null,privateTable && error.message!=="Stopped."?
                Error("Inspect the failed notebook cell. Error details may contain Python values."):error);
              throw error;
            }
            if (origin!==book) return;
            record(data);
            ui.readsPython=data.depends?.includes("python.result");
            results.render(ui,data,portion?null:cell);
            const rows=data.more?"First 200 rows":data.rows.length+(data.rows.length===1?" row":" rows");
            setStatus(ui,"✓ "+(portion?portion.label+" · ":"")+data.ms+" ms · "+(capture?rowCount(python.transfer)+" for Python":rows),"done");
          }
        },"Running notebook…");
      } catch (e) {
        if (origin!==book) return;
        failure=e;
        const ui=view(cell);
        results.clear(ui);
        const stopped=e.message==="Stopped.";
        const line=e.location?.line;
        const cellLine=line?line+(portion?.line ?? 1)-1:portion?.line;
        const scope=portion?.selected?"Selection · ":"";
        if (!stopped) results.failure(ui,portion && line?diagnosticAtLine(e.message,cellLine):e.message);
        setStatus(ui,stopped?"Stopped":scope+"Failed"+(cellLine?" · Line "+cellLine:""),"failed");
        for (const skipped of queue.slice(queue.indexOf(cell)+1)) markOld(view(skipped),"Not run");
      } finally {
        grant?.finish();
        if (origin===book) {
          running=false;
          all.textContent="Run all";
          all.classList.remove("stop");
          refresh();
        }
      }
    }
    if (origin!==book) return;
    if (failure) {
      const ui=view(cell);
      const reveal=()=>{
        focus(cell);
        if (ui.root.dataset.state==="failed") gotoError(ui.input,failure,portion?.start ?? 0);
        // Center the failure in the notebook without scrolling the app header away.
        const rect=ui.root.getBoundingClientRect();
        body.scrollTop+=rect.top-body.getBoundingClientRect().top-Math.max(0,(body.clientHeight-rect.height)/2);
      };
      feedback.replaceChildren(button("Cell "+(index(cell)+1)+(failure.message==="Stopped."?" stopped":" failed"),reveal));
      if (!portion) {
        const retry=subset?button("Retry selected",()=>run(queue.slice(queue.indexOf(cell)),{subset:true})):
          button("Run from here",()=>run(book.cells.slice(index(cell))));
        retry.dataset.retry="";
        feedback.append(retry);
      }
      reveal();
      return;
    }
    if (!single && selected!==book.cells && document.activeElement===document.body && selected.length)
      focus(subset?queue[0]:selected[0],subset || selected[0].type==="text");
    if (single) {
      if (!advance) return focus(selected[0]);
      const at=index(selected[0])+1;
      if (forceInsert || !book.cells[at]) return insert(at);
      focus(book.cells[at]);
    }
  }

  function runRange(cell,above) {
    const at=index(cell);
    return run(above?book.cells.slice(0,at):book.cells.slice(at),{range:true});
  }

  function shortcut(e,cell) {
    if (running || e.isComposing) return;
    const ui=view(cell), command=e.target===ui.root;
    if (!command && e.target!==ui.input) return;
    const key=e.key.toLowerCase(), at=index(cell);
    if (cell.type==="sql" && formatShortcut(e)) {
      e.preventDefault();
      return formatInput(ui.input);
    }
    const arrow=key==="arrowup" || key==="arrowdown";
    if (e.altKey && (arrow || key==="enter")) {
      // Only exact chords may execute code or change the document.
      if (e.metaKey || (e.ctrlKey && (e.shiftKey || !arrow))) return;
      e.preventDefault();
      if (e.repeat && (e.ctrlKey || e.shiftKey || !arrow)) return;
      if (e.ctrlKey) return move(cell,key==="arrowup"?-1:1);
      if (e.shiftKey) return arrow?runRange(cell,key==="arrowup"):run(book.cells);
      if (!arrow) return run([cell],{advance:true,forceInsert:true});
    }
    if (key==="enter" && (e.ctrlKey || e.metaKey || e.shiftKey)) {
      e.preventDefault();
      if ((e.ctrlKey || e.metaKey) && e.shiftKey) return runText(cell);
      if (command && picks.any() && (e.ctrlKey || e.metaKey)) return picks.start();
      return run([cell],{advance:e.shiftKey});
    }
    if (!command && cell.type==="python" && key==="enter") {
      const input=ui.input;
      const line=input.value.slice(0,input.selectionStart).split("\n").at(-1);
      const indent=line.match(/^[ \t]*/)[0]+(line.trimEnd().endsWith(":")?"    ":"");
      if(indent && input.value.length-(input.selectionEnd-input.selectionStart)+indent.length+1<=input.maxLength){
        e.preventDefault();
        insertText(input,input.selectionStart,input.selectionEnd,"\n"+indent);
      }
      return;
    }
    if (command && key==="escape" && picks.any()) picks.clear();
    else if (key==="escape") focus(cell,true);
    else if (command && key===" " && !e.repeat) picks.toggle(cell);
    else if (command && key==="h" && !e.altKey && !e.ctrlKey && !e.metaKey) $("nbHelp").click();
    else if (command && key==="enter") focus(cell);
    else if ((command || e.altKey) && arrow) {
      const step=key==="arrowup"?-1:1;
      let target=at+step;
      while (book.cells[target] && view(book.cells[target]).root.hidden) target+=step;
      if (e.shiftKey && command && book.cells[target]) picks.extend(book.cells[target]);
      else if (book.cells[target]) focus(book.cells[target],command);
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && command && ["a","b"].includes(key)) {
      insert(at+(key==="b"?1:0));
    } else return;
    e.preventDefault();
  }

  function createCell(cell) {
    const root=node("section",null,"nb-cell"), strip=node("div",null,"nb-strip");
    const ordinal=button("",null,"nb-number"), status=node("span",null,"nb-status");
    const kind=select([["sql","SQL"],["python","Python"],["text","Text"]],cell.type);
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
    const selected=button("Run selected text",()=>runText(cell));
    selected.title=mod+" + Shift + Enter · With no selection, run the current line";
    const above=button("Run All Above",()=>runRange(cell,true));
    const below=button("Run All Below",()=>runRange(cell,false));
    for (const [action,chord,hint] of [
      [above,"Alt+Shift+ArrowUp","Exclude this cell"],[below,"Alt+Shift+ArrowDown","Include this cell"],
      [up,"Control+Alt+ArrowUp","Move up"],[down,"Control+Alt+ArrowDown","Move down"]
    ]) {
      action.setAttribute("aria-keyshortcuts",chord);
      action.title=hint+" ("+chord.replace("Alt",alt).replace("Control","Ctrl").replace("ArrowUp","↑").replace("ArrowDown","↓")+")";
    }
    const save=button("Save as view",()=>{more.focus();saveView(cell.source);});
    const bind=button("Run for Python",()=>run([cell],{capture:true}));
    const add=offset=>insert(index(cell)+offset);
    const format=button("Format SQL",()=>formatInput(input));
    format.title=mod+" + Shift + F";
    const label=titleControls(cell,more,afterPress,title=>{
      if (!book?.cells.includes(cell) || running) return;
      validateChanges({...book,cells:book.cells.map(c=>c===cell?{...c,title}:c)});
      if (title) cell.title=title;
      else delete cell.title;
      drawOutline();
      changed(true);
    },message=>{feedback.textContent=message;});
    const {fold,count}=sections.controls(cell);
    const editNote=button("Edit text",()=>focus(cell),"nb-edit-note");
    list.append(selected,above,below,bind,save,format,label.action,button("Insert above",()=>add(0)),button("Insert below",()=>add(1)),up,down,
      button("Delete cell",()=>remove(cell)));
    menu.append(more,list);
    disclosure(more,list);
    strip.append(fold,play,editNote,status,ordinal,label.title,kind,menu);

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
    attachCompletion(input,getCatalog,undefined,getSnippets);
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
    const note=node("div",null,"nb-note");
    note.hidden=true;
    root.append(strip,box,note,count,error,output,gap);
    const ui={cell,root,input,ordinal,kind,run:play,up,down,above,below,more,status,error,output,save,bind,insert:gap,note,
      fold,count,title:label.title};
    views.set(cell,ui);

    function renderNote() {
      const formatted=cell.type==="text" && cell.source && noteBlocks(cell.source);
      editNote.hidden=note.hidden=!formatted;
      box.hidden=!!formatted;
      if (formatted) note.replaceChildren(formatted);
      else note.replaceChildren();
    }
    note.ondblclick=()=>focus(cell);
    input.onblur=()=>{
      if (cell.type!=="text") return;
      afterPress(()=>{if (root.isConnected && input!==document.activeElement) renderNote();});
    };
    ui.edit=()=>{
      if (!note.hidden) {
        note.hidden=editNote.hidden=true;
        box.hidden=false;
        update();
      }
    };
    function update() {
      const sql=cell.type==="sql";
      ui.heading=cell.type==="text"?noteHeading(cell.source):undefined;
      root.dataset.type=cell.type;
      selected.hidden=save.hidden=format.hidden=!sql;
      input.setAttribute("aria-keyshortcuts","Control+Enter Meta+Enter Shift+Enter Alt+Enter"+
        (sql?" Control+Shift+Enter Meta+Shift+Enter":""));
      bind.hidden=!sql || !window.localNotebook;
      play.hidden=syntax.hidden=lines.hidden=cell.type==="text";
      input.spellcheck=false;
      input.wrap=cell.type!=="text"?"off":"soft";
      input.placeholder=cell.type==="python"?"Write Python, then press "+mod+"+Enter":sql?"Write SQL, then press "+mod+"+Enter":"Write a note. Use # for a heading or - for a list.";
      if (cell.type!=="text") {
        paint(input,lines,syntax,cell.type);
        box.style.height=Math.min(340,Math.max(56,cell.source.split("\n").length*21+29))+"px";
      } else {
        box.style.height="auto";
        input.style.height="auto";
        input.style.height=Math.min(420,Math.max(44,input.scrollHeight))+"px";
      }
      if (cell.type!=="text") input.style.height="";
    }
    ui.update=update;
    ui.renderNote=renderNote;
    kind.onchange=()=>{
      invalidateUndo();
      feedback.replaceChildren();
      python.edited(cell);
      ui.readsPython=ui.published=false;
      results.clear(ui);
      markOld(ui);
      cell.type=kind.value;
      if (cell.type!=="sql") delete cell.viz;
      renderNote();
      update();
      refresh();
      focus(cell);
      changed(true);
    };
    root.addEventListener("focusin",()=>selectCell(cell));
    root.onkeydown=e=>shortcut(e,cell);
    picks.bind(cell,{root,ordinal,strip});
    input.oninput=()=>{
      // A native history event in another control can reach a cell without
      // changing its text. Keep the reviewed edit undoable in that case.
      if (cell.source===input.value) return;
      invalidateUndo();
      python.edited(cell);
      if (!cell.viz?.items) delete cell.viz;
      cell.source=input.value;
      markOld(ui);
      update();
      refresh();
    };
    update();
    renderNote();
    return root;
  }

  const body=$("nbBody");
  const selections=new WeakMap(), offsets=new WeakMap(), pending=new WeakSet();
  function remember() {
    if (!book || $("notebookPanel").hidden || pending.has(book)) return;
    offsets.set(book,body.scrollTop);
    for (const cell of book.cells) {
      const el=view(cell).input;
      selections.set(cell,{selection:snippetSelected(el)?[el.selectionStart,el.selectionStart,"none"]:[el.selectionStart,el.selectionEnd,el.selectionDirection],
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
  function restore(savedBook,switching=false) {
    picks.clear();
    invalidateUndo();
    python.reset();
    remember();
    if (!switching || window.localNotebook) results.reset();
    for (const cell of book?.cells || []) {
      results.detach(view(cell));
      views.delete(cell);
    }
    book=savedBook;
    running=false;
    all.textContent="Run all";
    all.classList.remove("stop");
    name.value=book?.name || "";
    name.removeAttribute("aria-invalid");
    feedback.replaceChildren();
    cells.replaceChildren();
    steps.replaceChildren();
    toggleOutline(false);
    inputs.show(null);
    if (!book) return;
    if (offsets.has(book)) pending.add(book);
    for (const cell of book.cells) {
      cells.append(createCell(cell));
      results.resume(view(cell));
    }
    refresh();
  }
  function show() {
    for (const cell of book.cells) view(cell).update();
    focus(current(),!view(current()).note.hidden);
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
    if (previous!==book.name) checkpoint("Renamed "+book.name);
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
  function applyChanges(origin,edits,undo=false,priorParameters) {
    if (origin!==book || running) throw Error("Reopen Find in the current notebook.");
    const updates=new Map();
    for (const {cell,before,after,viz} of edits) {
      if (!book.cells.includes(cell) || cell.source!==(undo?after:before))
        throw Error("The notebook changed. Review the matches again.");
      updates.set(cell,{...cell,source:undo?before:after,viz:undo?viz:cell.viz?.items?cell.viz:undefined});
    }
    const next=book.cells.map(cell=>updates.get(cell) || cell);
    // A batch can replace the entire set of parameters. The bounded cache
    // for ordinary typing cannot hold both sets. Save only names and types.
    const previous=book.parameters?.map(({name,type})=>({name,type}));
    const parameters=undo?priorParameters:inputs.preview(book,next);
    validateChanges({...book,cells:next,parameters});
    dismiss();
    invalidateUndo();
    const restore=[];
    for (const edit of edits) {
      const {cell}=edit,ui=view(cell);
      if (!undo) restore.push({...edit,viz:cell.viz});
      python.edited(cell);
      cell.source=updates.get(cell).source;
      if (updates.get(cell).viz) cell.viz=updates.get(cell).viz;
      else delete cell.viz;
      // Retire the native undo stack of each changed textarea so one
      // Ctrl+Z cannot replay only part of a multi-cell edit.
      endSnippet(ui.input);
      ui.input.replaceWith(ui.input);
      ui.input.value=cell.source;
      markOld(ui);
      ui.update();
      if (cell.type==="text") ui.renderNote();
    }
    book.parameters=parameters;
    refresh();
    const first=edits[0].cell;
    focus(first,first.type==="text");
    if (undo) feedback.textContent="Replacement undone.";
    else {
      undoButton=button("Undo",()=>{
        if (!feedback.contains(undoButton) || running) return;
        try {applyChanges(origin,restore,true,previous);}
        catch (error) {feedback.textContent=error.message;}
      });
      feedback.replaceChildren("Updated "+edits.length+(edits.length===1?" cell. ":" cells. "),undoButton);
    }
    changed(true);
  }
  function find() {
    if (!book || running) return;
    const input=view(current()).input;
    const selection=input.value.slice(input.selectionStart,input.selectionEnd);
    findDialog(book,selection.length<=500 && !selection.includes("\n")?selection:"",reveal,applyChanges,{cell:current(),start:input.selectionStart});
  }
  $("nbFind").onclick=find;
  document.addEventListener("keydown",e=>{
    if (!book || running || $("notebookPanel").hidden || !$("homePanel").hidden || document.querySelector("dialog[open]") ||
        e.isComposing || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return;
    if (e.key.toLowerCase()==="f") {
      e.preventDefault();
      find();
    } else if (e.key.toLowerCase()==="z" && undoButton?.isConnected &&
        (e.target===undoButton || cells.contains(e.target) && e.target.matches(".nb-cell,.nb-cell textarea"))) {
      e.preventDefault();
      undoButton.click();
    }
  });
  $("addSql").onclick=()=>insert(book.cells.length);
  $("addText").onclick=()=>insert(book.cells.length,blank("text"));
  disclosure($("nbFile"),$("nbFileMenu"));
  disclosure($("nbRunOptions"),$("nbRunMenu"));
  $("nbClearOutputs").onclick=clearOutputs;
  $("nbSnippets").onclick=()=>openSnippets(view(current()).input);
  $("nbExport").onclick=()=>{
    const filename=book.name.replace(/[^a-z0-9 _.-]/gi,"_")+".ipynb";
    modal("Export notebook",node("h3",filename,"projectName"),
      node("p","Download SQL, Python, Markdown and cell titles, including collapsed sections and unfinished edits. Results, chart settings, parameter definitions and input files stay here."),
      node("p","Check titles, notes, SQL and Python for private values before sharing."));
    action("Cancel",dismiss);
    action("Download .ipynb",()=>{
      download(new Blob([writeNotebookSource(book)],{type:"application/json"}),filename);
      dismiss();
    },"accent");
  };
  all.onclick=()=>running?interrupt():run(book.cells);
  $("nbHelp").onclick=()=>{
    const shortcuts=node("dl",null,"nb-keys");
    for (const [keys,description] of [
      [mod+" + F","Find and replace across cells"],
      ["Ctrl + Space","Complete SQL from the catalog"],[":name","Use a parameter across SQL cells"],
      [mod+" + Shift + F","Format SQL or a selection"],
      [mod+" + Shift + Enter","Run selected SQL or the current line"],
      [mod+" + Enter","Run the selection in command mode or the current cell in the editor"],
      [mod+" + click","Add or remove cells outside the editor"],
      ["Esc then Space","Toggle a cell with the keyboard"],["Shift + ↑ / ↓","Extend the selection in command mode"],
      ["Esc then H","Show these shortcuts"],["Esc","Leave editing or clear the selection"],["Shift + Enter","Run and advance"],[alt+" + Enter","Run and insert below"],
      ["Enter","Edit the focused cell"],[alt+" + ↑ / ↓","Go to the previous or next cell"],
      [alt+" + Shift + ↑","Run All Above"],[alt+" + Shift + ↓","Run All Below"],
      [alt+" + Shift + Enter","Run all"],["Ctrl + "+alt+" + ↑ / ↓","Move the cell"],["Esc then A / B","Insert above or below"],[mod+" + S","Save the project"]
    ]) shortcuts.append(node("dt",keys),node("dd",description));
    modal("Notebook shortcuts",shortcuts,node("p","Use one SELECT or WITH query per SQL cell. Run all skips notes and empty cells. It stops on the first error."),
      node("p","Run All Below includes this cell. Run All Above excludes it. Open the outline to jump between cells. In text cells, use # for headings and - or 1. for lists."),
      node("p","Save the entire workspace to keep your notebook. Results stay in this tab. Use the cell menu to save SQL as a view."));
  };
  disclosure($("newMenu"),$("newItems"));
  function reveal(cell,hit) {
    focus(cell);
    const input=view(cell).input;
    gotoError(input,{location:hit});
    if (cell.type==="text" && input.scrollHeight>input.clientHeight) {
      // Notes wrap. Measure the prefix at the editor's width so a match in
      // a long paragraph is visible even when there are no newline characters.
      const mirror=node("div",input.value.slice(0,hit.start));
      const marker=node("span","\u200b");
      const style=getComputedStyle(input);
      Object.assign(mirror.style,{position:"fixed",visibility:"hidden",font:style.font,lineHeight:style.lineHeight,
        whiteSpace:"pre-wrap",overflowWrap:"break-word",width:input.clientWidth+"px",padding:style.padding,boxSizing:"border-box"});
      mirror.append(marker);
      document.body.append(mirror);
      input.scrollTop=marker.offsetTop-input.clientHeight/2;
      mirror.remove();
    }
    input.scrollIntoView({block:"nearest"});
  }
  return {show,restore,invalidate,reveal,get language(){return python.language;},snapshot:()=>book,remember,session,resume,
    switchTo:item=>restore(item,true),
    closeTab(item) {
      sections.forget(item);
      if (item===book) clearOutputs();
      else results.forget(item);
      inputs.forget(item);
      if (item===book && (item.parameters || window.localNotebook)) restore(item,true);
    },
    saved(key){feedback.textContent="Saved "+key+". Run cells again to refresh results.";focus(current());}};
}
