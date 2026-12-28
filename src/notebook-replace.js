import {sourceMatches} from "./source-search.js";

const maxMatches=200;

// Use original cell sources, including their line endings. Only navigation
// to a textarea needs to translate offsets to normalized editor text.
export function findInBook(book,term,caseSensitive=false) {
  if (term.length>500) throw Error("Find text can contain up to 500 characters.");
  const matches=[];
  for (const [index,cell] of book.cells.entries()) {
    const {source,type}=cell;
    for (const hit of sourceMatches(source,term,{caseSensitive})) {
      if (matches.length===maxMatches) return {matches,truncated:true};
      matches.push({cell,index,source,type,...hit});
    }
  }
  return {matches,truncated:false};
}

// Prepare the full batch without touching the notebook. Check every selected
// snapshot again, including repeated hits in a cell, before returning edits.
export function replacements(book,selectedMatches,text) {
  if (typeof text!=="string" || text.includes("\0")) throw Error("Use replacement text without null characters.");
  if (selectedMatches.length>maxMatches) throw Error("Narrow your search to 200 matches or fewer.");
  const byCell=new Map();
  for (const {cell,index,source,type,start,end} of selectedMatches) {
    if (!Number.isInteger(index) || !cell || book.cells[index]!==cell || cell.type!==type || cell.source!==source)
      throw Error("The notebook changed. Search again before replacing.");
    if (!Number.isInteger(start) || !Number.isInteger(end) || start<0 || end>source.length || start>=end)
      throw Error("Invalid match in cell "+(index+1)+". Search again.");
    if (!byCell.has(index)) byCell.set(index,[]);
    byCell.get(index).push({start,end});
  }
  const edits=[];
  for (const [index,cell] of book.cells.entries()) {
    const hits=byCell.get(index);
    if (!hits) continue;
    const before=cell.source,parts=[];
    let cursor=0,length=before.length;
    for (const {start,end} of hits.sort((a,b)=>a.start-b.start)) {
      if (start<cursor) throw Error("Overlapping matches in cell "+(index+1)+". Search again.");
      parts.push(before.slice(cursor,start),text);
      length+=text.length-(end-start);
      cursor=end;
    }
    if (length>16000) throw Error("Cell "+(index+1)+" would exceed 16,000 characters. Shorten the replacement or select fewer matches.");
    parts.push(before.slice(cursor));
    const after=parts.join("");
    if (after.includes("\0")) throw Error("Remove null characters from cell "+(index+1)+".");
    if (before!==after) edits.push({cell,before,after});
  }
  return edits;
}
