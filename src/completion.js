import {node,insertText} from "./dom.js";
import {keyOf,quoted} from "./project.js";
import {sqlRanges} from "./parameters.js";

const keywords=["SELECT","FROM","WHERE","JOIN","LEFT JOIN","INNER JOIN","ON","WITH","AS","DISTINCT",
  "GROUP BY","ORDER BY","HAVING","LIMIT","OFFSET","ASC","DESC","UNION ALL","AND","OR","NOT",
  "IN","BETWEEN","IS NULL","IS NOT NULL","LIKE","ILIKE","CASE","WHEN","THEN","ELSE","END","OVER","PARTITION BY"];
const functions=["COUNT","SUM","AVG","MIN","MAX","ROUND","MEDIAN","COUNT_IF","ROW_NUMBER","RANK","LAG","LEAD",
  "COALESCE","NULLIF","CAST","TRY_CAST","LOWER","UPPER","TRIM","REPLACE","CONCAT","SUBSTR","LENGTH",
  "DATE_TRUNC","DATE_PART","DATE_DIFF","STRFTIME","STRPTIME","YEAR","MONTH","DAY"];
const clauses=new Set([...keywords.flatMap(k=>k.toLowerCase().split(" ")),
  "right","outer","full","cross","natural","semi","anti","except","intersect","qualify","window","using","pivot","sample"]);
const lower=s=>s.toLowerCase();

// Suggestions only. Execution uses the worker's parser and catalog policy.
// Isolate the statement at the caret, including FROM clauses after it.
function context(sql,caret) {
  const tokens=[];
  let start=caret,end=caret,at=0;
  const word=/[a-z_][a-z_0-9]*|[^\s]/gi;
  for (const range of [...sqlRanges(sql),{start:sql.length,end:sql.length}]) {
    const part=sql.slice(at,range.start);
    for (const match of part.matchAll(word)) {
      const name=match[0],left=at+match.index,right=left+name.length;
      if (name===";") {
        if (left>=caret) return finish();
        tokens.length=0;
      } else if (left<caret && caret<=right && /^[a-z_]/i.test(name)) {
        start=left;
        end=right;
      } else tokens.push({name,at:left});
    }
    if (range.start<caret && (caret<range.end || (caret===range.end &&
        (!range.closed || sql.startsWith("--",range.start))))) return null;
    if (range.kind==="identifier") {
      const name=sql.slice(range.start+1,range.end-1).replaceAll('""','"');
      tokens.push({name,at:range.start,quoted:true});
    } else if (range.kind==="string") tokens.push({name:"",at:range.start});
    at=range.end;
  }
  return finish();

  function finish() {
    const before=tokens.filter(t=>t.at<start);
    const prev=before.at(-1);
    if (prev?.name===":" || (prev?.name==="." && !before.at(-2))) return null;
    const qualifier=prev?.name==="."?lower(before.at(-2).name):null;
    const tables=!prev?.quoted && /^(from|join)$/i.test(prev?.name);
    return {tokens,start,end,qualifier,tables,prefix:lower(sql.slice(start,caret))};
  }
}

function sources(tokens,catalog) {
  const refs=[];
  for (let i=0;i<tokens.length;i++) {
    if (tokens[i].quoted || !/^(from|join)$/i.test(tokens[i].name)) continue;
    const layer=tokens[i+1],sep=tokens[i+2],name=tokens[i+3];
    if (sep?.name!=="." || !name) continue;
    const key=lower(layer.name+"."+name.name);
    const table=catalog.find(t=>keyOf(t)===key);
    if (!table) continue;
    let alias=tokens[i+4];
    if (!alias?.quoted && /^as$/i.test(alias?.name)) alias=tokens[i+5];
    const named=alias && (alias.quoted || (/^[a-z_]/i.test(alias.name) && !clauses.has(lower(alias.name))));
    refs.push({table,alias:named?alias.name:table.name});
  }
  return refs;
}

export function suggestions(sql,caret,catalog,manual=true) {
  const ctx=context(sql,caret);
  if (!ctx) return null;
  const {tokens,start,end,qualifier,tables,prefix}=ctx;
  if (!manual && !tables && !qualifier && prefix.length<2) return null;
  const items=[];
  const matches=label=>lower(label).startsWith(prefix);
  const add=(kind,label,info,insert)=>items.push({kind,label,info,insert});
  const refs=sources(tokens,catalog);
  const targets=qualifier?refs.filter(r=>lower(r.alias)===qualifier):refs;
  if (!tables) {
    const scope=targets.length?targets:catalog.filter(t=>!qualifier || t.name===qualifier).map(table=>({table}));
    for (const {table,alias} of scope) {
      for (const [name,type] of table.columns) {
        if (!matches(name)) continue;
        const qualify=!qualifier && targets.length>1;
        const info=qualifier || targets.length===1?type:(alias || keyOf(table))+" · "+type;
        add("field",name,info,(qualify?quoted(alias)+".":"")+quoted(name));
        if (items.length>=40) break;
      }
      if (items.length>=40) break;
    }
  }
  if (tables || (!targets.length && (qualifier || prefix))) {
    for (const t of catalog) {
      if (qualifier && t.layer!==qualifier) continue;
      if (!matches(t.name) && !matches(keyOf(t))) continue;
      add("table",qualifier?t.name:keyOf(t),t.layer==="bronze"?"Table":"View",
        (qualifier?"":t.layer+".")+quoted(t.name));
    }
  }
  if (!qualifier && !tables) {
    for (const name of keywords) if (matches(name)) add("keyword",name,"Keyword",name);
    for (const name of functions) if (matches(name)) add("function",name,"Function",name+"()");
  }
  if (!manual && items.some(item=>lower(item.label)===prefix)) return null;
  return {start,end,items:items.slice(0,40)};
}

