import {insertSnippet,isSnippetActive} from "./snippet-insert.js";
import {relationKind,schemaSQL} from "./schemas.js";
import {node,insertText,textPoint} from "./dom.js";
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
    const parent=qualifier?before.at(-3):prev;
    const tables=!parent?.quoted && /^(from|join)$/i.test(parent?.name);
    const schema=before.at(-2);
    // Include a bare custom schema in a table completion so a keyword like
    // default becomes valid SQL. Leave aliases and quoted identifiers alone.
    const qualify=tables && qualifier && !schema.quoted && schemaSQL(qualifier)!==qualifier &&
      sql.slice(schema.at,start).toLowerCase()===qualifier+".";
    return {tokens,start:qualify?schema.at:start,end,qualifier,tables,qualify,prefix:lower(sql.slice(start,caret))};
  }
}

const is=(token,value)=>token && !token.quoted && lower(token.name)===value;
const identifier=t=>t && (t.quoted || /^[a-z_]/i.test(t.name));

// Parenthesized groups keep aliases local. Commas in function calls and FROM
// keywords inside expressions must not create extra fields or sources.
function groups(tokens) {
  const stack=[{body:[]}];
  for (const t of tokens) {
    if (is(t,")") && stack.length>1) stack.pop().end=t.at;
    else if (is(t,"(")) {
      const group={...t,body:[],end:Infinity};
      stack.at(-1).body.push(group);
      stack.push(group);
    } else stack.at(-1).body.push(t);
  }
  return stack[0].body;
}

// Infer visible names only. Never claim the original type for a calculation.
// Fall back to an empty projection where the expression has no known name.
function projection(tokens,refs) {
  const start=tokens.findIndex(t=>is(t,"select"));
  if (start<0) return [];
  const columns=[];
  let first=start+(is(tokens[start+1],"distinct")?2:1);
  for (let i=first;i<=tokens.length;i++) {
    const t=tokens[i];
    const stop=!t || (!t.quoted && /^(from|where|group|order|limit|union|except|intersect)$/i.test(t.name));
    if (!stop && !is(t,",")) continue;
    const part=tokens.slice(first,i),last=part.at(-1);
    const qualified=part.length===3 && is(part[1],".");
    const target=qualified ? refs.find(r=>lower(r.alias)===lower(part[0].name)) : refs.length===1 ? refs[0] : null;
    if (qualified || part.length===1) {
      if (is(last,"*") && target) columns.push(...target.table.columns);
      else if (identifier(last)) columns.push(target?.table.columns.find(([n])=>lower(n)===lower(last.name)) ?? [last.name,"Projected field"]);
    } else if (identifier(last) && (is(part.at(-2),"as") || part.at(-2)?.body ||
        (part.length===2 && identifier(part[0])) || (part.length===4 && is(part[1],"."))))
      columns.push([last.name,"Projected field"]);
    if (stop || columns.length>=1024) break;
    first=i+1;
  }
  return columns.slice(0,1024);
}

function sources(tokens,catalog,caret,querySchema) {
  const tables=new Map(catalog.map(t=>[keyOf(t),t]));
  let active;
  function inspect(body,inherited,depth,atCaret) {
    if (depth>16) return [];
    const refs=[],ctes=new Map(inherited);
    const nested=(group,aliases)=>{
      const cols=inspect(group.body,ctes,depth+1,group.at<caret && caret<=group.end);
      if (!aliases) return cols;
      const names=aliases.body.filter(identifier);
      return names.map((t,i)=>[t.name,cols[i]?.[1] ?? "Projected field"]).concat(cols.slice(names.length));
    };
    let i=0;
    if (is(body[0],"with")) {
      i=is(body[1],"recursive")?2:1;
      while (identifier(body[i]) && ctes.size<64) {
        const name=body[i++].name;
        const aliases=body[i]?.body?body[i++]:null;
        if (!is(body[i++],"as")) break;
        if (is(body[i],"not")) i++;
        if (is(body[i],"materialized")) i++;
        const group=body[i++];
        if (!group?.body) break;
        ctes.set(lower(name),{name,columns:nested(group,aliases)});
        if (!is(body[i],",")) break;
        i++;
      }
    }
    const projectionStart=i;
    for (;i<body.length;i++) {
      if (!is(body[i],"from") && !is(body[i],"join")) continue;
      const src=body[++i];
      if (!src) break;
      let table;
      if (is(body[i+1],".") && identifier(body[i+2])) {
        table=tables.get(lower(src.name+"."+body[i+2].name));
        i+=2;
      } else if (!src.body) table=ctes.get(lower(src.name)) ?? (querySchema && tables.get(querySchema+"."+lower(src.name)));
      if (is(body[i+1],"as")) i++;
      const next=body[i+1];
      const alias=identifier(next) && (next.quoted || !clauses.has(lower(next.name))) ? next.name : undefined;
      if (src.body) table={name:alias || "",columns:nested(src,alias && body[i+2]?.body ? body[i+2]:null)};
      if (table) refs.push({table,alias:alias ?? table.name});
    }
    if (!active && atCaret) active={refs,ctes};
    return depth?projection(body.slice(projectionStart),refs):[];
  }
  inspect(groups(tokens),new Map(),0,true);
  return active;
}

