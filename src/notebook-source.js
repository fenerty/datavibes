import {cellTitle,maxNotebookCells,notebookName} from "./workspace.js";
import {maxProjectBytes} from "./project.js";
import {sqlNotebookCells} from "./notebook-sql.js";

function size(text) {
  if (new Blob([text]).size>maxProjectBytes) throw Error("Choose a notebook up to 2 MB.");
  return text;
}
export function readNotebookSource(text,filename) {
  size(text);
  const cells=/\.sql$/i.test(filename)?sqlNotebookCells(text):jupyterCells(text);
  const name=notebookName(filename.replace(/\.(ipynb|sql)$/i,"").slice(0,80) || "Imported notebook");
  return {name,cells,active:0};
}

// Only source, language and our optional title cross the nbformat 4 boundary.
function jupyterCells(text) {
  let doc;
  try { doc=JSON.parse(text); } catch { throw Error("Choose a notebook in .ipynb format."); }
  if (doc?.nbformat!==4 || !Array.isArray(doc.cells) || !doc.cells.length || doc.cells.length>maxNotebookCells)
    throw Error("Choose a version 4 notebook with 1 to "+maxNotebookCells+" cells.");
  const language=doc.metadata?.language_info?.name ?? doc.metadata?.kernelspec?.language;
  return doc.cells.map((item,i)=>{
    const code=item?.cell_type==="code";
    if (!code && item?.cell_type!=="markdown")
      throw Error("Cell "+(i+1)+" is unsupported. Use SQL, Python or Markdown cells.");
    const value=item.source;
    let source=Array.isArray(value) && value.every(s=>typeof s==="string") ? value.join("") : value;
    const invalid=()=>Error("Cell "+(i+1)+" needs plain text up to 16,000 characters.");
    if (typeof source!=="string" || source.includes("\0")) throw invalid();
    source=source.replace(/\r\n?/g,"\n");
    const magic=code && /^%%?(sql|python)[ \t]*\n/i.exec(source);
    if (source.length-(magic?magic[0].length:0)>16000) throw invalid();
    const title=item.metadata?.datavibes?.title;
    const label=title===undefined?{}:{title:cellTitle(title)};
    if (!code) return {type:"text",source,...label};
    const type=magic?magic[1].toLowerCase():typeof language==="string"?language.toLowerCase():"";
    if(!["sql","python"].includes(type) || (!magic && source.trimStart().startsWith("%")))
      throw Error("Cell "+(i+1)+" needs a SQL or Python notebook or an explicit language line.");
    return {type,source:magic?source.slice(magic[0].length):source,...label};
  });
}

export function writeNotebookSource(book) {
  const name=book.cells.some(c=>c.type==="python")?"python":"sql";
  const cells=book.cells.map(({type,source,title})=>{
    const metadata=title===undefined?{}:{datavibes:{title:cellTitle(title)}};
    if(type==="text") return {cell_type:"markdown",metadata,source};
    if(type!==name || source.trimStart().startsWith("%")) source="%%"+type+"\n"+source;
    return {cell_type:"code",metadata,source,execution_count:null,outputs:[]};
  });
  return size(JSON.stringify({nbformat:4,nbformat_minor:4,metadata:{language_info:{name}},cells},null,2));
}
