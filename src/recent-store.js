import {maxProjectBytes,parseRecipe} from "./project.js";
import {projectName,equalName} from "./workspace.js";
import {sourceKey} from "./schemas.js";

const database="datavibes-recent";
const limit=10;
const unavailable="Remembered workspaces are unavailable in this browser. Open a project file instead.";
const conflict="This workspace changed in another tab or was forgotten. Check your recent workspaces.";
const duplicate="A remembered workspace already has this name. Choose another name.";
const full="This browser already remembers 10 workspaces. Forget one before adding another.";
const failed="Could not remember this workspace. Check browser storage or download the project.";
const damaged="This remembered workspace is unreadable. Open a project file instead.";

async function open(create) {
  try {
    if (!window.isSecureContext || !indexedDB.databases) throw Error();
    if (!create && !(await indexedDB.databases()).some(db=>db.name===database)) return null;
    return await new Promise((resolve,reject)=>{
      const request=indexedDB.open(database,1);
      request.onupgradeneeded=()=>{
        // Site data can disappear between discovery and opening.
        if (!create) return request.transaction.abort();
        request.result.createObjectStore("recent",{keyPath:"id"});
        request.result.createObjectStore("projects");
      };
      request.onblocked=request.onerror=()=>reject();
      request.onsuccess=()=>resolve(request.result);
    });
  } catch {
    throw Error(unavailable);
  }
}

function metadata(row) {
  const {id,revision,savedAt,startup}=row || {};
  if (typeof id!=="string" || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ||
      !Number.isSafeInteger(revision) || revision<1) return null;
  try {
    if (!Number.isSafeInteger(savedAt) || savedAt<=0 || savedAt>8640000000000000 ||
        typeof startup!=="boolean") throw Error();
    return {id,revision,savedAt,startup,name:projectName(row.name)};
  } catch {
    // Keep damaged entries removable. Never select them at startup.
    return {id,revision,savedAt:0,startup:false,name:"Unreadable workspace"};
  }
}

// Query only the small index at startup. Serialize the capacity check,
// revision check, default choice and both records in one read/write transaction.
async function transact(op,previous,project) {
  const list=op==="list", write=op==="save" || op==="forget";
  const create=op==="save" && previous===null;
  const expected=metadata(previous);
  if (!list && !create && !expected) throw Error(conflict);
  const db=await open(create);
  if (!db) {
    if (list) return [];
    throw Error(conflict);
  }
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(list?["recent"]:["recent","projects"],write?"readwrite":"readonly",
        write?{durability:"strict"}:undefined);
      let result,reason;
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(reason);
      const abort=message=>{reason=message;tx.abort();};
      const recent=tx.objectStore("recent");
      const request=recent.getAll(undefined,limit);
      request.onsuccess=()=>{
        try {
          const entries=request.result.map(metadata).filter(Boolean);
          if (list) {
            result=entries.sort((a,b)=>b.savedAt-a.savedAt);
            return;
          }
          const current=entries.find(m=>m.id===expected?.id);
          if (!create && (!current || current.revision!==expected.revision)) return abort(conflict);
          const bodies=tx.objectStore("projects");
          if (op==="load") {
            if (expected.startup!==current.startup) return abort(conflict);
            const read=bodies.get(current.id);
            read.onsuccess=()=>{result={meta:current,body:read.result};};
            return;
          }
          if (op==="forget") {
            recent.delete(current.id);
            bodies.delete(current.id);
            return;
          }
          if (create && request.result.length>=limit) return abort(full);
          if (entries.some(m=>m.id!==current?.id && equalName(m.name,project.name))) return abort(duplicate);
          const id=create?crypto.randomUUID():current.id;
          const revision=create?1:current.revision+1;
          if (!Number.isSafeInteger(revision)) return abort(conflict);
          // Changing the default does not invalidate another workspace's edits.
          // Unchanged startup flags from old tabs must not reclaim that default.
          const startup=project.startup===undefined || project.startup===expected?.startup?
            current?.startup??false:project.startup;
          if (startup) for (const m of entries) {
            if (m.id!==id && m.startup) recent.put({...m,startup:false});
          }
          result={id,revision,savedAt:Date.now(),name:project.name,startup};
          if (create) recent.add(result);
          else recent.put(result);
          bodies.put(project.body,id);
        } catch {
          abort(failed);
        }
      };
    });
  } catch (error) {
    throw Error(error===full || error===duplicate || error===conflict?error:write?failed:unavailable);
  } finally {
    db.close();
  }
}

// The native getter checks the actual handle, including for objects that
// merely inherit a handle prototype. IndexedDB also accepts File and Blob.
function kind(handle) {
  return Object.getOwnPropertyDescriptor(FileSystemHandle.prototype,"kind").get.call(handle);
}

// Rebuild the connection list without spreading caller-supplied fields.
function connections(value,spec) {
  if (value==null) return null;
  const {folder,files,fingerprint}=value;
  const standalone=new Set(spec.inputs.filter(input=>!input.pattern && !input.fileCount).map(sourceKey));
  if (spec.sample || !Array.isArray(files) || files.length>standalone.size) throw Error();
  if (folder!==null && (kind(folder)!=="directory" || !spec.inputs.some(input=>input.pattern))) throw Error();
  const result={folder,files:[]};
  for (const {layer,name,handle,size,lastModified} of files) {
    // A pre-schema grant only binds bronze.name. Never infer a schema
    // from a matching short name, even if there is just one input.
    if (typeof name!=="string" || (layer!==undefined && typeof layer!=="string") ||
        !standalone.delete(sourceKey({layer,name})) || kind(handle)!=="file") throw Error();
    const file={name,handle};
    if (layer!==undefined) file.layer=layer;
    for (const [key,number] of Object.entries({size,lastModified})) {
      if (number===undefined) continue;
      if (!Number.isSafeInteger(number) || number<0) throw Error();
      file[key]=number;
    }
    result.files.push(file);
  }
  if (fingerprint!==undefined) {
    if (!folder || typeof fingerprint!=="string" || !/^[a-f0-9]{64}$/.test(fingerprint)) throw Error();
    result.fingerprint=fingerprint;
  }
  return result;
}

function contents({json,session,connections:handles}) {
  if (typeof json!=="string" || typeof session!=="string" || new Blob([session]).size>160*1024) throw Error();
  const layout=JSON.parse(session);
  if (!layout || typeof layout!=="object" || Array.isArray(layout)) throw Error();
  const spec=parseRecipe(json);
  if (!spec.workspace) throw Error();
  const text=JSON.stringify(spec);
  if (new Blob([text]).size>maxProjectBytes) throw Error();
  return {name:spec.name,body:{json:text,session,connections:connections(handles,spec)}};
}

export function listRecent() {
  return transact("list");
}

export async function loadRecent(previous) {
  const {meta,body}=await transact("load",previous);
  try {
    const checked=contents(body);
    if (checked.name!==meta.name || !meta.savedAt) throw Error();
    return {...checked.body,meta};
  } catch {
    throw Error(damaged);
  }
}

export async function saveRecent(previous,record) {
  let project;
  try {
    project=contents(record);
    project.startup=record.startup;
    if (project.startup!==undefined && typeof project.startup!=="boolean") throw Error();
  } catch {
    throw Error("Check workspace settings, connections and the 2 MB project limit before trying again.");
  }
  return transact("save",previous,project);
}

export function forgetRecent(previous) {
  return transact("forget",previous);
}
