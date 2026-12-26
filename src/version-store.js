import {projectName} from "./workspace.js";

// No startup discovery or automatic attachment. A project ID cannot name,
// authorize or resurrect a history in this separate browser-local store.
const database="datavibes-versions";
export const maxVersions=25;
export const maxHistoryBytes=10*1024*1024;
const conflict="Version history changed in another tab or was deleted. Reopen history before saving.";
const unavailable="Version history is unavailable here. Check browser storage or download a project.";
const damaged="This version history is unreadable. Open another copy or delete this history.";
const full="History is full. Remove a pinned version or reduce the size of the checkpoint.";
const uuid=value=>typeof value==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const timestamp=value=>Number.isSafeInteger(value) && value>0 && value<=8640000000000000;
const validRevision=value=>Number.isSafeInteger(value) && value>0;
const size=text=>new Blob([text]).size;

async function open(create) {
  try {
    if (!window.isSecureContext || !indexedDB.databases) throw Error();
    if (!create && !(await indexedDB.databases()).some(db=>db.name===database)) return null;
    return await new Promise((resolve,reject)=>{
      const request=indexedDB.open(database,1);
      request.onupgradeneeded=()=>{
        if (!create) return request.transaction.abort();
        request.result.createObjectStore("histories",{keyPath:"key"});
        request.result.createObjectStore("contents");
      };
      request.onerror=request.onblocked=()=>reject();
      request.onsuccess=()=>resolve(request.result);
    });
  } catch { throw Error(unavailable); }
}

function metadata(row) {
  if (!uuid(row?.key) || !validRevision(row.revision)) return null;
  const {key,revision,updated,bytes,count}=row;
  try {
    if (!timestamp(updated) || !Number.isInteger(bytes) || bytes<1 || bytes>maxHistoryBytes ||
        !Number.isInteger(count) || count<0 || count>maxVersions) throw Error();
    return {key,revision,name:projectName(row.name),updated,bytes,count};
  } catch {
    // Keep damaged entries removable without opening their contents.
    return {key,revision,name:"Unreadable history",updated:0,bytes:0,count:0};
  }
}

// The workspace supplies the reviewed, source-only projection. Persist only
// approved fields as JSON, never structured-clone a file, handle or draft.
function item({id,type,name,folder,source,cellIds}) {
  if (!uuid(id) || !["Query","Notebook","Dashboard"].includes(type) ||
      typeof name!=="string" || !name.trim() || name.length>80 || typeof folder!=="string" || folder.length>8400 ||
      !source || Object.getPrototypeOf(source)!==Object.prototype) throw Error();
  if(cellIds!==undefined && (type!=="Notebook" || !Array.isArray(cellIds) || cellIds.length!==source.cells?.length ||
    !cellIds.every(uuid) || new Set(cellIds).size!==cellIds.length)) throw Error();
  return {id,type,name,folder,source,...(cellIds?{cellIds}:{})};
}

function manifest({at,label,pinned,items},resolve) {
  if (!timestamp(at) || typeof label!=="string" || label.length>256 || typeof pinned!=="boolean" ||
      !Array.isArray(items) || items.length>3000) throw Error();
  const values=items.map(resolve);
  if (new Set(values.map(i=>i.id)).size!==values.length) throw Error();
  return {at,label,pinned,items:values};
}

// An immutable object appears once in the pool. A version stores its list
// of indices. Repacking also discards objects no longer in any checkpoint.
function pack(workspaceId,versions) {
  const seen=new Map(),indices=new Map(),objects=[];
  const index=value=>{
    if (indices.has(value)) return indices.get(value);
    const text=JSON.stringify(value);
    if (!seen.has(text)) {
      seen.set(text,objects.length);
      objects.push(value);
    }
    indices.set(value,seen.get(text));
    return indices.get(value);
  };
  const snapshots=versions.map(v=>({...v,items:v.items.map(index)}));
  return JSON.stringify({format:1,workspaceId,objects,versions:snapshots});
}

function unpack(text,meta) {
  if (typeof text!=="string" || text.length>maxHistoryBytes || size(text)!==meta.bytes) throw Error();
  const {format,workspaceId,objects,versions}=JSON.parse(text);
  if (format!==1 || (workspaceId!==undefined && !uuid(workspaceId)) ||
      !Array.isArray(objects) || !Array.isArray(versions) || versions.length!==meta.count) throw Error();
  const pool=objects.map(item);
  const resolve=i=>{
    if (!Number.isInteger(i) || !pool[i]) throw Error();
    return pool[i];
  };
  const {key,name,revision,updated,bytes}=meta;
  return {key,name,revision,updated,bytes,...(workspaceId?{workspaceId}:{}),
    versions:versions.map(v=>manifest(v,resolve))};
}

