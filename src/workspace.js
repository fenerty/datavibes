import {isRelationName,isSchemaName} from "./schemas.js";
import { readBoards } from "./dashboard-model.js";
import { validName } from "./parameters.js";
import { readAggregates } from "./transforms.js";
import { readFormulas } from "./pipeline-formulas.js";

// Only plain project fields cross the file boundary. Never spread objects
// from disk into a live step, a draft, or a worker message.
function requireValue(valid) {
  if (!valid) throw Error("Invalid workspace settings. Choose an intact datavibes project.");
}
function record(value) {
  requireValue(value && typeof value==="object" && !Array.isArray(value));
  return value;
}
function list(value,max,min=0) {
  requireValue(Array.isArray(value) && value.length>=min && value.length<=max);
  return value;
}
function text(value,limit=16000) {
  requireValue(typeof value==="string" && value.length<=limit && !value.includes("\0"));
  return value;
}
function flag(value) {
  requireValue(typeof value==="boolean");
  return value;
}
function choice(value,options) {
  requireValue(options.includes(value));
  return value;
}
function position(value,length) {
  requireValue(Number.isInteger(value) && value>=0 && value<length);
  return value;
}

export function projectName(name) {
  if (typeof name!=="string" || !name.trim() || name.length>80 || /[\x00-\x1f]/.test(name))
    throw Error("Enter a project name of up to 80 characters.");
  return name.trim();
}

export const maxNotebookCells=100;
export const maxCellTitle=128;
export const maxCellCharts=6;
export const maxNotebooks=12;
export const maxFolders=100;
export const maxDrafts=1024;
export const maxSnippets=50;
export const maxOtherPipelines=100;

export function objectName(value) {
  if (typeof value!=="string" || !value.trim() || value.length>80 || /[\x00-\x1f\x7f-\x9f/\\]/.test(value))
    throw Error("Enter a name of up to 80 characters without slashes or control characters.");
  return value.trim();
}

const nameKey=value=>value.trim().normalize("NFC").toLowerCase();
export const equalName=(a,b)=>nameKey(a)===nameKey(b);

function folderId(value) {
  requireValue(Number.isSafeInteger(value) && value>=0);
  return value;
}

export function notebookName(name) {
  if (typeof name!=="string" || !name.trim() || name.length>80 || /[\x00-\x1f\x7f-\x9f]/.test(name))
    throw Error("Enter a notebook name of up to 80 characters.");
  return name.trim();
}

export function cellTitle(value) {
  if (typeof value!=="string" || !value.trim() || value.length>maxCellTitle || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(value))
    throw Error("Enter a cell title on one line of up to "+maxCellTitle+" characters.");
  return value.trim();
}

// Only types and names cross the project boundary, never widget values.
function readParameters(source,target,key="parameters") {
  if (source[key]===undefined) return;
  const seen=new Set();
  target[key]=list(source[key],32,1).map(item=>{
    const {name,type}=record(item);
    requireValue(typeof name==="string" && validName(name) && !seen.has(name));
    seen.add(name);
    return {name,type:choice(type,["text","number","date","dateRange"])};
  });
}

export function hasParameters(w,type) {
  const matches=list=>list?.some(p=>type===undefined || p.type===type);
  return Boolean(w && (w.drafts.some(d=>matches(d.parameters) || matches(d.originalParameters)) ||
    matches(w.notebook?.parameters) || w.organizer?.notebooks.some(b=>matches(b.parameters))));
}

function readCellCharts(viz) {
  requireValue(Object.keys(record(viz)).every(key=>["items","active"].includes(key)));
  const names=new Set(["table"]);
  const items=Array.from(list(viz.items,maxCellCharts,1),item=>{
    requireValue(Object.keys(record(item)).every(key=>["name","kind","dimension","field"].includes(key)));
    const name=text(item.name).trim(), key=nameKey(name);
    requireValue(name && name.length<=64 && !/[\x00-\x1f\x7f-\x9f]/.test(item.name) && !names.has(key));
    names.add(key);
    const dimension=text(item.dimension),field=text(item.field);
    requireValue(dimension.trim() && field.trim() && dimension!==field);
    return {name,kind:choice(item.kind,["Bar","Line"]),dimension,field};
  });
  return {items,active:viz.active===null?null:position(viz.active,items.length)};
}

