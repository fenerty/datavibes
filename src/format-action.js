import {insertText} from "./dom.js";
import {formatSQL,formatSelection} from "./sql-format.js";
import {$,problem} from "./ui.js";

export function formatShortcut(e) {
  return !e.isComposing && !e.altKey && (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase()==="f";
}

let lastError;
export function formatInput(input) {
  if (input.readOnly || input.disabled) return;
  const {value,selectionStart:start,selectionEnd:end,selectionDirection}=input;
  const range=start!==end;
  input.focus();
  try {
    const text=range?formatSelection(value,start,end):formatSQL(value);
    if (lastError && lastError===$("notice").textContent) $("notice").hidden=true;
    lastError=null;
    if (text===(range?value.slice(start,end):value)) return;
    if (input.maxLength>=0 && text.length+(range?value.length-end+start:0)>input.maxLength)
      throw Error("Formatted SQL exceeds the editor limit. Try a smaller selection.");
    insertText(input,range?start:0,range?end:value.length,text);
    if (range) input.setSelectionRange(start,start+text.length,selectionDirection);
    else {
      // Formatting changes whitespace only. Keep the caret by the same token.
      let chars=value.slice(0,start).replace(/\s/g,"").length,i=0;
      while (i<text.length && chars>0) if (!/\s/.test(text[i++])) chars--;
      input.setSelectionRange(i,i);
    }
  } catch (error) {lastError=error.message;problem(error);}
}
