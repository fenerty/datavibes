import {parameterLabel} from "./parameters.js";
import {readBoards,validateBoards} from "./dashboard-model.js";
import {dashboardInputs} from "./dashboard-data.js";
import {objectName,readNotebook,readDraft} from "./workspace.js";

// Projecting an explicit list keeps drafts, the current page, publish
// settings, runtime values and session permissions out of every version.
export function sourceFor(type,item) {
  if(type==="Query"){
    const {title,original,originalParameters,originalQuerySchema,viz}=readDraft({...item,folder:0});
    return {title,original,sql:original,...(originalParameters?{originalParameters,parameters:originalParameters}:{}),
      ...(originalQuerySchema?{originalQuerySchema,querySchema:originalQuerySchema}:{}),
      ...(viz && item.sql===original?{viz}:{})};
  }
  if(type==="Notebook"){
    const {name,cells,parameters}=readNotebook(item);
    return {name,cells,active:0,...(parameters?{parameters}:{})};
  }
  if(type!=="Dashboard") throw Error("Choose a query, notebook or dashboard.");
  const {name,source,widgets,filters,pages,datasets,calculations,applyMode}=readBoards({active:0,items:[item]}).items[0];
  return {name,source,widgets,filters,...(datasets?{datasets}:{}),...(calculations?{calculations}:{}),
    ...(pages?{pages,page:0}:{}),...(applyMode?{applyMode}:{})};
}

export function versionItems(w,identity){
  const items=[];
  const folders=new Map(w.organizer?.folders.map(f=>[f.id,f]));
  function add(type,item) {
    const path=[];
    for(let f=folders.get(item.folder);f;f=folders.get(f.parent)){
      if(path.length>=100) throw Error("Choose an intact workspace folder.");
      path.unshift(f.name);
    }
    const source=sourceFor(type,item);
    const ids=type==="Notebook"?{cellIds:item.cells.map(identity.id)}:{};
    items.push({id:identity.id(item),type,name:source.title??source.name,folder:path.join(" / "),source,...ids});
  }
  for(const draft of w.drafts) if(draft.folder!==undefined) add("Query",draft);
  if(w.notebook) add("Notebook",w.notebook);
  for(const book of w.organizer?.notebooks || []) add("Notebook",book);
  for(const board of w.boards?.items || []) add("Dashboard",board);
  return items.sort((a,b)=>a.id.localeCompare(b.id));
}

export function dependencies(item,catalog){
  const source=sourceFor(item.type,item.source);
  if(item.type==="Dashboard"){
    validateBoards({active:0,items:[source]},catalog);
    return dashboardInputs(source);
  }
  return [];
}

export const maxArchiveBytes=10*1024*1024;
export function readArchive(text){
  if(new Blob([text]).size>maxArchiveBytes) throw Error("Choose a source version up to 10 MiB.");
  let data;
  try {data=JSON.parse(text);}
  catch {throw Error("Choose an intact Datavibes .version.json file.");}
  if(data?.format!=="datavibes-source-v1" || !Array.isArray(data.items) || data.items.length>1100)
    throw Error("Choose a Datavibes source version.");
  const ids=new Set();
  return data.items.map(({id,type,folder,source:raw,cellIds})=>{
    if(typeof id!=="string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) || ids.has(id) ||
       typeof folder!=="string" || folder.length>8400) throw Error("Invalid version item.");
    ids.add(id);
    const source=sourceFor(type,raw);
    const name=type==="Query"?objectName(source.title):source.name;
    if(cellIds!==undefined) {
      if(type!=="Notebook" || !Array.isArray(cellIds) || cellIds.length!==source.cells.length) throw Error("Invalid notebook cell IDs.");
      for(const key of cellIds) {
        if(typeof key!=="string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key) || ids.has(key))
          throw Error("Invalid notebook cell ID.");
        ids.add(key);
      }
    }
    return {id,type,name,folder,source,...(cellIds?{cellIds}:{})};
  });
}

export function describeSource(item) {
  if(!item) return "";
  const {type,name,folder,source:s}=item;
  const title=type+" · "+(folder?folder+" / ":"")+name;
  const parameters=(s.originalParameters || s.parameters || []).map(p=>":"+p.name+" · "+parameterLabel(p.type));
  function chart({viz}) {
    if (!viz) return "";
    if (!viz.items) return "\n"+viz.kind+" chart · "+viz.field+(viz.table?" · Table selected":"");
    return (viz.active===null?"\nTable selected":"")+viz.items.map(({name,kind,dimension,field},i)=>
      "\n"+name+" · "+kind+" chart · "+field+" by "+dimension+(viz.active===i?" · Selected":"")).join("");
  }
  const contents=type==="Notebook"?s.cells.map((c,i)=>
    "Cell "+(i+1)+" · "+c.type.toUpperCase()+(c.title?" · "+c.title:"")+"\n"+c.source+chart(c)).join("\n\n"):
    type==="Query"?s.original+chart(s):JSON.stringify(s,null,2);
  const scope=type==="Query" && s.originalQuerySchema?["Query schema · "+s.originalQuerySchema]:[];
  return [title,...scope,...parameters,"",contents].join("\n");
}

// Bound the work on very long notes. Only compare the changed middle.
export function changedSpan(left,right) {
  const a=left.split("\n"), b=right.split("\n");
  let start=0,end=0;
  while(start<a.length && a[start]===b[start]) start++;
  while(end<Math.min(a.length,b.length)-start && a.at(-1-end)===b.at(-1-end)) end++;
  return [a,b].map(lines=>[lines.slice(0,start),lines.slice(start,lines.length-end),lines.slice(lines.length-end)]);
}
