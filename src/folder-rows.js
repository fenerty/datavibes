import {field,node,select} from "./dom.js";

const modes=[
  ["snapshot","Overlapping snapshots"],
  ["append","Append events"],
  ["key","Match by ID"]
];
const modeFor=source=>source.recordKey?"key":source.rowMode??"snapshot";

export function rowLabel(source) {
  return source.recordKey?"Match by ID · "+source.recordKey:
    modes.find(([value])=>value===modeFor(source))[1];
}

// Keep mode values separate from user column names, including "append".
export function rowRule(source,onChange) {
  const box=node("div",null,"rowRule");
  const mode=select(modes,modeFor(source));
  const key=select([["","Choose a column"],...source.columns.map(([name])=>[name,name])],source.recordKey??"");
  const column=field("Match records by",key);
  const hint=node("small");
  const valid=()=>mode.value!=="key" || !!key.value;
  const changed=()=>mode.value!==modeFor(source) || (mode.value==="key" && key.value!==source.recordKey);
  function show() {
    column.hidden=mode.value!=="key";
    key.required=!column.hidden;
    hint.textContent={
      snapshot:"Keep the most copies of each row found in one file. Two in January and three in February count as three.",
      append:"Keep every row from each distinct file. Two equal events in January and three in February count as five.",
      key:"Keep one row per exact ID, including spaces. Blank IDs or conflicting rows block refresh."
    }[mode.value];
  }
  box.append(field("Combine rows",mode),column,hint);
  mode.onchange=()=>{ show(); onChange(); };
  key.onchange=onChange;
  show();
  return {box,changed,valid,read(){
    if (!valid()) throw Error("Choose an ID column for "+source.name+".");
    return {recordKey:mode.value==="key"?key.value:null,...(mode.value==="append"?{rowMode:"append"}:{})};
  }};
}
