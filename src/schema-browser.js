import {$,node,button,insertText} from "./dom.js";
import {keyOf,quoted} from "./project.js";
import {relationKind,schemaNames,schemaSQL} from "./schemas.js";
import {catalogMatches} from "./catalog-navigation.js";
import {relationIcon} from "./catalog-ui.js";

const paths={
  insert:"M4 5l5 5-5 5M11 5l5 5-5 5",
  copy:"M7 7h10v10H7z M4 13H3V3h10v1",
  open:"M11 3h6v6M17 3l-8 8M8 4H4v12h12v-4"
};
function tool(kind,label,act) {
  const b=button(null,act,"treeTool "+(kind==="open"?"catalogOpen":kind));
  b.setAttribute("aria-label",label);
  b.title=label;
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 20 20");
  svg.setAttribute("aria-hidden","true");
  const path=document.createElementNS(svg.namespaceURI,"path");
  path.setAttribute("d",paths[kind]);
  svg.append(path);
  b.append(svg);
  return b;
}

export function schemaBrowser(state,editor,choose,canEdit){
  const tree=$("tree"),filter=$("catalogKind"),status=$("browserStatus");
  const expanded=new WeakSet();
  function message(note){
    status.hidden=!note;
    status.textContent=note;
  }
  function insert(reference){
    if(!canEdit())return;
    const {selectionStart:start,selectionEnd:end,maxLength}=editor;
    if(maxLength>=0 && editor.value.length+reference.length-(end-start)>maxLength)
      return message("This reference would exceed the SQL length limit.");
    message("");
    $("browse").setAttribute("aria-expanded","false");
    insertText(editor,start,end,reference);
  }
  function actions(key,column,reference){
    const label=column===undefined?key:key+"."+column;
    const bar=node("div",null,"treeActions");
    bar.append(tool("insert","Insert "+label,()=>insert(reference)),
      tool("copy","Copy "+label,async()=>{
        let note;
        try {await navigator.clipboard.writeText(reference);note="Copied "+reference;}
        catch {note="Clipboard unavailable. Copy this name manually: "+reference;}
        if(bar.isConnected)message(note);
      }),tool("open","Open "+label+" in Catalog",()=>choose(key,column)));
    return bar;
  }
  function row({t,column,hint},inline,term) {
    const key=keyOf(t),kind=relationKind(t);
    const item=node("div");
    item.dataset.relation=key;
    const line=node("div",null,"relationRow");
    const name=button(t.name,inline?toggle:()=>choose(key,column),inline?"relationName":"relationName catalogOpen");
    name.prepend(relationIcon(t));
    name.title=(kind==="table"?"Table":"View")+" · "+key;
    const checks=state.quality.filter(q=>q.table===key);
    const failures=checks.filter(q=>!q.passed);
    if(checks.length){
      const mark=node("span",failures.length?"!":"✓",failures.length?"qualityWarning":"qualityPassed");
      mark.setAttribute("aria-hidden","true");
      name.title+=" · "+(failures.length?failures.length+" failed expectation"+(failures.length===1?"":"s")+" · See Quality":"All expectations passed");
      name.append(mark);
    }
    if(hint){
      name.append(node("small",hint));
      name.title+=" · "+hint;
    }
    name.setAttribute("aria-description",name.title+(checks.length?"":" · No checks run"));
    if(state.selected===key)name.setAttribute("aria-current","true");
    line.append(name);
    item.append(line);
    if(!inline)return item;
    line.append(actions(key,undefined,schemaSQL(t.layer)+"."+quoted(t.name)));
    const fields=node("div",null,"relationFields");
    fields.hidden=true;
    name.setAttribute("aria-expanded","false");
    item.append(fields);
    if(expanded.has(t))toggle();
    function toggle(){
      const opening=fields.hidden;
      name.setAttribute("aria-expanded",String(opening));
      fields.hidden=!opening;
      if(!opening){expanded.delete(t);return;}
      expanded.add(t);
      if(fields.childElementCount)return;
      for(const [field,type] of t.columns){
        if(column!==undefined && column!==field && !(key+"."+field).toLowerCase().includes(term))continue;
        const ref=quoted(field);
        const line=node("div",null,"relationRow columnRow");
        const label=button(field,()=>insert(ref),"fieldName");
        label.title="Insert "+key+"."+field+" · "+type;
        label.append(node("small",type));
        if(term && (field===column || field.toLowerCase().includes(term)))line.classList.add("fieldMatch");
        line.append(label,actions(key,field,ref));
        fields.append(line);
      }
    }
    return item;
  }
  return function render(inline,expand){
    tree.classList.toggle("inlineCatalog",inline);
    filter.hidden=!inline;
    message("");
    const term=$("find").value.trim().toLowerCase();
    const kind=inline?filter.value:"";
    const entries=catalogMatches(state,term).filter(({t})=>!kind || relationKind(t)===kind);
    tree.replaceChildren();
    $("count").textContent=entries.length;
    const tables=entries.filter(({t})=>relationKind(t)==="table").length,views=entries.length-tables;
    $("count").title=tables+" table"+(tables===1?"":"s")+" · "+views+" view"+(views===1?"":"s");
    for(const layer of schemaNames(state.project)){
      const matches=entries.filter(({t})=>t.layer===layer);
      if(!matches.length && (kind || term && !layer.includes(term)))continue;
      const group=node("details");
      group.dataset.schema=layer;
      if(["bronze","silver","gold"].includes(layer))group.className=layer;
      const heading=node("summary",layer);
      heading.append(node("span",matches.length));
      group.open=!!matches.length || !!term || expand===layer;
      group.append(heading);
      if(!matches.length)group.append(node("p","No tables or views","layerHint"));
      for(const entry of matches)group.append(row(entry,inline,term));
      tree.append(group);
    }
    if(!tree.childElementCount)tree.append(node("p","No matches","catalogHint"));
  };
}