// Both SQL textareas use unwrapped lines. Let the browser measure the current
// line in the editor's own font so tabs and non-ASCII characters line up.
function position(input,list) {
  const rect=input.getBoundingClientRect(),css=getComputedStyle(input);
  const lines=input.value.slice(0,input.selectionStart).split("\n");
  const line=node("span",lines.at(-1),"sql-measure");
  Object.assign(line.style,{fontFamily:css.fontFamily,fontSize:css.fontSize,tabSize:css.tabSize});
  input.after(line);
  const x=rect.left+parseFloat(css.paddingLeft)+line.offsetWidth-input.scrollLeft;
  line.remove();
  const height=parseFloat(css.lineHeight);
  const y=rect.top+parseFloat(css.paddingTop)+(lines.length-1)*height-input.scrollTop;
  // The root reserves a stable scrollbar gutter. In Chromium only the
  // body width reflects this space when the scrollbar itself is hidden.
  const {clientWidth}=document.body;
  const {clientHeight}=document.documentElement;
  const above=y-8,below=clientHeight-y-height-8;
  const up=below<Math.min(220,list.scrollHeight) && above>below;
  list.style.maxWidth=Math.max(0,clientWidth-12)+"px";
  list.style.maxHeight=Math.max(0,Math.min(232,up?above:below))+"px";
  list.style.left=Math.max(5,Math.min(x,clientWidth-list.offsetWidth-6))+"px";
  list.style.top=Math.max(5,up?y-list.offsetHeight-3:y+height+2)+"px";
}

let nextId=0;
export function attachCompletion(input,getCatalog) {
  const id="sql-complete-"+(++nextId);
  let list,menu,index,events;
  input.setAttribute("aria-autocomplete","list");
  input.setAttribute("aria-keyshortcuts",((input.getAttribute("aria-keyshortcuts")||"")+" Control+Space").trim());

  function dismiss() {
    if (!list) return;
    events.abort();
    list.remove();
    list=menu=null;
    input.removeAttribute("aria-controls");
    input.removeAttribute("aria-activedescendant");
  }
  function select(i) {
    list.children[index]?.setAttribute("aria-selected","false");
    index=(i+menu.items.length)%menu.items.length;
    const option=list.children[index];
    option.setAttribute("aria-selected","true");
    input.setAttribute("aria-activedescendant",option.id);
    if (option.offsetTop<list.scrollTop) list.scrollTop=option.offsetTop;
    if (option.offsetTop+option.offsetHeight>list.scrollTop+list.clientHeight)
      list.scrollTop=option.offsetTop+option.offsetHeight-list.clientHeight;
  }
  function insert(i) {
    const {start,end,items}=menu;
    const {kind,insert:text}=items[i];
    dismiss();
    if (input.maxLength>0 && input.value.length-(end-start)+text.length>input.maxLength) return;
    insertText(input,start,end,text);
    if (kind==="function") input.setSelectionRange(start+text.length-1,start+text.length-1);
  }
  function show(manual) {
    dismiss();
    if (input.readOnly || input.disabled || input.selectionStart!==input.selectionEnd ||
        document.activeElement!==input || input.closest('.nb-cell[data-type="text"]')) return;
    const result=suggestions(input.value,input.selectionStart,getCatalog(),manual);
    if (!result?.items.length) return;
    menu=result;
    list=node("div",null,"sql-complete");
    list.id=id;
    list.setAttribute("role","listbox");
    list.setAttribute("aria-label","SQL suggestions");
    input.setAttribute("aria-controls",id);
    menu.items.forEach(({kind,label,info},i)=>{
      const option=node("div",null,"sql-option");
      option.id=id+"-"+i;
      option.setAttribute("role","option");
      const icon=node("span",null,"sql-kind "+kind);
      icon.setAttribute("aria-hidden","true");
      option.append(icon,node("span",label),node("small",info));
      option.title=label+" · "+info;
      option.onmousedown=e=>e.preventDefault();
      option.onclick=()=>insert(i);
      list.append(option);
    });
    input.after(list);
    index=0;
    position(input,list);
    select(0);
    // A popup belongs to the textarea. Discard its transient listeners when
    // the editor blurs, is hidden or is removed with a notebook cell.
    events=new AbortController();
    const {signal}=events;
    const reposition=()=>{
      const rect=input.getBoundingClientRect();
      if (!rect.width || rect.bottom<0 || rect.top>innerHeight) dismiss();
      else if (list) position(input,list);
    };
    const monitor=new ResizeObserver(reposition);
    monitor.observe(input);
    signal.addEventListener("abort",()=>monitor.disconnect());
    window.addEventListener("resize",reposition,{signal});
    window.addEventListener("scroll",e=>{
      if (e.target!==list) reposition();
    },{signal,capture:true});
  }
  input.addEventListener("blur",dismiss);
  input.addEventListener("pointerdown",dismiss);
  input.addEventListener("input",e=>{
    if (!e.isComposing && ((e.inputType==="insertText" && e.data?.length===1) ||
        (list && e.inputType==="deleteContentBackward"))) show(false);
    else dismiss();
  });
  input.addEventListener("keydown",e=>{
    if (e.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && e.key===" " && !input.closest('.nb-cell[data-type="text"]')) {
      e.preventDefault();
      show(true);
      return;
    }
    if (!list) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
      if (!["Alt","Control","Meta","Shift"].includes(e.key)) dismiss();
      return;
    }
    if (!["ArrowDown","ArrowUp","Enter","Tab","Escape"].includes(e.key)) {
      if (["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) dismiss();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.key==="ArrowDown") select(index+1);
    else if (e.key==="ArrowUp") select(index-1);
    else if (e.key==="Escape") dismiss();
    else insert(index);
  });
  return dismiss;
}
