// Versions 1–22 imply these namespaces. Project versions 23–26 and
// version 1 CLI manifests can extend them. New projects can start with one.
const original=Object.freeze(["bronze","silver","gold"]);
export const hasLegacySchemas=names=>original.every(name=>names.includes(name));
const reserved=new Set(["main","memory","temp","system","information_schema","pg_catalog","session","python"]);
const identifier=/^[a-z_][a-z0-9_]{0,62}$/;

export const isSchemaName=name=>typeof name==="string" && identifier.test(name) && !reserved.has(name);
export function isRelationName(value) {
  if (typeof value!=="string") return false;
  const parts=value.split(".");
  return parts.length===2 && isSchemaName(parts[0]) && identifier.test(parts[1]);
}

export function schemaNames(project) {
  const names=project.schemas;
  if (names===undefined) return original;
  if (!Array.isArray(names) || !names.length || names.length>64) throw Error("Use 1 to 64 schemas in this project.");
  const seen=new Set();
  for (const name of names) {
    if (!isSchemaName(name)) {
      if (reserved.has(name)) throw Error("This schema name is reserved. Choose another name.");
      throw Error("Use up to 63 lowercase letters, numbers and underscores for the schema. Start with a letter or underscore.");
    }
    if (seen.has(name)) throw Error("Schema "+name+" already exists.");
    seen.add(name);
  }
  if (project.version!==undefined && project.version<27 && !hasLegacySchemas(names))
    throw Error("The project is missing a required schema.");
  return names;
}

export function addSchema(project,name) {
  const next={...project,schemas:[...schemaNames(project),name]};
  schemaNames(next);
  return next;
}

// File inputs can omit bronze for compatibility. Catalog entries always have a layer.
export const sourceLayer=source=>source.layer===undefined ? "bronze" : source.layer;
export const sourceKey=source=>sourceLayer(source)+"."+source.name;

// Legacy catalog snapshots omit kind. New entries carry it explicitly.
export const relationKind=t=>t.kind ?? (t.layer==="bronze" ? "table" : "view");
export const schemaSQL=name=>original.includes(name) ? name : '"'+name.replaceAll('"','""')+'"';
