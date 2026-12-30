import { $, node, button, field, select } from "./dom.js";
import {markers} from "./parameters.js";
export { $, node, button, field, select };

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
  // Chromium can lose the returning editor's caret when a selection anchored
  // in the dialog is removed after close(). Release only the dialog's range.
  const selection=document.getSelection();
  if (selection && $("dialog").contains(selection.anchorNode)) selection.removeAllRanges();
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
  // Cancelling a nested file picker bubbles without cancelling the dialog.
  if(e.target!==e.currentTarget) return;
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
  const target = $($("dialog").open?"error":$("homePanel") && !$("homePanel").hidden?"homeError":"notice");
  target.hidden = false;
  target.textContent = error.message || String(error);
}
export function action(text,callback,cls="") {
  const b = button(text, async () => {
    $("error").hidden = true;
    try { await callback(); } catch (e) {
      problem(e);
      // A busy dialog temporarily disables its buttons. Recover keyboard
      // focus after a failed save unless the form focused a specific field.
      if ($("dialog").open && b.isConnected && document.activeElement===document.body) b.focus();
    }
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
  const url = URL.createObjectURL(bytes instanceof Blob?bytes:new Blob([bytes]));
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
export function paint(input=$("sql"), lines=$("lines"), code=$("paint"),language="sql") {
  const text = input.value;
  lines.textContent = text.split("\n").map((_,i)=>i+1).join("\n");
  const tokens = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|\b(?:select|where|from|like|group|order|by|join|left|inner|right|on|case|when|then|else|end|distinct|as|asc|desc|and|or|not|is|null|in|limit|offset|sum|avg|count|min|max|cast|try_cast|round|nullif|coalesce|using|with|over|partition|between|having|union|all|filter|qualify|row_number|except|true|false)\b|\b\d+\.?\d*\b/gi;
  code.replaceChildren();
  let index = 0;
  const names=language==="python"?[]:markers(text);
  const python=/#.*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|\b(?:False|True|None|and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|if|import|in|is|lambda|not|or|pass|raise|return|try|while|with|yield)\b|\b\d+(?:\.\d+)?\b/g;
  let marker=0;
  for (const token of text.matchAll(language==="python"?python:tokens)) {
    while (marker<names.length && names[marker].start<=token.index) {
      const {start,end}=names[marker++];
      if (start<index) continue;
      code.append(text.slice(index,start),node("span",text.slice(start,end),"sql-marker"));
      index=end;
    }
    if (token.index<index) continue;
    const s = token[0];
    const cls = /^[-/#]/.test(s)?"comment":/^['"]/.test(s)?"literal":/^\d/.test(s)?"number":"keyword";
    code.append(text.slice(index,token.index),node("span",s,cls));
    index = token.index + s.length;
  }
  for (const {start,end} of names.slice(marker)) {
    if (start<index) continue;
    code.append(text.slice(index,start),node("span",text.slice(start,end),"sql-marker"));
    index=end;
  }
  code.append(text.slice(index)+"\n");
  input.onscroll();
}
$("sql").onscroll = () => {
  $("paint").scrollTop = $("lines").scrollTop = $("sql").scrollTop;
  $("paint").scrollLeft = $("sql").scrollLeft;
};

// A disclosure keeps native button/tab behavior, with arrow keys for quick selection.
export function disclosure(trigger,list) {
  const host=trigger.parentElement;
  function close() {
    list.hidden=true;
    trigger.setAttribute("aria-expanded","false");
  }
  function show() {
    list.hidden=false;
    trigger.setAttribute("aria-expanded","true");
    const body=host.closest("#nbBody, #objectBrowser");
    if (body) {
      // The Create menu can use the free space beyond a short folder list.
      const bounds=trigger.id==="createObject"?{top:0,bottom:innerHeight}:body.getBoundingClientRect();
      const at=trigger.getBoundingClientRect();
      const above=at.top-Math.max(0,bounds.top)-8;
      const below=Math.min(innerHeight,bounds.bottom)-at.bottom-8;
      list.classList.toggle("above",below<list.scrollHeight && above>below);
      list.style.maxHeight=Math.max(100,above,below)+"px";
    }
    const preferred=list.querySelector("button[aria-pressed=true]:enabled:not([hidden])");
    (preferred || list.querySelector("button:enabled:not([hidden])"))?.focus({preventScroll:true});
    if (preferred) list.scrollIntoView({block:"nearest"});
  }
  trigger.onclick=()=>list.hidden?show():close();
  // Let a dialog return focus to its visible trigger, not a hidden menu item.
  list.addEventListener("click",()=>trigger.focus({preventScroll:true}),true);
  list.onclick=close;
  host.addEventListener("focusout",e=>{if (!host.contains(e.relatedTarget)) close();});
  host.onkeydown=e=>{
    if (trigger.disabled || !trigger.getClientRects().length) return;
    if (e.key==="Escape" && !list.hidden) {
      e.preventDefault();
      close();
      trigger.focus();
    } else if (e.key==="ArrowDown" || e.key==="ArrowUp") {
      e.preventDefault();
      if (list.hidden) return show();
      const options=[...list.querySelectorAll("button:enabled:not([hidden])")];
      const i=options.indexOf(document.activeElement);
      options[(i+(e.key==="ArrowDown"?1:-1)+options.length)%options.length]?.focus();
    }
  };
}