function write(history,entry,index) {
  const {key,name,workspaceId,versions}=history;
  if (entry) {
    if (!entry.pinned && versions.length && JSON.stringify(versions[0].items)===JSON.stringify(entry.items))
      return {result:history};
    versions.unshift(entry);
  } else {
    if (!Number.isInteger(index) || index<0 || index>=versions.length) throw Error(conflict);
    versions.splice(index,1);
  }
  let text=pack(workspaceId,versions), bytes=size(text);
  while (versions.length>maxVersions || bytes>maxHistoryBytes) {
    const oldest=versions.findLastIndex(v=>!v.pinned);
    if (oldest<=0) throw Error(full);
    versions.splice(oldest,1);
    text=pack(workspaceId,versions);
    bytes=size(text);
  }
  const revision=history.revision+1;
  if (!validRevision(revision)) throw Error(conflict);
  const meta={key,name,updated:Date.now(),revision,bytes,count:versions.length};
  return {meta,text,result:{...history,updated:meta.updated,revision,bytes}};
}

// Verify the revision and commit both stores in one transaction. A quota
// failure aborts the entire edit, including any proposed evictions.
async function transact(op,{key,revision,name,workspaceId}={},entry,index) {
  const list=op==="list", create=op==="save" && key===null;
  const edit=!list && op!=="read";
  if (!create && !list && (!uuid(key) || (edit && !validRevision(revision)))) throw Error(conflict);
  const db=await open(create);
  if (!db) {
    if (list) return [];
    throw Error(conflict);
  }
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(list?["histories"]:["histories","contents"],
        edit?"readwrite":"readonly",edit?{durability:"strict"}:undefined);
      let result,reason;
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(reason);
      const abort=message=>{reason=message;tx.abort();};
      const histories=tx.objectStore("histories");
      if (list) {
        const rows=histories.getAll();
        rows.onsuccess=()=>{result=rows.result.map(metadata).filter(Boolean).sort((a,b)=>b.updated-a.updated);};
        return;
      }
      const contents=tx.objectStore("contents");
      function commit(history) {
        try {
          const change=write(history,entry,index);
          result=change.result;
          if (!change.meta) return;
          if (create) histories.add(change.meta);
          else histories.put(change.meta);
          contents.put(change.text,history.key);
        } catch (error) {
          abort([full,conflict].includes(error.message)?error.message:unavailable);
        }
      }
      if (create) return commit({key:crypto.randomUUID(),name,revision:0,versions:[],
        ...(workspaceId?{workspaceId}:{})});
      const previous=histories.get(key);
      previous.onsuccess=()=>{
        const meta=metadata(previous.result);
        if (!meta || (edit && meta.revision!==revision)) return abort(conflict);
        if (op==="delete") {
          histories.delete(key);
          contents.delete(key);
          return;
        }
        const body=contents.get(key);
        body.onsuccess=()=>{
          let history;
          try { history=unpack(body.result,meta); } catch { return abort(damaged); }
          if (workspaceId!==undefined && workspaceId!==history.workspaceId) return abort(conflict);
          if (edit) commit(history);
          else result=history;
        };
      };
    });
  } catch (reason) {
    throw Error([conflict,damaged,full].includes(reason)?reason:unavailable);
  } finally { db.close(); }
}

export const listHistories=()=>transact("list");
export const getHistory=key=>transact("read",{key});
export const deleteHistory=(key,revision)=>transact("delete",{key,revision});
export const removeVersion=(key,revision,index)=>transact("remove",{key,revision},null,index);

export async function saveVersion({key,name,revision,workspaceId},{label="",pinned=false,items}) {
  if (workspaceId!==undefined && !uuid(workspaceId)) throw Error(conflict);
  let entry;
  try {
    const version=manifest({at:Date.now(),label,pinned,items},item);
    const text=JSON.stringify(version);
    if (size(text)>maxHistoryBytes) throw Error();
    entry=JSON.parse(text);
  } catch { throw Error("Check the version contents and the 10 MiB history limit."); }
  return transact("save",{key,name:projectName(name),revision,workspaceId},entry);
}
