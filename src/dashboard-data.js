import {catalogKey,isCatalogSource} from "./dashboard-source.js";
import {isRelationName} from "./schemas.js";
import {columnMap} from "./transforms.js";

export const datasetKey=d=>"dataset."+d.name;
export const bindings=filter=>[filter,...(filter.mappings || [])];
export const datasetTables=board=>(board?.datasets || []).map(d=>({...d,layer:"dataset"}));
// A project schema named "dataset" must not shadow private dashboard SQL.
export const dashboardTables=(catalog,board)=>catalog.filter(isCatalogSource)
  .map(t=>t.layer==="dataset"?{...t,layer:"catalog:dataset"}:t).concat(datasetTables(board));
export const datasetFor=(board,key)=>board.datasets?.find(d=>datasetKey(d)===key);
export const inputsOf=(board,key)=>datasetFor(board,key)?.depends || [catalogKey(key)];
export const dashboardInputs=board=>[...new Set([catalogKey(board.source),
  ...(board.datasets || []).flatMap(d=>d.depends),
  ...board.widgets.filter(w=>w.kind!=="text").flatMap(w=>inputsOf(board,w.source)),
  ...board.filters.flatMap(f=>bindings(f).flatMap(b=>inputsOf(board,b.source)))])];

export function checkDatasetName(name,ids){
  if(typeof name!=="string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(name) || ids.has(name))
    throw Error("Use a unique dataset name of up to 63 lowercase letters, digits or underscores. Start with a letter or underscore.");
}

export function readDatasets(list){
  if(!Array.isArray(list) || list.length>8) throw Error("Use up to eight datasets per dashboard.");
  const ids=new Set();
  return Array.from(list,d=>{
    const {name,sql,columns,depends}=d || {};
    checkDatasetName(name,ids);
    ids.add(name);
    if(typeof sql!=="string" || !sql.trim() || sql.length>12000 || sql.includes("\0"))
      throw Error("Use one read-only query of up to 12,000 characters.");
    if(!Array.isArray(depends) || !depends.length || depends.length>64 || new Set(depends).size!==depends.length ||
        depends.some(s=>!isRelationName(s)))
      throw Error("Datasets must read project tables or saved views.");
    if(columnMap(columns).size>150) throw Error("Choose up to 150 dataset columns.");
    return {name,sql,columns:columns.map(pair=>[...pair]),depends:[...depends]};
  });
}

// Metadata in an imported project cannot establish the source of the SQL.
// Rebind before installing a project, drawing a restored copy or running a job.
export async function bindDatasets(boards,request){
  for(const board of boards?.items || []) for(const d of board.datasets || []){
    const meta=await request({op:"dashboardDataset",sql:d.sql});
    if(meta.sql!==d.sql || JSON.stringify(meta.columns)!==JSON.stringify(d.columns) ||
        JSON.stringify(meta.depends)!==JSON.stringify(d.depends))
      throw Error("Review dataset “"+d.name+"” in "+board.name+". Its columns or sources changed.");
  }
}

export function advancedBoard(board){
  return !!board.datasets?.length || board.widgets.some(w=>w.secondMeasure || w.format || ["text","pivot","scatter"].includes(w.kind)) ||
    board.filters.some(f=>f.mode || f.mappings || f.initial!==undefined) ||
    board.exportSettings?.filters.some(f=>typeof f.value==="object" && f.value!==null);
}
