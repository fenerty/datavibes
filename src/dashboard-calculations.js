import {catalogKey} from "./dashboard-source.js";
import {validateValue} from "./parameters.js";
import {isRelationName} from "./schemas.js";
import {quote} from "./transforms.js";

export const maxCalculations=16;
export const calculatedMeasures=table=>table?.calculations?.filter(c=>c.kind==="measure") || [];

function exact(item,keys){
  return item && typeof item==="object" && !Array.isArray(item) &&
    Object.keys(item).length===keys.length && keys.every(key=>Object.hasOwn(item,key));
}

function identifier(name){
  if(typeof name!=="string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(name))
    throw Error("Use up to 63 lowercase letters, digits or underscores. Start with a letter or underscore.");
  return name;
}

function column(name){
  if(typeof name!=="string" || !name || name.length>16000 || name.includes("\0"))
    throw Error("Choose a numeric column for the calculation.");
  return name;
}

function operand(value){
  if(exact(value,["column"])) return {column:column(value.column)};
  if(exact(value,["measure"])) return {measure:identifier(value.measure)};
  throw Error("Choose a numeric column or a calculated measure.");
}

function label(value){
  if(typeof value!=="string" || !value.trim() || value.length>120 || /[\x00-\x1f\x7f]/.test(value))
    throw Error("Enter a category label of up to 120 characters.");
  return value.trim();
}

function definitions(list){
  if(!Array.isArray(list) || !list.length || list.length>maxCalculations)
    throw Error("Use 1 to 16 calculations per dashboard.");
  const seen=new Set();
  return Array.from(list,item=>{
    const {source,kind,name}=item || {};
    if(typeof source!=="string" || !isRelationName(catalogKey(source)))
      throw Error("Choose a data source for the calculation.");
    identifier(name);
    const key=source+"."+name;
    if(seen.has(key)) throw Error("Calculation “"+name+"” already exists on this source.");
    seen.add(key);
    if(kind==="dimension" && exact(item,["source","kind","name","column","threshold","below","otherwise"])){
      const {threshold}=item;
      if(typeof threshold!=="string" || threshold.length>40 || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(threshold))
        throw Error("Use a decimal threshold with up to 38 digits.");
      const below=label(item.below),otherwise=label(item.otherwise);
      if(below===otherwise) throw Error("Use two different category labels.");
      return {source,kind,name,column:column(item.column),threshold,below,otherwise};
    }
    if(kind==="measure" && exact(item,["source","kind","name","op","left","right"]) &&
        ["ratio","difference"].includes(item.op))
      return {source,kind,name,op:item.op,left:operand(item.left),right:operand(item.right)};
    throw Error("Choose a threshold dimension, a difference or a ratio.");
  });
}

// Resolve the graph before emitting SQL. Each node knows its distinct raw
// inputs, including any shared by both sides of a composed measure.
function dependencies(items){
  const names=new Map(items.map(item=>[item.name,item]));
  const inputs=new Map(), visiting=new Set();
  function visit(item){
    if(inputs.has(item.name)) return inputs.get(item.name);
    if(visiting.has(item.name)) throw Error("Circular reference in calculated measure “"+item.name+"”.");
    visiting.add(item.name);
    const fields=new Set();
    if(item.kind==="dimension") fields.add(item.column);
    else for(const part of [item.left,item.right]){
      if(part.column) fields.add(part.column);
      else {
        const other=names.get(part.measure);
        if(other?.kind!=="measure") throw Error("Choose an existing measure on this source for “"+item.name+"”.");
        for(const field of visit(other)) fields.add(field);
      }
    }
    visiting.delete(item.name);
    inputs.set(item.name,fields);
    return fields;
  }
  items.forEach(visit);
  return inputs;
}

export function calculationInputs(board,source,names){
  const inputs=dependencies((board.calculations || []).filter(c=>c.source===source));
  const fields=new Set();
  for(const name of names) if(name!=null)
    for(const field of inputs.get(name) || [name]) fields.add(field);
  return [...fields];
}

function bounded(sql){
  if(sql.length>16000) throw Error("Simplify the calculation to fit the 16,000 character SQL limit.");
  return sql;
}

const literal=value=>"'"+value.replaceAll("'","''")+"'";
const field=name=>"g."+quote(name);

function expressions(items,columns,numeric){
  const inputs=dependencies(items);
  const dimensions=new Map(),measures=new Map();
  const names=new Map(items.map(item=>[item.name,item]));
  const raw=columns && new Set([...columns.keys()].map(name=>name.toLowerCase()));
  for(const item of items){
    const {name}=item;
    if(raw?.has(name)) throw Error("Calculation “"+name+"” conflicts with a source column.");
    const fields=[...inputs.get(name)];
    if(columns) for(const input of fields) if(!numeric(columns.get(input)))
      throw Error("Calculation “"+name+"” needs numeric column “"+input+"”.");
    if(item.kind==="dimension"){
      const value=field(item.column),type=validateValue("number",item.threshold);
      const bound="CAST("+literal(item.threshold)+" AS "+type+")";
      // A BIGNUM cannot compare directly with a decimal. For an integer x,
      // x < threshold is equivalent to x < ceil(threshold), including negatives.
      const condition=/^(U?HUGEINT|BIGNUM)$/i.test(columns?.get(item.column))
        ? value+"::BIGNUM < CAST(ceil("+bound+") AS HUGEINT)" : value+" < "+bound;
      dimensions.set(name,bounded("(CASE WHEN "+value+" IS NULL THEN NULL WHEN "+condition+
        " THEN "+literal(item.below)+
        " ELSE "+literal(item.otherwise)+" END)"));
      continue;
    }
    // Use the same complete rows for every SUM in the outer measure. A
    // referenced measure can have a different mask when used by itself.
    const mask=bounded(fields.map(input=>field(input)+" IS NOT NULL").join(" AND "));
    const compiled=new Map();
    function term(part){
      if(part.column){
        // DuckDB sums UHUGEINT as DOUBLE, losing units above 2^53.
        const cast=/^UHUGEINT$/i.test(columns?.get(part.column))?"::BIGNUM":"";
        return bounded("sum("+field(part.column)+cast+") FILTER (WHERE "+mask+")");
      }
      if(!compiled.has(part.measure)){
        const {op,left,right}=names.get(part.measure);
        const a=term(left),b=term(right);
        compiled.set(part.measure,bounded(op==="ratio"?"("+a+" / NULLIF("+b+", 0))":"("+a+" - "+b+")"));
      }
      return compiled.get(part.measure);
    }
    measures.set(name,term({measure:name}));
  }
  return {dimensions,measures};
}

export function readCalculations(list){
  const items=definitions(list);
  // Validate unused calculations too, even before a catalog is available.
  for(const source of new Set(items.map(c=>c.source))) expressions(items.filter(c=>c.source===source));
  return items;
}

export function calculationSQL(table,columns,numeric){
  const items=definitions(table.calculations);
  if(items.some(c=>c.source!==table.layer+"."+table.name))
    throw Error("Choose calculations from the widget's data source.");
  return expressions(items,columns,numeric);
}