export function suggestions(sql,caret,catalog,manual=true,querySchema,snippets=[]) {
  const ctx=context(sql,caret);
  if (!ctx) return null;
  const {tokens,start,end,qualifier,tables,qualify,prefix}=ctx;
  if (!manual && !tables && !qualifier && prefix.length<2) return null;
  const items=[];
  const matches=label=>lower(label).startsWith(prefix);
  const add=(kind,label,info,insert)=>items.push({kind,label,info,insert});
  const {refs,ctes}=sources(tokens,catalog,caret,querySchema);
  const targets=qualifier?refs.filter(r=>lower(r.alias)===qualifier):refs;
  if (!tables) {
    // A qualified reference hidden by a derived table cannot see all fields
    // of the underlying relation, even if that relation is in the catalog.
    const scope=refs.length?targets:catalog.filter(t=>!qualifier || t.name===qualifier).map(table=>({table}));
    for (const {table,alias} of scope) {
      for (const [name,type] of table.columns) {
        if (!matches(name)) continue;
        const qualify=!qualifier && targets.length>1 && alias;
        const info=qualifier || targets.length===1?type:(alias || keyOf(table))+" · "+type;
        add("field",name,info,(qualify?quoted(alias)+".":"")+quoted(name));
        if (items.length>=40) break;
      }
      if (items.length>=40) break;
    }
  }
  if (tables || (!targets.length && (qualifier || prefix))) {
    if (!qualifier) for (const {name} of ctes.values())
      if (matches(name)) add("table",name,"CTE",quoted(name));
    for (const t of catalog) {
      if (qualifier && t.layer!==qualifier) continue;
      if (!matches(t.name) && !matches(keyOf(t))) continue;
      add("table",qualifier?t.name:keyOf(t),relationKind(t)==="table"?"Table":"View",
        (qualifier && !qualify?"":schemaSQL(t.layer)+".")+quoted(t.name));
    }
  }
  if (!qualifier && !tables) {
    for (const name of keywords) if (matches(name)) add("keyword",name,"Keyword",name);
    for (const name of functions) if (matches(name)) add("function",name,"Function",name+"()");
  }
  const exact=items.some(item=>lower(item.label)===prefix);
  if (!manual && exact) return null;
  if (!qualifier && (prefix || manual)) {
    const templates=snippets.filter(s=>matches(s.name)).map(s=>({
      kind:"snippet",label:s.name,info:s.description?"Snippet · "+s.description:"Snippet",insert:s.source
    }));
    // Do not shadow an exact field or keyword, or unrelated completions
    // when Ctrl+Space is pressed on a blank line.
    if (prefix && !exact) items.unshift(...templates);
    else items.push(...templates);
  }
  return {start,end,items:items.slice(0,40)};
}

function position(input,list) {
  const {left,top,height}=textPoint(input,input.selectionStart);
  const rect=input.getBoundingClientRect();
  const x=rect.left+left-input.scrollLeft;
  const y=rect.top+top-input.scrollTop;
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
export function attachCompletion(input,getCatalog,getQuerySchema=()=>undefined,getSnippets=()=>[]) {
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
    if (kind==="snippet") return insertSnippet(input,start,end,text);
    if (input.maxLength>0 && input.value.length-(end-start)+text.length>input.maxLength) return;
    insertText(input,start,end,text);
    if (kind==="function") input.setSelectionRange(start+text.length-1,start+text.length-1);
  }
  function show(manual) {
    dismiss();
    if (!manual && isSnippetActive(input)) return;
    if (input.readOnly || input.disabled || input.selectionStart!==input.selectionEnd ||
        document.activeElement!==input || input.closest('.nb-cell:not([data-type="sql"])')) return;
    const result=suggestions(input.value,input.selectionStart,getCatalog(),manual,getQuerySchema(),getSnippets());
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
    if ((e.ctrlKey || e.metaKey) && e.key===" " && !input.closest('.nb-cell:not([data-type="sql"])')) {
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
  },{capture:true}); // An explicit completion owns Tab and Escape before snippet navigation.
  return dismiss;
}
