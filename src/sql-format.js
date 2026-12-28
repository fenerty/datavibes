import {markers,sqlRanges} from "./parameters.js";

// Preserve the spelling of every token, including unquoted aliases. The
// editor and formatter share the same protected ranges and :name rules.
function tokens(sql) {
  const out=[];
  const protectedSpans=[...sqlRanges(sql),...markers(sql)].sort((a,b)=>a.start-b.start);
  const plain=/[a-z_\u0080-\uffff][\w$\u0080-\uffff]*|0[xb][\da-f_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:e[+-]?[\d_]+)?|\$\w+|[+\-*\/<>=!~|&^%#?@]+|::|:=|[^ \r\n\t\f]/gi;
  let at=0;
  function add(start,end,kind) {
    const text=sql.slice(start,end);
    // A signed operand can touch a binary operator, e.g. cost>=-1.
    if(kind==="code" && /^(?:[<>!=]=|[<>=+*\/%-])[+-]$/.test(text)) {
      add(start,end-1,kind);
      return add(end-1,end,kind);
    }
    out.push({start,end,text,kind,key:kind==="code"?text.toLowerCase():""});
  }
  for(const span of [...protectedSpans,{start:sql.length}]) {
    for(const m of sql.slice(at,span.start).matchAll(plain))
      add(at+m.index,at+m.index+m[0].length,"code");
    if(span.end===undefined) break;
    if(span.closed===false && !sql.startsWith("--",span.start))
      throw Error("Close the quoted text or block comment before formatting.");
    add(span.start,span.end,span.kind || "parameter");
    at=span.end;
  }
  return out;
}

const close=new Map([["(",")"],["[","]"],["{","}"]]);
const clauses=new Set(["select","from","where","having","qualify","window","limit","offset",
  "union","intersect","except","returning","values"]);
const joinWords=new Set(["left","right","full","inner","outer","cross","natural","semi","anti","asof","positional"]);
const spaceBeforeParen=new Set([...clauses,"as","with","in","exists","not","and","or","on","join",
  "using","by","over","filter","when","then","else","distinct","all","lateral","between"]);

// Query blocks and expression groups have different layout rules. A comma
// in a function or a FROM in EXTRACT must not start a new projection/clause.
function layout(parts) {
  const code=parts.filter(t=>t.kind!=="comment");
  const stack=[{query:true,indent:0}];
  for(const [i,t] of code.entries()) {
    const prev=code[i-1]?.key,next=code[i+1]?.key,key=t.key;
    t.previous=code[i-1];
    const frame=stack.at(-1);
    if(frame.cases?.length && (key===frame.end || key===";")) throw Error("Complete the CASE expression before formatting.");
    if([")","]","}"].includes(key)) {
      if(frame.end!==key) throw Error("Check the matching brackets in the SQL to format.");
      if(frame.query) t.line=frame.indent-1;
      stack.pop();
      continue;
    }
    const cases=frame.cases ??= [];
    if(key==="case" && prev!==".") {
      const depth=cases.length?cases.at(-1)+1:frame.indent+(frame.projection?1:0);
      if(frame.projection && (prev==="select" || prev===",")) t.line=depth;
      cases.push(depth);
    } else if(cases.length) {
      if(key==="when" || key==="else") t.line=cases.at(-1)+1;
      if(key==="end") t.line=cases.pop();
    } else if(frame.query) {
      const {indent}=frame;
      const join=key==="join" || joinWords.has(key) && (next==="join" || joinWords.has(next));
      if(key===";") {
        frame.clause=frame.projection=frame.between=undefined;
      } else if(prev!=="." && (clauses.has(key) && !(key==="from" && prev==="distinct") ||
          (key==="group" || key==="order") && next==="by" || join && !joinWords.has(prev))) {
        t.line=indent;
        frame.clause=key;
        frame.between=false;
        frame.projection=key==="select"?{}:null;
      } else if(key==="on" && prev!=="distinct") {
        t.line=indent+1;
        frame.clause="on";
      } else if(frame.projection) {
        if(key===",") frame.projection.multiple=true;
        else if(prev==="select" || prev==="," || (prev==="distinct" || prev==="all") && code[i-2]?.key==="select"){
          if(key!=="distinct" && key!=="all") t.projection=frame.projection;
        }
      } else if(prev==="," && !frame.clause) t.line=indent;
      else if(["on","where","having","qualify"].includes(frame.clause)) {
        if(key==="between") frame.between=true;
        if(key==="and" && frame.between) frame.between=false;
        else if(key==="and" || key==="or") t.line=indent+(frame.clause==="on"?2:1);
      }
    }
    t.indent=frame.indent;
    if(close.has(key)) {
      if(stack.length>=200) throw Error("Choose a less deeply nested SQL expression.");
      const query=key==="(" && (next==="select" || next==="with");
      stack.push({query,end:close.get(key),indent:frame.indent+(query?1:0)});
    }
  }
  if(stack.length>1) throw Error("Close the brackets or select a complete expression to format.");
  if(stack[0].cases?.length) throw Error("Complete the CASE expression before formatting.");
}

function separator(t,prev,gap,base) {
  const {key,previous}=t;
  const line=depth=>"\n"+base+"  ".repeat(depth);
  const newline=/[\n\r]/.test(gap);
  if(t.kind==="comment") return newline || prev.text.startsWith("--")?line(prev.indent || 0):" ";
  if(previous?.key===";") return "\n"+line(0);
  if(t.line!==undefined) return line(t.line);
  if(t.projection?.multiple) return line(t.indent+1);
  if(prev.text.startsWith("--") || prev.kind==="comment" && newline) return line(t.indent || 0);
  if(prev.kind==="comment") return " ";
  // A newline between literals can mean concatenation. Preserve the gap,
  // as well as adjacency for prefixed literals and dialect-specific tokens.
  if(prev.kind==="string" && t.kind==="string") return gap;
  if([",",";",")","]","}"].includes(key) || close.has(prev.key)) return "";
  if(prev.key===",") return " ";
  if(key==="(" && spaceBeforeParen.has(prev.key)) return " ";
  if(key==="(" && (prev.kind==="identifier" || /^[a-z_]/i.test(prev.key))) return "";
  if([".","::",":","["].includes(key) || [".","::",":"].includes(prev.key)) return gap?" ":"";
  if(!gap && (t.kind==="string" || t.kind==="identifier") && /^[nbx]$/i.test(prev.key)) return "";
  if((prev.key==="-" || prev.key==="+") && !gap && (!prev.previous ||
      spaceBeforeParen.has(prev.previous.key) || close.has(prev.previous.key) ||
      prev.previous.key==="," || /^[<>=!+*\/%-]+$/.test(prev.previous.key))) return "";
  return " ";
}

function format(sql,start,end,selection) {
  if(sql.length>16000 || sql.includes("\0")) throw Error("Use up to 16,000 SQL characters without null bytes.");
  if(!Number.isInteger(start) || !Number.isInteger(end) || start<0 || end>sql.length || end<start)
    throw Error("Select the SQL to format.");
  const before=tokens(sql);
  const parts=before.filter(t=>t.start<end && t.end>start);
  if(!parts.length) return sql.slice(start,end);
  const first=parts[0].start,last=parts.at(-1).end;
  if(first<start || last>end) throw Error("Select complete SQL tokens outside quoted text and comments.");
  layout(parts);
  const prefix=selection?sql.slice(start,first):"";
  const base=selection?sql.slice(sql.lastIndexOf("\n",first-1)+1,first).match(/^[ \t]*/)[0]:"";
  let text=prefix+parts[0].text;
  for(let i=1;i<parts.length;i++){
    const prev=parts[i-1],t=parts[i];
    text+=separator(t,prev,sql.slice(prev.end,t.start),base)+t.text;
  }
  if(selection) text+=sql.slice(last,end);
  const output=sql.slice(0,start)+text+sql.slice(end);
  if(output.length>16000) throw Error("Formatted SQL would exceed 16,000 characters. Format a smaller selection.");
  // Check both edges of a selection and every marker, including changes to
  // the meaning of a colon in a list slice or struct.
  const after=tokens(output);
  if(after.length!==before.length || after.some((t,i)=>t.text!==before[i].text || t.kind!==before[i].kind))
    throw Error("Could not preserve SQL tokens. Try formatting a smaller selection.");
  return text;
}

export const formatSQL=sql=>format(sql,0,sql.length,false);
export const formatSelection=(sql,start,end)=>format(sql,start,end,true);
