import { readBoards } from "./dashboard-model.js";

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

export function notebookName(name) {
  if (typeof name!=="string" || !name.trim() || name.length>80 || /[\x00-\x1f\x7f-\x9f]/.test(name))
    throw Error("Enter a notebook name of up to 80 characters.");
  return name.trim();
}

function readNotebook(value) {
  const book=record(value);
  const cells=list(book.cells,maxNotebookCells,1).map(cell=>{
    record(cell);
    return {type:choice(cell.type,["sql","text"]),source:text(cell.source)};
  });
  return {name:notebookName(book.name),cells,active:position(book.active,cells.length)};
}

function readDraft(value) {
  const d = record(value);
  const draft = {title:text(d.title,256),sql:text(d.sql),original:text(d.original)};
  if (d.layer!==undefined) draft.layer=choice(d.layer,["silver","gold"]);
  if (d.name!==undefined) draft.name=text(d.name,63);
  if (d.target!==undefined) draft.target=text(d.target,72);
  return draft;
}

function readStep(value,i) {
  const s=record(value);
  const step={customSql:s.customSql===null?null:text(s.customSql)};
  if (i===0) {
    const others=list(s.others,1024).map(k=>text(k,72));
    requireValue(new Set(others).size===others.length && !others.includes(s.first));
    return {...step,first:text(s.first,72),others,right:s.right===null?null:text(s.right,72),
      mode:choice(s.mode,["single","append","left","inner"]),leftKey:text(s.leftKey),rightKey:text(s.rightKey)};
  }
  step.name=text(s.name,63);
  step.saved=s.saved===null?null:text(s.saved,72);
  if (i===1) {
    const columns=list(s.columns,1024,1).map(c=>{
      record(c);
      return {name:text(c.name),as:text(c.as),type:choice(c.type,["keep","text","trim","number","integer","date","timestamp"]),
        keep:flag(c.keep)};
    });
    const f=record(s.filter), d=record(s.dedup);
    return {...step,columns,selected:position(s.selected,columns.length),expanded:flag(s.expanded),
      filtering:flag(s.filtering),checking:flag(s.checking),
      filter:{name:text(f.name),op:choice(f.op,["eq","neq","contains","gt","gte","lt","lte","blank","present"]),
        value:text(f.value,1024)},dedup:{key:text(d.key),measure:text(d.measure)}};
  }
  return {...step,operation:choice(s.operation,["count","sum","avg","min","max"]),measure:text(s.measure),
    group:text(s.group),period:choice(s.period,["none","day","month","year"]),checked:flag(s.checked)};
}

function readPipeline(value) {
  const pipeline=record(value);
  const steps=list(pipeline.steps,3,1).map(readStep);
  return {steps,index:position(pipeline.index,steps.length),expanded:flag(pipeline.expanded)};
}

export function readWorkspace(input) {
  const w=record(input);
  const drafts=list(w.drafts,1024,1).map(readDraft);
  const pipeline=w.pipeline===null?null:readPipeline(w.pipeline);
  const others=list(w.others,100).map(readPipeline);
  const boards=w.boards===undefined?undefined:readBoards(w.boards);
  const notebook=w.notebook===undefined?undefined:readNotebook(w.notebook);
  const panel=choice(w.panel,["pipeline","editor","columns","lineage","sample","quality","dashboard","jobs","notebook"]);
  requireValue(panel!=="pipeline" || pipeline);
  requireValue(panel!=="dashboard" || boards);
  requireValue(panel!=="notebook" || notebook);
  return {drafts,active:position(w.active,drafts.length),selected:text(w.selected,72),panel,pipeline,others,
    ...(boards?{boards}:{}),
    ...(notebook?{notebook}:{}),
    chart:w.chart===null?null:text(w.chart),
    status:choice(w.status??null,[null,"repeat","conflict","missing_key","invalid_measure","accepted"])};
}

// Store only references to catalog objects. A null customSql means regenerate
// from controls. Even an empty string is a real in-progress custom edit.
export function snapshotPipeline({steps,index,expanded}) {
  if (!steps.length) return null;
  const key = t=>t?t.layer+"."+t.name:null;
  return {index,expanded,steps:steps.map((s,i)=>{
    const step={customSql:s.custom?s.sql:null};
    if (i===0) return {...step,first:key(s.first),others:[...s.others].map(key),right:key(s.right),
      mode:s.mode,leftKey:s.leftKey,rightKey:s.rightKey};
    step.name=s.name;
    step.saved=key(s.saved);
    if (i===1) return {...step,columns:s.columns.map(({name,as,type,keep})=>({name,as,type,keep})),
      selected:s.selected,expanded:!!s.expanded,filtering:s.filtering,checking:s.checking,
      filter:{name:s.filter.name,op:s.filter.op,value:s.filter.value},
      dedup:{key:s.dedup.key??"",measure:s.dedup.measure??""}};
    return {...step,operation:s.operation,measure:s.measure,group:s.group,period:s.period,checked:s.checked};
  })};
}
