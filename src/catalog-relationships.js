import {$, action, button, dismiss, field, modal, node, problem, select} from "./ui.js";
import {keyOf} from "./project.js";
import {runKeyCheck} from "./catalog-model.js";

const hint=text=>node("p",text,"catalogHint");
const group=(cls,...items)=>{
  const el=node("div",null,cls);
  el.append(...items);
  return el;
};
const count=(n,word="row")=>n.toLocaleString()+" "+word+(n===1?"":"s");
const mark=primary=>node("span",primary?"PK":"FK","keyMark"+(primary?" keyPrimary":""));

export function keyMarkers(entry,column,cell){
  for(const primary of [true,false]){
    if(primary?!entry.primaryKey?.includes(column):!entry.foreignKeys?.some(k=>k.columns.includes(column))) continue;
    const badge=mark(primary);
    badge.title=primary?"Primary key":"Foreign key";
    badge.setAttribute("role","img");
    badge.setAttribute("aria-label",badge.title);
    cell.append(" ",badge);
  }
}

// The editor owns just the selected table. A parent edit cannot silently
// remap a child to different columns, even if all of their types match.
function editKey(ctx,entry,parents,index,back){
  const primary=index===undefined;
  const old=primary?entry.primaryKey:entry.foreignKeys?.[index];
  const owner=entry.table;
  const heading=(old?"Edit ":"Add ")+(primary?"primary key":"foreign key");
  const root=group("keyEditor",node("strong",owner));
  const columns=node("div");
  const types=table=>new Map(ctx.state.catalog.find(t=>keyOf(t)===table).columns);
  const local=types(owner);
  const pick=(i,value,type)=>{
    const options=[["","Choose column"]];
    for(const [name,t] of local) if(!type || t===type) options.push([name,name]);
    const control=select(options,value??"");
    control.setAttribute("aria-label","Column "+(i+1));
    return control;
  };
  let controls=[],source;
  if(primary){
    const add=button("Add column",()=>draw([...controls.map(c=>c.value),""],controls.length),"catalogText");
    function draw(names,focus){
      controls=names.map((name,i)=>pick(i,name));
      columns.replaceChildren();
      controls.forEach((control,i)=>{
        const row=group("keyPick",field("Column "+(i+1),control));
        if(names.length>1){
          const remove=button("×",()=>draw(controls.filter(c=>c!==control).map(c=>c.value),Math.min(i,names.length-2)),"catalogEdit");
          remove.setAttribute("aria-label","Remove column "+(i+1));
          row.append(remove);
        }
        columns.append(row);
      });
      add.disabled=names.length>=Math.min(local.size,16);
      if(focus!==undefined) controls[focus].focus();
    }
    draw(old || [""]);
    root.append(hint("Choose the columns that together identify one row. Order matters for references."),columns,add);
  }else{
    source=select([["","Choose table"],...[...parents.keys()].sort().map(t=>[t,t])],old?.source);
    const drafts=new Map();
    let previous;
    function populate(){
      if(previous) drafts.set(previous,controls.map(c=>c.value));
      const table=source.value;
      previous=table;
      columns.replaceChildren();
      controls=[];
      if(!table) return;
      const target=types(table);
      columns.replaceChildren(group("keyPair",node("strong","Foreign key"),node("strong","Primary key")));
      controls=parents.get(table).map((name,i)=>{
        const type=target.get(name);
        const initial=old?.source===table?old.columns[i]:local.get(name)===type?name:"";
        const value=drafts.get(table)?.[i]??initial;
        const control=pick(i,value,type);
        const column=node("span",name);
        column.id="keyTarget"+i;
        column.append(node("small",type));
        control.setAttribute("aria-describedby",column.id);
        const row=group("keyPair",control,column);
        columns.append(row);
        if(control.options.length===1) control.options[0].text="No matching type";
        return control;
      });
    }
    populate();
    source.onchange=populate;
    root.append(field("Referenced table",source),columns,hint("Match each column of the primary key. Only columns with the same type are listed."));
  }
  root.onchange=()=>{$("error").hidden=true;};
  modal(heading,root);
  async function commit(remove){
    const next={...entry};
    const names=controls.map(c=>c.value);
    if(!remove){
      if(source && !source.value){
        source.focus();
        throw Error("Choose the table with the primary key you want to reference.");
      }
      if(source && controls.some(c=>c.options.length===1)){
        source.focus();
        throw Error("No matching column type. Choose another referenced table.");
      }
      const invalid=names.findIndex((name,i)=>!name || names.indexOf(name)!==i);
      if(invalid>=0){
        controls[invalid].focus();
        throw Error("Choose a different column for each part of the key.");
      }
    }
    let selection;
    if(primary){
      if(old && (remove || old.length!==names.length || old.some((c,i)=>c!==names[i]))){
        const related=ctx.state.project.annotations.find(a=>a.foreignKeys?.some(k=>k.source===owner));
        if(related) throw Error("Remove the foreign key on "+related.table+" before changing this primary key.");
      }
      if(remove) delete next.primaryKey;
      else next.primaryKey=names;
    }else{
      const list=[...(entry.foreignKeys || [])];
      if(remove) list.splice(index,1);
      else{
        list[index]={columns:names,source:source.value,sourceColumns:parents.get(source.value)};
        selection={child:owner,index};
      }
      if(list.length) next.foreignKeys=list;
      else delete next.foreignKeys;
    }
    await ctx.save(next);
    dismiss();
    ctx.showPanel("columns");
    $("viewRelationships")?.focus();
    relationships(ctx,selection);
  }
  if(old) action("Remove key",()=>{
    modal("Remove "+(primary?"primary":"foreign")+" key?",
      node("p","Remove the declaration on "+owner+" ("+(primary?old:old.columns).join(", ")+")? Data and quality expectations stay unchanged."));
    action("Cancel",()=>editKey(ctx,entry,parents,index,back)).focus();
    action("Remove key",()=>commit(true),"remove");
  },"remove");
  action("Cancel",back);
  action("Save key",()=>commit(false),"accent");
  (source || controls[0]).focus();
}

