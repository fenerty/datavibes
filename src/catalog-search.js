import {keyOf} from "./project.js";

// Tag and text are independent constraints on a relation. For example,
// searching for a measure can find its table via a tag on the key column.
export function catalogMatches({project,catalog},text="",{tag="",schema=""}={}) {
  const term=text.trim().toLowerCase(), label=tag.trim().toLowerCase();
  const scope=schema?catalog.filter(t=>t.layer===schema):catalog;
  if (!term && !label) return scope.map(t=>({t}));
  const includes=value=>value?.toLowerCase().includes(term);
  const notes=new Map();
  for (const entry of project.annotations || []) {
    if (!notes.has(entry.table)) notes.set(entry.table,[]);
    notes.get(entry.table).push(entry);
  }

  const matches=[];
  for (const t of scope) {
    const table=keyOf(t), tagMatches=[];
    let note,columns;
    for (const {column,tags=[],description} of notes.get(table) || []) {
      // CLI inspection allows stale notes so an agent can repair them.
      // Never report a removed column as a search hit.
      if (column!==undefined) {
        columns??=new Set(t.columns.map(([name])=>name));
        if (!columns.has(column)) continue;
      }
      const exact=label && tags.find(value=>value.trim().toLowerCase()===label);
      if (exact) {
        if (column===undefined) tagMatches.unshift({table,tag:exact});
        else tagMatches.push({table,column,tag:exact});
      }
      if (term && (!note || column===undefined)) {
        const partial=tags.find(includes);
        if (partial || includes(description))
          note={column,reason:partial?"Tag · "+partial:"Description"};
      }
    }
    if (label && !tagMatches.length) continue;
    const fields=term?t.columns.filter(([name])=>includes(name) || (term.includes(".") && includes(table+"."+name))):[];
    if (term && !table.includes(term) && !fields.length && !note) continue;
    const named=column=>column!==undefined &&
      (column.toLowerCase()===term || (table+"."+column).toLowerCase()===term);
    const exact=fields.find(([name])=>named(name));
    if (label) {
      // Honor an explicit destination while keeping the tag's owner clear.
      const hit=tagMatches.find(target=>named(target.column)) || tagMatches[0];
      const column=exact?.[0] ?? hit.column;
      const source=column===hit.column?"Tag":hit.column===undefined?"Object tag":"Tag on "+hit.column;
      const more=tagMatches.length>1?" +"+(tagMatches.length-1):"";
      const hint=(column===undefined?"":column+" · ")+source+" · "+hit.tag+more;
      matches.push({t,column,hint,tagMatches});
      continue;
    }
    if (!exact && table.includes(term)) matches.push({t});
    else if (fields.length) {
      const [column,type]=exact || fields[0];
      matches.push({t,column,hint:column+" · "+type+(fields.length>1 && !exact?" +"+(fields.length-1):"")});
    } else {
      const {column,reason}=note;
      matches.push({t,column,hint:column===undefined?reason:column+" · "+reason});
    }
  }
  return matches;
}
