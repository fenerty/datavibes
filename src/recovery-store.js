import {maxProjectBytes, parseRecipe} from "./project.js";
import {projectName} from "./workspace.js";

// Discovery reads metadata only. Do not create a database merely by opening
// the app. Never store handles, raw input files or transient result objects.
const database = "datavibes-recovery";
const limit = 10;
const unavailable = "Browser recovery is unavailable here. Download a project to keep your work.";
const conflict = "This recovery copy changed or was deleted. Review the latest copies before saving again.";
const full = "There are already "+limit+" recovery copies. Delete one you no longer need and try again.";
const failed = "Could not save in this browser. Check the available space or download a project.";

async function open(create) {
  try {
    if (!indexedDB.databases) throw Error();
    if (!create && !(await indexedDB.databases()).some(db=>db.name===database)) return null;
    return await new Promise((resolve,reject)=>{
      const request = indexedDB.open(database,1);
      request.onupgradeneeded = () => {
        // Site data can be cleared between discovery and opening.
        if (!create) return request.transaction.abort();
        request.result.createObjectStore("copies",{keyPath:"id"});
        request.result.createObjectStore("projects");
      };
      request.onerror = request.onblocked = ()=>reject();
      request.onsuccess = ()=>resolve(request.result);
    });
  } catch {
    throw Error(unavailable);
  }
}

// Keep the revision check, capacity check and both records in one transaction.
// Resolve only after commit, including when a quota error follows a successful put.
async function transact({write=false,create=false,list=false},start) {
  const db = await open(create);
  if (!db) {
    if (list) return [];
    throw Error(conflict);
  }
  try {
    return await new Promise((resolve,reject)=>{
      const names = list ? ["copies"] : ["copies","projects"];
      const tx = db.transaction(names,write?"readwrite":"readonly",write?{durability:"strict"}:undefined);
      let result, reason;
      tx.oncomplete = ()=>resolve(result);
      tx.onabort = ()=>reject(reason);
      start(tx.objectStore("copies"),list?null:tx.objectStore("projects"),
        value=>{result=value;},message=>{reason=message;tx.abort();});
    });
  } catch (error) {
    throw Error(error===conflict || error===full ? error : write ? failed : unavailable);
  } finally {
    db.close();
  }
}

const validId = id=>typeof id==="string" && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
function metadata(row) {
  if (!validId(row?.id) || !Number.isSafeInteger(row.revision) || row.revision<1) return null;
  const {id,revision,savedAt} = row;
  try {
    if (!Number.isSafeInteger(savedAt) || savedAt<1 || savedAt>8640000000000000) throw Error();
    return {id,revision,savedAt,name:projectName(row.name)};
  } catch {
    // Keep a damaged entry removable when its identity is still intact.
    return {id,revision,savedAt:0,name:"Unreadable project"};
  }
}

export async function listCopies() {
  return transact({list:true},(copies,_,done)=>{
    const request = copies.getAll(undefined,limit);
    request.onsuccess = ()=>done(request.result.map(metadata).filter(Boolean)
      .sort((a,b)=>b.savedAt-a.savedAt));
  });
}

export async function readCopy(id) {
  if (!validId(id)) throw Error(conflict);
  const row = await transact({},(copies,projects,done,abort)=>{
    const entry = copies.get(id), body = projects.get(id);
    body.onsuccess = ()=>{
      const info = metadata(entry.result);
      if (!info) return abort(conflict);
      done({...info,json:body.result});
    };
  });
  if (typeof row.json!=="string" || new Blob([row.json]).size>maxProjectBytes)
    throw Error("This recovery copy is damaged. Choose another copy or a project file.");
  return row;
}

function update(previous,project) {
  const create = previous===null;
  if (create && typeof globalThis.crypto?.randomUUID!=="function") throw Error(unavailable);
  if (!create && !validId(previous?.id)) throw Error(conflict);
  const expected = previous?.revision;
  const id = create ? crypto.randomUUID() : previous.id;
  return transact({write:true,create},(copies,projects,done,abort)=>{
    const request = create ? copies.count() : copies.get(id);
    request.onsuccess = ()=>{
      const current = create ? null : metadata(request.result);
      if (create && request.result>=limit) return abort(full);
      if (!create && (!current || current.revision!==expected)) return abort(conflict);
      if (!project) {
        copies.delete(id);
        projects.delete(id);
        return;
      }
      const revision = create ? 1 : current.revision+1;
      if (!Number.isSafeInteger(revision)) return abort(conflict);
      const next = {id,revision,savedAt:Date.now(),name:project.name};
      if (create) copies.add(next);
      else copies.put(next);
      projects.put(project.json,id);
      done(next);
    };
  });
}

export async function writeCopy(previous,json) {
  let project;
  try {
    const spec = parseRecipe(json);
    if (!spec.workspace) throw Error();
    const body = JSON.stringify(spec);
    if (new Blob([body]).size>maxProjectBytes) throw Error();
    project = {name:spec.name,json:body};
  } catch {
    throw Error("Check workspace settings and the 2 MB project limit before trying recovery again.");
  }
  return update(previous,project);
}

export async function deleteCopy(previous) {
  if (!previous) throw Error(conflict);
  return update(previous,null);
}