function diagram(ctx,owner,link){
  const diagram=node("div",null,"keyDiagram"+(link.child?"":" keySingle"));
  const {child,parent,columns,sourceColumns}=link;
  const side=(table,primary)=>{
    const name=table===owner?node("strong",table):
      button(table,()=>{dismiss();ctx.follow(table,null,"columns");},"catalogText");
    const [schema,object]=table.split(".");
    const label=node("span",schema+".");
    label.append(node("wbr"),object);
    name.replaceChildren(label);
    const head=group("keyHead",node("small",primary?"Primary key":"Foreign key"),name);
    const types=new Map(ctx.state.catalog.find(t=>keyOf(t)===table).columns);
    diagram.append(head);
    return column=>{
      const cell=group("keyCell",mark(primary),node("span",column),node("small",types.get(column)));
      diagram.append(cell);
    };
  };
  const left=child && side(child,false);
  if(child) diagram.append(node("span","References","keyDirection"));
  const right=side(parent,true);
  sourceColumns.forEach((name,i)=>{
    if(child){
      left(columns[i]);
      const arrow=node("span",null,"keyArrow");
      arrow.setAttribute("aria-hidden","true");
      diagram.append(arrow);
    }
    right(name);
  });
  return diagram;
}

function counts(table,primary,{rows,failed,incomplete},self){
  const issue=primary?[incomplete?count(incomplete,"null key row"):"",
    failed>incomplete?count(failed-incomplete,"duplicate row"):""].filter(Boolean).join(", "):
    failed?count(failed,"orphan row"):"";
  const skipped=!primary && incomplete?" · "+count(incomplete,"incomplete row")+" skipped":"";
  return group("keyResult",node("strong",failed?"Failed":"Passed",failed?"jobFailure":"keyOK"),
    node("span",table+" · "+count(rows)+(issue?" · "+issue:"")+skipped+(self?(primary?" · Primary key":" · Foreign key"):"")));
}

export function relationships(ctx,selected){
  const owner=keyOf(ctx.t);
  const notes=ctx.state.project.annotations.filter(a=>a.column===undefined);
  const entry=notes.find(a=>a.table===owner) || {table:owner};
  const parents=new Map(notes.filter(a=>a.primaryKey).map(a=>[a.table,a.primaryKey]));
  const links=[];
  for(const {table,foreignKeys=[]} of notes) for(const [i,key] of foreignKeys.entries()){
    if(owner===table || owner===key.source)
      links.push({...key,child:table,parent:key.source,index:i});
  }
  if(entry.primaryKey && !links.some(l=>l.parent===owner))
    links.push({parent:owner,sourceColumns:entry.primaryKey});
  const root=group("keyExplorer",node("strong",owner),hint("Declared keys are informational. They are not enforced."));
  const tools=group("catalogControls");
  const target=selected && links.findIndex(l=>l.child===selected.child && l.index===selected.index);
  const picker=select(links.map(({child,columns,parent},i)=>[i,
    child?child+" ("+columns.join(", ")+") → "+parent:parent+" · Primary key"]),target>=0?target:0);
  const current=()=>links[picker.selectedIndex];
  const back=()=>relationships(ctx,current());
  const primary=button(entry.primaryKey?"Edit primary key":"Add primary key",
    ()=>editKey(ctx,entry,parents,undefined,back));
  const add=button("Add foreign key",()=>editKey(ctx,entry,parents,entry.foreignKeys?.length??0,back));
  tools.append(primary,add);
  add.disabled=!parents.size;
  root.append(tools);
  if(!parents.size) root.append(hint("Declare a primary key on the referenced table first."));
  const stage=node("div");
  const feedback=node("div",null,"keyFeedback");
  feedback.setAttribute("role","status");
  if(links.length>1) root.append(field("Relationship",picker));
  root.append(stage,feedback);
  modal("Relationships",root);
  function show(){
    feedback.replaceChildren();
    const link=current();
    if(!link) return;
    stage.replaceChildren(diagram(ctx,owner,link));
    if(link.child===owner)
      stage.append(button("Edit foreign key",()=>editKey(ctx,entry,parents,link.index,back),"catalogText"));
  }
  picker.onchange=show;
  show();
  action("Done",dismiss);
  if(links.length){
    const check=action("Check keys",async()=>{
      const link=current();
      feedback.textContent="Checking all rows…";
      const pending=ctx.runBatch(async request=>{
        const run=(name,key)=>runKeyCheck(name,key,msg=>request(msg.sql));
        const parent=await run(link.parent,link.sourceColumns);
        const child=link.child && await run(link.child,{columns:link.columns,source:link.parent,sourceColumns:link.sourceColumns});
        return {parent,child};
      },"Checking keys…");
      const stop=action("Stop",ctx.stop,"stop");
      stop.focus();
      $("dialog").oncancel=e=>{e.preventDefault();ctx.stop();};
      try{
        const {parent,child}=await pending;
        const self=link.child===link.parent;
        feedback.replaceChildren(counts(link.parent,true,parent,self));
        if(child) feedback.append(counts(link.child,false,child,self));
      }catch(error){
        feedback.textContent=error.message==="Stopped."?"Check stopped.":"Could not check keys. Review the source definitions and try again.";
      }finally{
        stop.remove();
        $("dialog").oncancel=null;
        check.focus();
      }
    },"accent");
  }
}
