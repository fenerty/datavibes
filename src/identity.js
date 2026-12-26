import {versionedObjects} from "./workspace.js";

// Object references survive moves and tab switches. The flat index only
// describes the objects in this specific, already validated snapshot.
export function objectIdentity(){
  let key,ids=new WeakMap();
  function id(item) {
    if(!ids.has(item)) ids.set(item,crypto.randomUUID());
    return ids.get(item);
  }
  function reset(workspace) {
    ids=new WeakMap();
    key=workspace?.identity?.[0];
    if(key) versionedObjects(workspace).forEach((item,i)=>ids.set(item,workspace.identity[i+1]));
  }
  function stamp(workspace) {
    if(key) workspace.identity=[key,...versionedObjects(workspace).map(id)];
    return workspace;
  }
  return {id,reset,stamp,get key(){return key;},enable(){return key??=crypto.randomUUID();}};
}
