// The picker, folder rules and CLI share one extension allowlist. Save only
// the canonical format so equivalent extensions can reconnect a table.
const formats=new Map([
  ["csv",{label:"CSV",extensions:[".csv"]}],
  ["tsv",{label:"TSV",extensions:[".tsv",".tab"]}],
  ["parquet",{label:"Parquet",extensions:[".parquet"]}],
  ["jsonl",{label:"JSON Lines",extensions:[".jsonl",".ndjson"]}]
]);
export const inputAccept=[...formats.values()].flatMap(item=>item.extensions).join(",");
export const formatLabel=format=>formats.get(format)?.label;
export const delimitedInput=format=>format==="csv" || format==="tsv";
export const defaultSeparator=(format,folder=false)=>format==="tsv"?"\t":folder?",":"";
export const inputExtensions=format=>formats.get(format)?.extensions.join(",");
export function checkFileCount(count){
  if(!Number.isInteger(count) || count<2 || count>10)
    throw Error("Choose 2 to 10 files to combine into one table.");
  return count;
}

export function combinedFiles(selection,format,expectedCount){
  const files=Array.from(selection);
  if(expectedCount!==undefined && files.length!==checkFileCount(expectedCount))
    throw Error("Choose all "+expectedCount+" files for this combined table.");
  checkFileCount(files.length);
  let bytes=0;
  for(const file of files){
    if(!formatLabel(format) || inputFormat(file.name)!==format)
      throw Error(file.name+" has a different format. Choose files of one format or import separate tables.");
    if(!file.size) throw Error(file.name+" is empty. Choose a nonempty file.");
    bytes+=file.size;
  }
  if(bytes>256*1024*1024) throw Error("Choose up to 256 MiB in total for a combined table.");
  return files;
}
export function inputFormat(filename){
  if(typeof filename!=="string") return;
  const extension=filename.slice(filename.lastIndexOf(".")).toLowerCase();
  for(const [format,item] of formats) if(item.extensions.includes(extension)) return format;
}

export const validJSONField=name=>typeof name==="string" && name.length<=256 && !!name.trim() &&
  !/[\x00-\x1f\x7f\ud800-\udfff]/u.test(name);

// The reader admits a small fixed vocabulary. Project files cannot supply
// DuckDB expressions, arbitrary type names or date format strings.
const csvTypes=new Map([
  ["integer","BIGINT"],["decimal","DECIMAL(24,6)"],
  ["ymd","DATE"],["mdy","DATE"],["dmy","DATE"]
]);
const valid=s=>typeof s==="string" && s.length>0 && !s.includes("\0");

function fields(pairs,validate,label){
  if(!Array.isArray(pairs) || !pairs.length || pairs.length>64)
    throw Error("Choose 1 to 64 "+label+".");
  const seen=new Set();
  return pairs.map(pair=>{
    if(!Array.isArray(pair) || pair.length!==2 || !pair.every(valid) ||
       seen.has(pair[0].toLowerCase()) || !validate(...pair)) throw Error("Check the "+label+".");
    seen.add(pair[0].toLowerCase());
    return [...pair];
  });
}

// A new import does not have a bound schema yet. Recheck every selected
// field in the worker before projection and against the project on save.
export function inputOptions({csv,ignoredColumns,columns,format,pattern}){
  const options={};
  if(format==="jsonl" && columns){
    const names=new Set();
    for(const [name,type] of columns){
      if(!validJSONField(name) || type!=="VARCHAR" || names.has(name.toLowerCase()))
        throw Error("JSON Lines requires distinct field names and text columns.");
      names.add(name.toLowerCase());
    }
  }
  if(csv!==undefined){
    if(!delimitedInput(format) || !csv || typeof csv!=="object" || Array.isArray(csv) ||
       !Object.keys(csv).length || Object.keys(csv).some(k=>k!=="delimiter" && k!=="types"))
      throw Error("Choose valid CSV settings.");
    const out={};
    if("delimiter" in csv){
      if(![",",";","\t","|"].includes(csv.delimiter)) throw Error("Choose a supported CSV separator.");
      out.delimiter=csv.delimiter;
    }
    if("types" in csv){
      const schema=columns && new Map(columns);
      out.types=fields(csv.types,(name,kind)=>csvTypes.has(kind) &&
        (!schema || schema.get(name)===csvTypes.get(kind)),"CSV column types");
      if(columns && columns.filter(([,type])=>type!=="VARCHAR").length!==out.types.length)
        throw Error("Check the CSV column types.");
    }
    options.csv=out;
  }
  if(ignoredColumns!==undefined){
    if(!pattern || !columns) throw Error("Extra fields can be excluded only on a saved folder table.");
    const names=new Set(columns.map(([name])=>name.toLowerCase()));
    options.ignoredColumns=fields(ignoredColumns,(key,type)=>!names.has(key.toLowerCase()) &&
      (format!=="jsonl" || validJSONField(key)) &&
      (format==="parquet" || type==="VARCHAR"),"excluded folder fields");
  }
  return options;
}
