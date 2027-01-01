// Entries point to the text before an edit. Undo and redo transfer a step
// between stacks, taking the return position just before leaving it.
export function queryHistory() {
  const histories=new Map();
  function touch(draft,history) {
    histories.delete(draft);
    histories.set(draft,history);
  }
  function push(draft,previous) {
    const history=histories.get(draft) ?? {undo:[],redo:[]};
    history.redo.length=0;
    history.undo.push(previous);
    if (history.undo.length>32) history.undo.shift();
    touch(draft,history);
    // Queries are limited to 16,000 characters. Bound retained text even
    // when many small tabs are open, without counting on garbage collection.
    let steps=0;
    for (const h of histories.values()) steps+=h.undo.length+h.redo.length;
    if (steps>128) histories.delete(histories.keys().next().value);
  }
  function move(draft,current,redo) {
    const history=histories.get(draft);
    if (!history) return;
    const entry=(redo?history.redo:history.undo).pop();
    if (entry) {
      (redo?history.undo:history.redo).push(current);
      touch(draft,history);
    }
    return entry;
  }
  return {push,move,forget:draft=>histories.delete(draft),clear:()=>histories.clear()};
}

const historyEdit=type=>type==="historyUndo" || type==="historyRedo";

export function queryUndo(input,{viewport,scroll},current) {
  const history=queryHistory();
  let before,group,command;
  function snapshot(draft) {
    return {sql:draft.sql,start:input.selectionStart,end:input.selectionEnd,
      direction:input.selectionDirection,...viewport()};
  }
  function separate() {
    group=before=undefined;
    command=false;
  }
  for (const event of ["blur","pointerdown","compositionstart","compositionend"])
    input.addEventListener(event,separate);
  // Capture the original selection before a command selects its target.
  // execCommand does not consistently send beforeinput.
  input.addEventListener("beforetextcommand",()=>{
    separate();
    const draft=current();
    if (draft) {
      before=snapshot(draft);
      command=true;
    }
  });
  // Chromium can send history events to the last edited textarea even
  // when an untouched field (or a different panel) now has focus.
  const canReplay=()=>document.activeElement===input && !input.readOnly && !input.disabled;
  function replay(event,type) {
    event.preventDefault();
    if (canReplay())
      input.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:type}));
  }
  input.addEventListener("keydown",event=>{
    if (!current() || event.isComposing || event.defaultPrevented) return;
    const key=event.key.toLowerCase();
    if (!event.altKey && (event.ctrlKey || event.metaKey)) {
      if (key==="z") return replay(event,event.shiftKey?"historyRedo":"historyUndo");
      if (key==="y" && event.ctrlKey && !event.shiftKey) return replay(event,"historyRedo");
    }
    if (["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End","PageUp","PageDown"].includes(event.key))
      separate();
  });
  input.addEventListener("beforeinput",event=>{
    const draft=current();
    if (!draft || event.defaultPrevented) return;
    if (historyEdit(event.inputType) && event.cancelable) return replay(event,event.inputType);
    if (!command) before=snapshot(draft);
  });
  // Run before the normal input listeners. Even a non-cancelable browser
  // history event must use this draft's text, never the native stack.
  input.addEventListener("input",event=>{
    const draft=current();
    if (!draft) return;
    const type=event.inputType,previous=before ?? snapshot(draft);
    if (historyEdit(type)) {
      separate();
      const entry=canReplay() && history.move(draft,previous,type==="historyRedo");
      if (!entry) event.stopImmediatePropagation();
      const target=entry || previous;
      input.value=draft.sql=target.sql;
      input.setSelectionRange(target.start,target.end,target.direction);
      scroll(target);
      return;
    }
    const typing=!command && before && (type==="insertText" || type==="deleteContentBackward" ||
      type==="deleteContentForward" || type==="insertCompositionText");
    command=false;
    before=undefined;
    if (draft.sql===input.value) return;
    const composing=type==="insertCompositionText";
    if (!typing || group?.draft!==draft || group.type!==type ||
        !composing && (event.timeStamp-group.time>1000 || previous.start!==previous.end || previous.start!==group.at))
      history.push(draft,previous);
    group=typing?{draft,type,at:input.selectionEnd,time:event.timeStamp}:null;
    draft.sql=input.value;
  },true);
  return {separate,forget(draft){separate();history.forget(draft);},clear(){separate();history.clear();}};
}