function readViz({viz},target) {
  if (viz?.items!==undefined || viz?.active!==undefined) {
    requireValue(target.type==="sql");
    target.viz=readCellCharts(viz);
  } else if (viz!==undefined && (target.type===undefined || target.type==="sql")) {
    // Earlier projects stored one chart on a query or SQL cell.
    record(viz);
    target.viz={kind:choice(viz.kind,["Line","Bar"]),field:text(viz.field)};
    if (viz.table!==undefined && flag(viz.table)) target.viz.table=true;
  }
  return target;
}

export function versionedObjects(w) {
  const books=[w.notebook,...(w.organizer?.notebooks ?? [])].filter(Boolean);
  return [...w.drafts.filter(d=>d.folder!==undefined),...books,...books.flatMap(b=>b.cells),...(w.boards?.items ?? [])];
}

export function enhanced(w) {
  return !!w && (w.identity!==undefined || w.drafts.some(d=>d.viz) || versionedObjects(w).some(item=>item.viz));
}

function someCell(w,match) {
  return !!w && [w.notebook,...(w.organizer?.notebooks || [])].some(b=>b?.cells.some(match));
}
export const hasPython=w=>someCell(w,c=>c.type==="python");
export const hasCellCharts=w=>someCell(w,c=>c.viz?.items);
export const hasCellTitles=w=>someCell(w,c=>c.title!==undefined);

export function readNotebook(value) {
  const book=record(value);
  const cells=list(book.cells,maxNotebookCells,1).map(cell=>{
    record(cell);
    const next={type:choice(cell.type,["sql","text","python"]),source:text(cell.source)};
    if (cell.title!==undefined) next.title=cellTitle(cell.title);
    return readViz(cell,next);
  });
  const notebook={name:notebookName(book.name),cells,active:position(book.active,cells.length)};
  readParameters(book,notebook);
  if (book.folder!==undefined && folderId(book.folder)!==0) notebook.folder=book.folder;
  return notebook;
}

export function readDraft(value) {
  const d = record(value);
  const draft = {title:text(d.title,256),sql:text(d.sql),original:text(d.original)};
  readViz(d,draft);
  readParameters(d,draft);
  readParameters(d,draft,"originalParameters");
  for (const key of ["querySchema","originalQuerySchema"]) if (d[key]!==undefined) {
    requireValue(isSchemaName(d[key]));
    draft[key]=d[key];
  }
  // Unlike a notebook, a query at the root needs an explicit folder marker.
  if (d.folder!==undefined) {
    draft.title=objectName(d.title);
    draft.folder=folderId(d.folder);
    return draft;
  }
  if (d.layer!==undefined) {
    requireValue(isSchemaName(d.layer));
    draft.layer=d.layer;
  }
  if (d.name!==undefined) draft.name=text(d.name,63);
  if (d.target!==undefined) draft.target=text(d.target,127);
  return draft;
}

function readOrganizer(value,{panel,drafts,notebook,boards}) {
  const queries=drafts.filter(d=>d.folder!==undefined);
  if (value===undefined) {
    requireValue(panel!=="workspace" && !queries.length && !notebook?.folder && !boards?.items.some(b=>b.folder));
    return;
  }
  const data=record(value);
  const parents=new Map();
  const folders=list(data.folders,maxFolders).map(item=>{
    const {id,parent,name}=record(item);
    requireValue(folderId(id)>0 && !parents.has(id));
    parents.set(id,folderId(parent));
    return {id,parent,name:objectName(name)};
  });
  // Parents can follow children in a file. Every chain must reach the root.
  for (const {id} of folders) {
    let cursor=id;
    for (let depth=0;cursor!==0;depth++) {
      requireValue(depth<folders.length && parents.has(cursor));
      cursor=parents.get(cursor);
    }
  }
  const current=folderId(data.current);
  requireValue(current===0 || parents.has(current));
  const notebooks=list(data.notebooks,maxNotebooks-1).map(readNotebook);
  requireValue(!notebooks.length || notebook);
  if (!folders.length && !queries.length && !notebooks.length && panel!=="workspace") {
    requireValue(!notebook?.folder && !boards?.items.some(b=>b.folder));
    return;
  }
  const siblings=new Set();
  function place(type,folder,name) {
    requireValue(folder===0 || parents.has(folder));
    const key=type+":"+folder+":"+nameKey(name);
    if (siblings.has(key)) throw Error("Choose a different "+type+" name.");
    siblings.add(key);
  }
  for (const folder of folders) place("folder",folder.parent,folder.name);
  for (const query of queries) place("query",query.folder,query.title);
  if (notebook) place("notebook",notebook.folder??0,notebook.name);
  for (const book of notebooks) place("notebook",book.folder??0,book.name);
  for (const board of boards?.items || []) {
    requireValue(!board.folder || parents.has(board.folder));
    // The dashboard picker lists all dashboards together across folders.
    place("dashboard",0,board.name);
  }
  return {folders,current,notebooks};
}

