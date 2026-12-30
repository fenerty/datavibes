import {insertText,textPoint} from "./dom.js";

// Only a flat numeric placeholder has meaning. Skip nested braces as one
// literal so a default or expression can never expand another placeholder.
export function expandSnippet(source) {
  const slots=[];
  let text="",copy=0,at=0;
  while ((at=source.indexOf("${",at))!==-1) {
    const from=at;
    at+=2;
    let depth=1;
    while (depth && at<source.length) {
      if (source[at]==="{") depth++;
      if (source[at]==="}") depth--;
      at++;
    }
    if (depth) break;
    const match=/^(\d+)(?::([^{}]*))?$/.exec(source.slice(from+2,at-1));
    if (!match || !Number.isSafeInteger(Number(match[1]))) continue;
    text+=source.slice(copy,from);
    const start=text.length;
    text+=match[2]??"";
    slots.push({number:Number(match[1]),start,end:text.length});
    copy=at;
  }
  return {text:text+source.slice(copy),slots};
}

const active=new WeakMap();
export const isSnippetActive=input=>active.has(input);
export function snippetSelected(input) {
  const s=active.get(input);
  return !!s?.generated && s.value===input.value &&
    s.start===input.selectionStart && s.end===input.selectionEnd;
}
export function endSnippet(input) {
  const s=active.get(input);
  if (!s) return;
  const collapse=snippetSelected(input);
  active.delete(input);
  s.events.abort();
  // A generated default must not become a Run selection after blur.
  if (collapse) input.setSelectionRange(s.end,s.end);
}

export function insertSnippet(input,start,end,source) {
  const {value,maxLength}=input;
  const {text,slots}=expandSnippet(source.replace(/\r\n?/g,"\n"));
  if (input.disabled || input.readOnly || !Number.isInteger(start) || !Number.isInteger(end) ||
      start<0 || end<start || end>value.length ||
      (maxLength>=0 && value.length-(end-start)+text.length>maxLength)) return false;
  endSnippet(input);
  const s={events:new AbortController()};
  const finish=()=>endSnippet(input);
  active.set(input,s);
  try {insertText(input,start,end,text);}
  catch (error) {finish();throw error;}
  const inserted=input.value===value.slice(0,start)+text+value.slice(end);
  if (!inserted || !slots.length || document.activeElement!==input) {
    finish();
    return inserted;
  }
  // Keep document order for offset updates, even for adjacent empty slots.
  // Equal numbers are independent stops visited in their original order.
  for (const slot of slots) {slot.start+=start;slot.end+=start;}
  const rank=i=>slots[i].number || Infinity;
  const order=slots.map((_,i)=>i).sort((a,b)=>rank(a)-rank(b));
  let step=0;
  const current=()=>s.value===input.value && s.start===input.selectionStart && s.end===input.selectionEnd;
  function remember(generated) {
    s.value=input.value;
    s.start=input.selectionStart;
    s.end=input.selectionEnd;
    s.generated=generated && s.start!==s.end;
  }
  function select() {
    const slot=slots[order[step]];
    input.setSelectionRange(slot.start,slot.end);
    remember(true);
    // Adding parameter controls can push the entire textarea below the fold.
    input.scrollIntoView({block:"nearest",inline:"nearest"});
    // setSelectionRange alone can leave a distant stop outside the viewport.
    if (input.scrollWidth>input.clientWidth || input.scrollHeight>input.clientHeight) {
      const {left,top,height}=textPoint(input,slot.start);
      if (top<input.scrollTop || top+height>input.scrollTop+input.clientHeight)
        input.scrollTop=top+(height-input.clientHeight)/2;
      const right=slot.start===slot.end?left:textPoint(input,slot.end).left;
      if (left<input.scrollLeft || right>input.scrollLeft+input.clientWidth-12)
        input.scrollLeft=left-input.clientWidth/2;
      input.onscroll?.();
    }
  }
  const events={signal:s.events.signal,capture:true};
  for (const event of ["blur","pointerdown","contextmenu"]) input.addEventListener(event,finish,events);
  function syncSelection() {
    if (current()) return;
    // Function completion places the caret between its parentheses.
    const slot=slots[order[step]];
    if (s.value===input.value && input.selectionStart===input.selectionEnd &&
        input.selectionStart>=slot.start && input.selectionEnd<=slot.end) remember(false);
    else finish();
  }
  input.addEventListener("selectionchange",syncSelection,events);
  input.addEventListener("input",e=>{
    const slot=slots[order[step]],delta=input.value.length-s.value.length;
    if (e.inputType==="historyUndo" || e.inputType==="historyRedo" ||
        input.selectionStart<slot.start || input.selectionEnd>slot.end+delta ||
        !input.value.startsWith(s.value.slice(0,slot.start)) ||
        !input.value.endsWith(s.value.slice(slot.end))) return finish();
    slot.end+=delta;
    for (let i=order[step]+1;i<slots.length;i++) {
      slots[i].start+=delta;
      slots[i].end+=delta;
    }
    remember(false);
  },events);
  input.addEventListener("keydown",e=>{
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    syncSelection();
    if (!active.has(input)) return;
    if (e.key==="Tab") {
      step+=e.shiftKey?-1:1;
      if (step<0 || step>=order.length) return finish();
      select();
    } else if (e.key==="Escape" && !e.shiftKey) finish();
    else return;
    e.preventDefault();
    e.stopPropagation();
  },events);
  select();
  return true;
}
