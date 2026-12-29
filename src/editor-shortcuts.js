import {textPoint} from "./dom.js";
import {$,action,button,dismiss,modal,node} from "./ui.js";

const min=10,base=14,max=24;
const line=size=>Math.round(size*1.5);

export function editorShortcuts(input,focusTabs) {
  const mac=/Mac|iPhone|iPad/.test(navigator.platform);
  const mod=mac?"⌘":"Ctrl",alt=mac?"Option":"Alt";
  let size=base,deadline=0;
  // Keep the old viewport only in memory. Session files retain the
  // existing scroll offsets and never acquire font or screen settings.
  function viewport() {
    return {left:input.scrollLeft,top:input.scrollTop,size,width:input.clientWidth,height:input.clientHeight};
  }
  function scroll(previous) {
    let {left,top}=previous;
    if (previous.size && previous.size!==size) {
      const at=input.selectionDirection==="backward"?input.selectionStart:input.selectionEnd;
      const point=textPoint(input,at);
      const x=size/previous.size,y=line(size)/line(previous.size);
      const dx=point.left/x-left,dy=point.top/y-top;
      // Native End may crop line leading or part of a glyph, especially
      // with tabs. Preserve intentional scrolling away on either axis.
      const mid=dy+line(previous.size)/2;
      top=mid>=0 && mid<=previous.height?
        point.top-Math.max(0,Math.min(dy,input.clientHeight-point.height-4)):top*y;
      left=dx>=-previous.size && dx<=previous.width+previous.size?
        point.left-Math.max(0,Math.min(dx,input.clientWidth-8)):left*x;
    }
    input.scrollTop=top;
    input.scrollLeft=left;
    input.onscroll();
  }
  function resize(value) {
    const next=Math.max(min,Math.min(max,value));
    if (size===next) return;
    const previous=viewport();
    size=next;
    $("editor").style.setProperty("--sql-size",size+"px");
    $("editor").style.setProperty("--sql-line",line(size)+"px");
    scroll(previous);
  }

  function help() {
    const panel=node("div",null,"sql-keys");
    const controls=node("div",null,"font-controls");
    const value=node("output");
    function show(next) {
      resize(next);
      value.textContent=size+" px";
      // Keep keyboard focus at the bounds, even on a repeated keypress.
      minus.setAttribute("aria-disabled",String(size===min));
      plus.setAttribute("aria-disabled",String(size===max));
    }
    const minus=button("−",()=>size>min && show(size-1));
    const plus=button("+",()=>size<max && show(size+1));
    const reset=button("Reset",()=>show(base));
    for (const [control,label] of [[minus,"Decrease"],[plus,"Increase"],[reset,"Reset"]]) {
      control.title=label+" font size";
      control.setAttribute("aria-label",control.title);
    }
    show(size);
    controls.append(node("strong","Editor font size"),minus,value,plus,reset);
    panel.append(controls);
    function section(title,items) {
      const list=node("dl");
      for (const [name,keys] of items)
        list.append(node("dt",name),node("dd",keys));
      panel.append(node("h3",title),list);
    }
    section("Run and edit",[
      ["Run current mode or selection",mod+" + Enter"],
      ["Run active statement or selection",mod+" + Shift + Enter"],
      ["Format SQL",mod+" + Shift + F"],
      ["Show suggestions","Ctrl + Space"],
      ["Find",mod+" + F"],
      ["Replace","Ctrl + H"],
      ["Next / previous match","Enter / Shift + Enter"]
    ]);
    section("View and navigate",[
      ["Zoom in / out",alt+" + Plus / Minus"],
      ["Reset font size",alt+" + 0"],
      ["Show shortcuts","Esc then H"],
      ["Focus open tabs","Esc then T"],
      ["Browse tabs","← / → · Home / End"],
      ["Open focused tab","Enter or Space"],
      ["Return to SQL","Esc"],
      ["Search workspace and catalog",mod+" + K"],
      ["Save project",mod+" + S"]
    ]);
    // Native dialog dismissal returns to the query, including its selection.
    input.focus({preventScroll:true});
    modal("SQL editor shortcuts",panel);
    action("Done",dismiss,"accent");
  }
  $("sqlHelp").onclick=help;

  function clear() {deadline=0;}
  for (const event of ["blur","input","pointerdown","compositionstart"])
    input.addEventListener(event,clear);
  window.addEventListener("blur",clear);
  function shortcut(e) {
    if (e.key==="Shift") return false;
    const waiting=performance.now()<deadline;
    clear();
    // Completion has first refusal on Escape. Leave browser zoom alone.
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.getModifierState("AltGraph")) return false;
    if (e.altKey) {
      const key=e.key,code=e.code;
      if (key==="+" || key==="=" || code==="Equal" || code==="NumpadAdd") resize(size+1);
      else if (key==="-" || code==="Minus" || code==="NumpadSubtract") resize(size-1);
      else if (key==="0" || code==="Digit0" || code==="Numpad0") resize(base);
      else return false;
    } else if (e.key==="Escape" && !e.shiftKey) {
      deadline=performance.now()+1800;
    } else if (waiting && e.key.toLowerCase()==="h") {
      help();
    } else if (waiting && e.key.toLowerCase()==="t") {
      focusTabs();
    } else return false;
    e.preventDefault();
    return true;
  }
  return {viewport,scroll,shortcut};
}