function readFilter(value) {
  const f=record(value);
  return {name:text(f.name),op:choice(f.op,["eq","neq","contains","gt","gte","lt","lte","blank","present"]),
    value:text(f.value,1024)};
}

function readStep(value,i) {
  const s=record(value);
  requireValue(i===2 || s.aggregates===undefined);
  requireValue(i===1 || s.formulas===undefined);
  const step={customSql:s.customSql===null?null:text(s.customSql)};
  const flexible=s.layer!==undefined;
  if (flexible) {
    requireValue(isSchemaName(s.layer));
    step.layer=s.layer;
  }
  if (flexible || i!==0) {
    // A name can still be an unfinished edit. Only a link to a saved
    // definition must be a complete, qualified view identity.
    step.name=text(s.name,63);
    step.saved=s.saved===null?null:text(s.saved,127);
    if (flexible && step.saved!==null) requireValue(isRelationName(step.saved));
  } else requireValue(s.name===undefined && s.saved===undefined);
  if (i===0) {
    const others=list(s.others,flexible?2047:1024).map(k=>text(k,127));
    requireValue(new Set(others).size===others.length && !others.includes(s.first));
    if (s.leftKey2!==undefined || s.rightKey2!==undefined) {
      requireValue(["left","inner"].includes(s.mode));
      step.leftKey2=text(s.leftKey2);
      step.rightKey2=text(s.rightKey2);
      requireValue((!step.leftKey2 || step.leftKey2!==s.leftKey) &&
        (!step.rightKey2 || step.rightKey2!==s.rightKey && step.rightKey2!==s.rightSum));
    }
    if (s.rightSum!==undefined) {
      requireValue(["left","inner"].includes(s.mode) && s.rightKey && s.rightSum && s.rightSum!==s.rightKey);
      step.rightSum=text(s.rightSum);
    }
    return {...step,first:text(s.first,127),others,right:s.right===null?null:text(s.right,127),
      mode:choice(s.mode,["single","append","left","inner"]),leftKey:text(s.leftKey),rightKey:text(s.rightKey)};
  }
  if (i===1) {
    const columns=list(s.columns,1024,1).map(c=>{
      record(c);
      return {name:text(c.name),as:text(c.as),type:choice(c.type,["keep","text","trim","number","integer","date","timestamp"]),
        keep:flag(c.keep)};
    });
    const d=record(s.dedup);
    if (s.formulas!==undefined) {
      step.formulas=readFormulas(s.formulas);
      // Bind to the same original fields even when an output borrows
      // another column's name or the input isn't projected.
      const names=new Set(["",...columns.map(c=>c.name)]); // Empty means no selection yet.
      requireValue(step.formulas.every(({left,right})=>names.has(left) &&
        (right.column===undefined || names.has(right.column))));
    }
    if (s.filter2!==undefined || s.logic!==undefined) {
      step.filter2=readFilter(s.filter2);
      step.logic=choice(s.logic,["and","or"]);
    }
    return {...step,columns,selected:position(s.selected,columns.length),expanded:flag(s.expanded),
      filtering:flag(s.filtering),checking:flag(s.checking),
      filter:readFilter(s.filter),dedup:{key:text(d.key),measure:text(d.measure)}};
  }
  if (s.group2!==undefined) {
    step.group2=text(s.group2);
    requireValue(step.group2 && s.group && step.group2!==s.group);
  }
  if (s.aggregates!==undefined) {
    requireValue(s.operation===undefined && s.measure===undefined);
    step.aggregates=readAggregates(s.aggregates);
  } else {
    step.operation=choice(s.operation,["count","sum","avg","min","max"]);
    step.measure=text(s.measure);
  }
  return {...step,group:text(s.group),period:choice(s.period,["none","day","month","year"]),checked:flag(s.checked)};
}

function readPipeline(value) {
  const pipeline=record(value);
  const steps=list(pipeline.steps,3,1).map(readStep);
  requireValue(steps.every(s=>(s.layer===undefined)===(steps[0].layer===undefined)));
  return {steps,index:position(pipeline.index,steps.length),expanded:flag(pipeline.expanded),
    ...(pipeline.graph===undefined?{}:{graph:flag(pipeline.graph)})};
}

