import {isRelationName} from "./schemas.js";

export const isGoldView=t=>t?.layer==="gold" && t.kind!=="table";

// Only the original catalog snapshots could omit kind. Session and Python
// namespaces cannot supply durable dashboard definitions.
export const isCatalogSource=t=>typeof t?.name==="string" && typeof t.layer==="string" &&
  (t.kind==="table" || t.kind==="view" || t.kind===undefined && ["bronze","silver","gold"].includes(t.layer)) &&
  isRelationName(t.layer+"."+t.name);

// The older dataset.name namespace belongs to this dashboard's private SQL.
// Escape only a real schema named dataset, and only inside dashboard bindings.
export const dashboardKey=t=>(t.layer==="dataset"?"catalog:":"")+t.layer+"."+t.name;
export const catalogKey=key=>key.startsWith("catalog:dataset.")?key.slice(8):key;
export const dashboardLabel=key=>key.startsWith("dataset.")?key.slice(8)+" (dashboard)":catalogKey(key);
