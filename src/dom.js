export const $ = id => document.getElementById(id);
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
