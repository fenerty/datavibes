import {scanSQLRanges} from "./parameters.js";
import {maxNotebookCells} from "./workspace.js";

// A command boundary must be a line comment in its own right. Never
// interpret a marker embedded in a string, identifier or block comment.
function* markers(text) {
  let cursor=0;
  function bareMagic(end) {
    const code=text.slice(cursor,end);
    return (!cursor && /^[^\S\n]*%+[a-z]/i.test(code)) || /\n[^\S\n]*%+[a-z]/i.test(code);
  }
  for (const {start,end,closed} of scanSQLRanges(text,{databricks:true})) {
    if (bareMagic(start)) yield {kind:"bare"};
    if (text.startsWith("--",start)) {
      const line=text.slice(start,end);
      if ((!start || text[start-1]==="\n") && /^-- COMMAND ----------[ \t]*$/.test(line))
        yield {kind:"command",start,end};
      else if (/^--[^\S\n]*MAGIC\b/i.test(line)) yield {kind:"magic"};
    } else if (!closed) throw Error("Close the SQL quotation or block comment before importing.");
    cursor=end;
  }
  if (bareMagic(text.length)) yield {kind:"bare"};
}

function unwrap(source,unsupported) {
  // Reject mixed cells before removing any comment prefixes. Preserve
  // indentation beyond the one space that belongs to the wrapper.
  const unwrappedLine=/(?:^|\n)(?!-- MAGIC(?:[ \t]|\n|$)|[ \t]*(?:\n|$))/;
  if (unwrappedLine.test(source)) throw unsupported();
  const decoded=source.replace(/(^|\n)-- MAGIC[ \t]?/g,"$1");
  const language=/^(?:[ \t]*\n)*[ \t]*%(md|sql)(?:[ \t]*(?:\n|$)|[ \t])/i.exec(decoded);
  if (!language) throw unsupported();
  const type=language[1].toLowerCase()==="md"?"text":"sql";
  source=decoded.slice(language[0].length);
  if (type==="sql" && !markers(source).next().done) throw unsupported();
  return {type,source};
}

export function sqlNotebookCells(text) {
  text=text.replace(/\r\n?/g,"\n");
  const header=/^\uFEFF?-- Databricks notebook source[ \t]*(?:\n|$)/.exec(text);
  if (!header) throw Error("Choose a Databricks SQL source notebook. For a plain .sql file, use the SQL editor.");
  if (text.includes("\0")) throw Error("Choose a plain text notebook without null bytes.");
  const cells=[];
  let from=header[0].length,wrapped=false;
  const unsupported=()=>Error("Cell "+(cells.length+1)+" needs SQL or a complete -- MAGIC %md or %sql cell. Use .ipynb for Python.");
  function finish(end) {
    if (cells.length>=maxNotebookCells) throw Error("Choose a notebook with up to "+maxNotebookCells+" cells.");
    // Remove only the line breaks framing the command separator.
    const source=text.slice(from,end).replace(/^\n/,"").replace(/\n\n?$/,"");
    const cell=wrapped?unwrap(source,unsupported):{type:"sql",source};
    if (cell.source.length>16000) throw Error("Cell "+(cells.length+1)+" needs plain text up to 16,000 characters.");
    cells.push(cell);
    wrapped=false;
  }
  for (const marker of markers(text)) {
    if (marker.kind==="bare") throw unsupported();
    if (marker.kind==="magic") wrapped=true;
    else {
      finish(marker.start);
      from=marker.end+1;
    }
  }
  finish(text.length);
  return cells;
}
