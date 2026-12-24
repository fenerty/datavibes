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
export function textbox(value) {
  const input = node("input");
  input.autocomplete = "off";
  input.spellcheck = false;
  input.maxLength = 63;
  input.value = value;
  return input;
}
export function picker(accept,multiple=false) {
  const input = node("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = multiple;
  return input;
}

// Directory reads can outlive a dialog, including when the page is hidden.
let lifetime;
export const dialogSignal = () => lifetime.signal;

// Clear the dialog's nodes on close so discarded selections are released.
export function dismiss() {
  lifetime?.abort();
  $("dialog").close();
  $("title").textContent = "";
  $("title").removeAttribute("tabindex");
  $("actions").before($("error"));
  $("content").replaceChildren();
  $("actions").replaceChildren();
  $("error").textContent = "";
  $("error").hidden = true;
  $("dialog").oncancel = null;
  $("dialog").removeAttribute("aria-busy");
  $("close").disabled = false;
}
$("dialog").addEventListener("cancel",e => {
  e.preventDefault();
  if (!$("close").disabled) dismiss();
});
$("close").onclick = dismiss;

export function modal(title,...children) {
  dismiss();
  lifetime=new AbortController();
  $("title").textContent = title;
  $("content").append(...children);
  $("dialog").showModal();
  $("dialog").scrollTop = 0;
}
export function problem(error) {
  const target = $($("dialog").open?"error":"notice");
  target.hidden = false;
  target.textContent = error.message || String(error);
}
export function action(text,callback,cls="") {
  const b = button(text, async () => {
    $("error").hidden = true;
    try { await callback(); } catch (e) { problem(e); }
  },cls);
  $("actions").append(b);
  return b;
}

const downloads = new Set();
export function clearDownloads() {
  for (const url of downloads) URL.revokeObjectURL(url);
  downloads.clear();
}
export function download(bytes,filename) {
  const a = node("a");
  const url = URL.createObjectURL(new Blob([bytes]));
  downloads.add(url);
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => {URL.revokeObjectURL(url); downloads.delete(url);},5000);
}

const numeric = type => /^(U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|DECIMAL|FLOAT|DOUBLE)\b/.test(type);
export function grid(fields,rows,types=[]) {
  const wrap = node("div",null,"grid");
  wrap.tabIndex = 0;
  const table = node("table"), head = table.createTHead().insertRow();
  fields.forEach((name,i) => {
    const cell = node("th",name,numeric(types[i])?"numeric":"");
    cell.scope = "col";
    cell.title = types[i] || name;
    head.append(cell);
  });
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    row.forEach((value,i) => {
      const cell = tr.insertCell();
      cell.textContent = value ?? "NULL";
      if (value == null) cell.className = "null";
      else if (numeric(types[i])) cell.className = "numeric";
    });
  }
  wrap.append(table);
  return wrap;
}
export function measures({types,rows}) {
  return types.map((t,i)=>i).filter(i=>i>0 && numeric(types[i]) &&
    rows.some(row => row[i] !== null && Number.isFinite(Number(row[i]))));
}
export function chart(result) {
  const panel = node("div"), bars = node("div",null,"bars");
  const series = select(measures(result).map(i=>[i,result.fields[i]]));
  const label = field("Plot by "+result.fields[0],series);
  label.className = "measure";
  series.onchange = () => {
    bars.replaceChildren();
    const values = result.rows.map(row=>row[series.value]);
    const clean = values.map(v=>Number.isFinite(Number(v))?Number(v):0);
    const min = Math.min(0,...clean), span = Math.max(0,...clean)-min || 1;
    result.rows.forEach((row,i) => {
      const line = node("div",null,"bar"), track = node("span"), bar = node("i");
      const value = clean[i];
      if (value < 0) bar.className = "loss";
      bar.style.left = (Math.min(0,value)-min)/span*100+"%";
      bar.style.width = Math.abs(value)/span*100+"%";
      track.append(bar);
      line.append(node("span",row[0]??"NULL"),track,node("b",values[i]??"NULL"));
      bars.append(line);
    });
  };
  panel.append(label,bars);
  series.onchange();
  return panel;
}

// Preserve the native text editor for shortcuts and accessibility.
// Use text nodes for every token, including strings and column names.
export function paint() {
  const text = $("sql").value;
  $("lines").textContent = text.split("\n").map((_,i)=>i+1).join("\n");
  const tokens = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|\b(?:select|where|from|like|group|order|by|join|left|inner|right|on|case|when|then|else|end|distinct|as|asc|desc|and|or|not|is|null|in|limit|offset|sum|avg|count|min|max|cast|try_cast|round|nullif|coalesce|using|with|over|partition|between|having|union|all|filter|qualify|row_number|except|true|false)\b|\b\d+\.?\d*\b/gi;
  const code = $("paint");
  code.replaceChildren();
  let index = 0;
  for (const token of text.matchAll(tokens)) {
    const s = token[0];
    const cls = /^[-/]/.test(s)?"comment":/^['"]/.test(s)?"literal":/^\d/.test(s)?"number":"keyword";
    code.append(text.slice(index,token.index),node("span",s,cls));
    index = token.index + s.length;
  }
  code.append(text.slice(index)+"\n");
  $("sql").onscroll();
}
$("sql").onscroll = () => {
  $("paint").scrollTop = $("lines").scrollTop = $("sql").scrollTop;
  $("paint").scrollLeft = $("sql").scrollLeft;
};
