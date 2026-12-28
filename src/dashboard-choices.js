// Exact string labels and SQL NULL remain distinct, including in a list.
// A range holds local calendar dates. No browser timezone conversion.
export const dateField=type=>/^(DATE|TIMESTAMP(_MS|_NS|_S)?)$/i.test(type);
function validDay(s){
  if(typeof s!=="string" || !/^\d{4}-\d\d-\d\d$/.test(s) || s.startsWith("0000")) return false;
  const d=new Date(s+"T00:00:00Z");
  return Number.isFinite(+d) && d.toISOString().slice(0,10)===s;
}
const exact=v=>v===null || typeof v==="string" && !v.includes("\0") && v.length<=4096;
export const valueMode=value=>Array.isArray(value)?"multi":value!==null && typeof value==="object"?"range":"single";
export function readChoice(value,mode=valueMode(value)){
  if(mode==="multi"){
    if(!Array.isArray(value) || !value.length || value.length>32 || new Set(value).size!==value.length ||
        !Array.from(value).every(exact)) throw Error("Choose between 1 and 32 different values.");
    return [...value];
  }
  if(mode==="range"){
    const {from,to}=value || {};
    if(Array.isArray(value) || !validDay(from) || !validDay(to) || from>to)
      throw Error("Choose both dates. The end date must be on or after the start date.");
    return {from,to};
  }
  if(typeof value==="string" && value.length>4096) throw Error("Choose a filter value of 4,096 characters or fewer.");
  if(mode!=="single" || !exact(value)) throw Error("Choose a valid filter value.");
  return value;
}

export function choiceLabel(v,format){
  if(Array.isArray(v)) return v.map(format).join(", ");
  if(valueMode(v)==="range") return v.from+" – "+v.to;
  return format(v);
}
export const contains=(v,label)=>Array.isArray(v)?v.includes(label):valueMode(v)==="range"?
  typeof label==="string" && label.slice(0,10)>=v.from && label.slice(0,10)<=v.to:v===label;

// Compare by source and column. Reordering a multi-selection changes no rows.
export function filterChanges(applied,next){
  function same(a,b){
    return Array.isArray(a)?Array.isArray(b) && a.length===b.length && a.every(v=>b.includes(v)):
      a!==null && typeof a==="object"?a.from===b?.from && a.to===b?.to:a===b;
  }
  const changes=[];
  for(const before of applied){
    const after=next.find(v=>v.source===before.source && v.column===before.column);
    if(!after || !same(before.value,after.value)) changes.push({before,after});
  }
  for(const after of next)
    if(!applied.some(v=>v.source===after.source && v.column===after.column)) changes.push({after});
  return changes;
}