// These are editor templates. Keep their text intact and never interpret it here.
export function readSnippets(items) {
  if (!Array.isArray(items) || !items.length || items.length>maxSnippets)
    throw Error("Include 1 to "+maxSnippets+" SQL snippets.");
  const names=new Set();
  return Array.from(items,item=>{
    requireValue(Object.keys(record(item)).every(key=>["name","description","source"].includes(key)));
    const {name,description,source}=item;
    if (!validName(name))
      throw Error("Start a snippet name with a letter or underscore. Use up to 63 letters, numbers and underscores.");
    if (names.has(name.toLowerCase())) throw Error("Use a unique name for each SQL snippet.");
    names.add(name.toLowerCase());
    if (!text(source).trim()) throw Error("Enter the SQL snippet text.");
    return {name,description:text(description,200),source};
  });
}

export function readWorkspace(input) {
  const w=record(input);
  const drafts=list(w.drafts,maxDrafts,1).map(readDraft);
  const pipeline=w.pipeline===null?null:readPipeline(w.pipeline);
  const others=list(w.others,maxOtherPipelines).map(readPipeline);
  const boards=w.boards===undefined?undefined:readBoards(w.boards);
  const notebook=w.notebook===undefined?undefined:readNotebook(w.notebook);
  const panel=choice(w.panel,["pipeline","editor","columns","lineage","sample","quality","dashboard","jobs","notebook","workspace"]);
  requireValue(panel!=="pipeline" || pipeline);
  requireValue(panel!=="dashboard" || boards);
  requireValue(panel!=="notebook" || notebook);
  const organizer=readOrganizer(w.organizer,{panel,drafts,notebook,boards});
  const result={drafts,active:position(w.active,drafts.length),selected:text(w.selected,127),panel,pipeline,others,
    ...(w.snippets!==undefined?{snippets:readSnippets(w.snippets)}:{}),
    ...(boards?{boards}:{}),
    ...(notebook?{notebook}:{}),
    ...(organizer?{organizer}:{}),
    chart:w.chart===null?null:text(w.chart),
    status:choice(w.status??null,[null,"repeat","conflict","missing_key","invalid_measure","accepted"])};
  if (w.identity!==undefined) {
    const ids=list(w.identity,3000);
    requireValue(ids.length===versionedObjects(result).length+1 && new Set(ids).size===ids.length);
    requireValue(ids.every(id=>typeof id==="string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)));
    result.identity=[...ids];
  }
  if(w.bookmarks!==undefined) {
    const bookmarks=record(w.bookmarks);
    const members=new Set(result.identity?.slice(1));
    requireValue(!!result.identity);
    const readList=(names,max)=>{
      const ids=list(names,max);
      requireValue(ids.every(id=>members.has(id)) && new Set(ids).size===ids.length);
      return [...ids];
    };
    result.bookmarks={favorites:readList(bookmarks.favorites,1100),recent:readList(bookmarks.recent,20)};
  }
  return result;
}

// Store only references to catalog objects. A null customSql means regenerate
// from controls. Even an empty string is a real in-progress custom edit.
export function snapshotPipeline({steps,index,expanded,graph}) {
  if (!steps.length) return null;
  const key = t=>t?t.layer+"."+t.name:null;
  return {index,expanded,...(graph?{graph:true}:{}),steps:steps.map((s,i)=>{
    const step={customSql:s.custom?s.sql:null};
    if (s.layer!==undefined) step.layer=s.layer;
    if (s.layer!==undefined || i!==0) {
      step.name=s.name;
      step.saved=key(s.saved);
    }
    if (i===0) return {...step,first:key(s.first),others:[...s.others].map(key),right:key(s.right),
      mode:s.mode,leftKey:s.leftKey,rightKey:s.rightKey,
      ...(s.leftKey2!==undefined?{leftKey2:s.leftKey2,rightKey2:s.rightKey2}:{}),...(s.rightSum?{rightSum:s.rightSum}:{})};
    if (i===1) return {...step,columns:s.columns.map(({name,as,type,keep})=>({name,as,type,keep})),
      ...(s.formulas!==undefined?{formulas:readFormulas(s.formulas)}:{}),
      selected:s.selected,expanded:!!s.expanded,filtering:s.filtering,checking:s.checking,
      filter:{name:s.filter.name,op:s.filter.op,value:s.filter.value},
      ...(s.filter2?{logic:s.logic,filter2:readFilter(s.filter2)}:{}),
      dedup:{key:s.dedup.key??"",measure:s.dedup.measure??""}};
    const summary=s.aggregates===undefined?{operation:s.operation,measure:s.measure}:{aggregates:readAggregates(s.aggregates)};
    return {...step,...summary,group:s.group,...(s.group2?{group2:s.group2}:{}),period:s.period,checked:s.checked};
  })};
}
