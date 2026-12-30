import {catalogKey,isCatalogSource} from "./dashboard-source.js";
import {parameterKinds,validName,validateValue} from "./parameters.js";
import {isRelationName} from "./schemas.js";
import {columnMap} from "./transforms.js";

export const datasetKey=d=>"dataset."+d.name;
export const bindings=filter=>[filter,...(filter.mappings || [])];
export const datasetTables=board=>(board?.datasets || []).map(d=>({...d,layer:"dataset"}));
// A project schema named "dataset" must not shadow private dashboard SQL.
export function dashboardTables(catalog,board){
  const tables=catalog.filter(isCatalogSource)
    .map(t=>t.layer==="dataset"?{...t,layer:"catalog:dataset"}:t).concat(datasetTables(board));
  if(!board?.calculations?.length) return tables;
  return tables.map(t=>{
    const calculations=board.calculations.filter(c=>c.source===t.layer+"."+t.name);
    if(!calculations.length) return t;
    const dimensions=calculations.filter(c=>c.kind==="dimension").map(c=>[c.name,"VARCHAR"]);
    const columns=[...t.columns];
    // Keep dimensions visible even when the widget caps its projection.
    columns.splice(150-dimensions.length,0,...dimensions);
    return {...t,baseColumns:t.columns,columns,calculations};
  });
}
export const datasetFor=(board,key)=>board.datasets?.find(d=>datasetKey(d)===key);
export const inputsOf=(board,key)=>datasetFor(board,key)?.depends || [catalogKey(key)];
export const dashboardInputs=board=>[...new Set([catalogKey(board.source),
  ...(board.datasets || []).flatMap(d=>d.depends),
  ...(board.calculations || []).flatMap(c=>inputsOf(board,c.source)),
  ...board.widgets.filter(w=>w.kind!=="text").flatMap(w=>inputsOf(board,w.source)),
  ...board.filters.flatMap(f=>bindings(f).flatMap(b=>inputsOf(board,b.source)))])];

export function checkDatasetName(name,ids){
  if(typeof name!=="string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(name) || ids.has(name))
    throw Error("Use a unique dataset name of up to 63 lowercase letters, digits or underscores. Start with a letter or underscore.");
}

// Bind once per name in SQL order. Only reviewed defaults (or an explicit
// session copy of them) supply values. Never read a stray runtime .value.
export function datasetBindings({sql,parameters}){
  // Legacy SQL can use a colon in a struct or list slice. Without declared
  // inputs, leave it to the worker parser to reject unbound markers.
  if(parameters===undefined) return;
  const expected=parameterKinds(sql);
  if(expected.length>32 || !expected.every(p=>validName(p.name)))
    throw Error("Use up to 32 dataset parameters with names of up to 63 characters.");
  if(!expected.length || !Array.isArray(parameters) || parameters.length!==expected.length)
    throw Error("Supply one default for each named dataset parameter.");
  return expected.map(({name,type:kind})=>{
    const item=parameters.find(p=>p?.name===name);
    if(!item) throw Error("Supply a default for :"+name+".");
    const {type,initial}=item;
    if((type==="dateRange")!==(kind==="dateRange"))
      throw Error("Use :"+name+".min or :"+name+".max for a Date range, or :"+name+" for a single value.");
    // The browser's single-line controls strip line breaks on assignment.
    if(typeof initial==="string" && /[\r\n]/.test(initial))
      throw Error("Use a single line for the default of :"+name+".");
    try {validateValue(type,initial);}
    catch(error){throw Error(":"+name+" · "+error.message);}
    return {name,type,value:type==="dateRange"?{min:initial.min,max:initial.max}:initial};
  });
}

export function dashboardRead(table,sql){
  if(table?.layer==="dataset" && table.kind===undefined && table.parameters!==undefined)
    return {sql,parameters:datasetBindings(table)};
  return sql;
}

// A CLI author supplies SQL and defaults. Only a worker binding can supply
// the columns and dependencies required in a saved workspace.
export const readDatasetDeclarations=list=>readDatasetList(list,false);
export const readDatasets=list=>readDatasetList(list,true);

function readDatasetList(list,bound){
  if(!Array.isArray(list) || list.length>8) throw Error("Use up to eight datasets per dashboard.");
  const ids=new Set();
  return Array.from(list,d=>{
    const {name,sql,columns,depends}=d || {};
    checkDatasetName(name,ids);
    ids.add(name);
    if(typeof sql!=="string" || !sql.trim() || sql.length>12000 || sql.includes("\0"))
      throw Error("Use one read-only query of up to 12,000 characters.");
    const item={name,sql};
    if(bound){
      if(!Array.isArray(depends) || !depends.length || depends.length>64 || new Set(depends).size!==depends.length ||
          depends.some(s=>!isRelationName(s)))
        throw Error("Datasets must read project tables or saved views.");
      if(columnMap(columns).size>150) throw Error("Choose up to 150 dataset columns.");
      item.columns=columns.map(pair=>[...pair]);
      item.depends=[...depends];
    }
    const parameters=datasetBindings(d);
    if(parameters) item.parameters=parameters.map(({name,type,value:initial})=>({name,type,initial}));
    return item;
  });
}

// Metadata in an imported project cannot establish the source of the SQL.
// Rebind before installing a project, drawing a restored copy or running a job.
export async function bindDatasets(boards,request){
  for(const board of boards?.items || []) for(const d of board.datasets || []){
    try{
      const parameters=datasetBindings(d);
      const meta=await request({op:"dashboardDataset",sql:d.sql,...(parameters?{parameters}:{})});
      if(meta.sql!==d.sql || JSON.stringify(meta.columns)!==JSON.stringify(d.columns) ||
          JSON.stringify(meta.depends)!==JSON.stringify(d.depends))
        throw Error("Its columns or sources changed.");
    }catch(error){
      throw Error("Review dataset “"+d.name+"” in "+board.name+". "+error.message);
    }
  }
}

export function advancedBoard(board){
  return !!board.datasets?.length || board.widgets.some(w=>w.secondMeasure || w.format || ["text","pivot","scatter"].includes(w.kind)) ||
    board.filters.some(f=>f.mode || f.mappings || f.initial!==undefined) ||
    board.exportSettings?.filters.some(f=>typeof f.value==="object" && f.value!==null);
}
