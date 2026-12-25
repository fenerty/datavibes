export const $ = id => document.getElementById(id);
// Preserve native Undo where supported. setRangeText alone bypasses it.
export function insertText(input,start,end,text) {
  input.focus();
  input.setSelectionRange(start,end);
  if (document.activeElement===input && document.execCommand?.("insertText",false,text)) return;
  input.setRangeText(text,start,end,"end");
  input.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertReplacementText",data:text}));
}
export function node(tag,text,cls) {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (cls) item.className = cls;
  return item;
}
export function button(text,handler,cls) {
  const b = node("button",text,cls);
  b.type = "button";
  b.onclick = handler;
  return b;
}
export function field(title,input) {
  const label = node("label",title,"field");
  label.append(input);
  return label;
}
export function select(options,value) {
  const s = node("select");
  for (const [key,title] of options) s.add(new Option(title,key));
  if (value !== undefined) s.value = value;
  return s;
}
