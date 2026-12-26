import {maxNotebookCells,notebookName} from "./workspace.js";
import {maxProjectBytes} from "./project.js";

// A deliberately small nbformat 4 subset. No kernel, display objects,
// commands, outputs, attachments, IDs or vendor metadata cross the boundary.
function size(text) {
  if (new Blob([text]).size>maxProjectBytes) throw Error("Choose a notebook up to 2 MB.");
  return text;
}
export function readNotebookSource(text,filename) {
  size(text);
  let doc;
  try { doc=JSON.parse(text); } catch { throw Error("Choose a notebook in .ipynb format."); }
  if (doc?.nbformat!==4 || !Array.isArray(doc.cells) || !doc.cells.length || doc.cells.length>maxNotebookCells)
    throw Error("Choose a version 4 notebook with 1 to "+maxNotebookCells+" cells.");
  const language=doc.metadata?.language_info?.name ?? doc.metadata?.kernelspec?.language;
  const cells=doc.cells.map((item,i)=>{
    const code=item?.cell_type==="code";
    if (!code && item?.cell_type!=="markdown")
      throw Error("Cell "+(i+1)+" is unsupported. Use only SQL and Markdown cells.");
    const value=item.source;
    let source=Array.isArray(value) && value.every(s=>typeof s==="string") ? value.join("") : value;
    if (typeof source!=="string" || source.includes("\0") || source.length>16000)
      throw Error("Cell "+(i+1)+" needs plain text up to 16,000 characters.");
    source=source.replace(/\r\n?/g,"\n");
    if (code) {
      const magic=/^%%?sql[ \t]*\n/i.exec(source);
      if (magic) source=source.slice(magic[0].length);
      else if (typeof language!=="string" || language.toLowerCase()!=="sql" || source.trimStart().startsWith("%"))
        throw Error("Cell "+(i+1)+" needs a SQL notebook or a %sql line. Python cells cannot run here.");
    }
    return {type:code?"sql":"text",source};
  });
  return {name:notebookName(filename.replace(/\.ipynb$/i,"").slice(0,80) || "Imported notebook"),cells,active:0};
}

export function writeNotebookSource(book) {
  const cells=book.cells.map(({type,source})=>type==="sql"
    ? {cell_type:"code",metadata:{},source,execution_count:null,outputs:[]}
    : {cell_type:"markdown",metadata:{},source});
  return size(JSON.stringify({nbformat:4,nbformat_minor:4,metadata:{language_info:{name:"sql"}},cells},null,2));
}
