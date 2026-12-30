import {validJSONField} from "./input-options.js";

const chunkSize=64*1024, maxLine=1024*1024;
const scalar=/(?:null|true|false|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/y;

// JSON.parse on an object drops repeated keys, reorders integer keys and
// rounds numbers. Decode only quoted tokens, retaining other value spans.
function readRecord(line,fields,width,fail) {
  const row={};
  let i=0;
  const invalid=()=>fail("Check the JSON syntax.");
  function space() {
    while (line[i]===" " || line[i]==="\t" || line[i]==="\r") i++;
  }
  function take(token) {
    space();
    if (line[i]!==token) return false;
    i++;
    return true;
  }
  function string() {
    const start=i;
    if (line[i++]!=='"') invalid();
    while (i<line.length) {
      const c=line[i++];
      if (c==="\\") i++;
      else if (c==='"') {
        let decoded;
        try { decoded=JSON.parse(line.slice(start,i)); }
        catch { invalid(); }
        if (/[\ud800-\udfff]/u.test(decoded)) fail("Use valid Unicode strings.");
        return decoded;
      }
    }
    invalid();
  }
  function value(depth) {
    space();
    const start=i, c=line[i];
    if (c==='"') return string();
    if (c==="{" || c==="[") {
      if (depth>=32) fail("Use at most 32 levels of nesting.");
      i++;
      if (c==="{") object(depth+1);
      else if (!take("]")) {
        do { value(depth+1); } while (take(","));
        if (!take("]")) invalid();
      }
    } else {
      scalar.lastIndex=i;
      if (!scalar.test(line)) invalid();
      i=scalar.lastIndex;
    }
    if (depth===1) return c==="n" ? null : line.slice(start,i);
  }
  function object(depth) {
    if (take("}")) return;
    const seen=new Set();
    do {
      space();
      const name=string(), key=name.toLowerCase();
      if (seen.has(key)) fail("Field names must be unique even if capitalization differs.");
      seen.add(key);
      if (!take(":")) invalid();
      if (depth===1) {
        if (!validJSONField(name)) fail("Use nonblank field names up to 256 characters without control characters.");
        if (!fields.has(key)) {
          if (fields.size>=width) fail("Use at most "+width+" fields per file.");
          fields.set(key,{name,id:"c"+fields.size});
        }
        const field=fields.get(key);
        if (field.name!==name) fail("Use consistent capitalization for field names.");
        row[field.id]=value(depth);
      } else value(depth);
    } while (take(","));
    if (!take("}")) invalid();
  }
  if (!take("{")) fail("Use one JSON object per line, without blank lines.");
  object(1);
  space();
  if (i!==line.length) invalid();
  return row;
}

// Share limits across standalone files and entire folder snapshots. Check
// rows × width as fields appear, including a wide final row in a sparse file.
export function jsonLinesReader(width,reader) {
  let raw=64*maxLine, normalized=64*maxLine, cells=4_000_000;
  const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}), encoder=new TextEncoder();
  return input=>{
    const fields=new Map(), parts=[];
    let count=0, pending="", carry=0, buffer;
    function fail(issue) {
      throw Error("Cannot read "+input.name+" at line "+(count+1)+". "+issue);
    }
    if (input.size>raw) fail("Select up to 64 MiB of JSON Lines in total.");
    raw-=input.size;
    reader??=new FileReaderSync();
    function flush() {
      const chunk=encoder.encode(pending);
      if (chunk.length>normalized) fail("Reduce the inputs to 64 MiB of prepared JSON Lines in total.");
      normalized-=chunk.length;
      parts.push(chunk);
      pending="";
    }
    function record(bytes,terminated) {
      if (terminated && bytes.at(-1)===13) bytes=bytes.subarray(0,-1);
      if (bytes.length>maxLine) fail("Use lines no larger than 1 MiB.");
      let line;
      try { line=decoder.decode(bytes); }
      catch { fail("Use UTF-8 text."); }
      if (!count && line.startsWith("\ufeff")) line=line.slice(1);
      const row=readRecord(line,fields,width,fail);
      if ((count+1)*Math.max(1,fields.size)>cells) fail("Select up to 4 million JSON Lines cells in total.");
      pending+=JSON.stringify(row)+"\n";
      // A UTF-16 unit needs at most three bytes. Check the exact size
      // whenever this line could be the one that crosses the budget.
      if (pending.length>=chunkSize || pending.length*3>=normalized) flush();
      count++;
    }
    // Split on LF bytes before decoding so UTF-8 and CRLF may span chunks.
    for (let offset=0;offset<input.size;offset+=chunkSize) {
      let chunk;
      try { chunk=new Uint8Array(reader.readAsArrayBuffer(input.slice(offset,offset+chunkSize))); }
      catch { fail("Select the file again."); }
      if (chunk.length!==Math.min(chunkSize,input.size-offset)) fail("Select the file again.");
      for (let start=0;start<chunk.length;) {
        const end=chunk.indexOf(10,start);
        const part=chunk.subarray(start,end<0?chunk.length:end);
        // Allow one extra byte for CR before LF at the exact line limit.
        if (carry+part.length>maxLine+1) fail("Use lines no larger than 1 MiB.");
        if (carry || end<0) {
          buffer??=new Uint8Array(Math.min(input.size,maxLine+1));
          buffer.set(part,carry);
          carry+=part.length;
          if (end<0) break;
          record(buffer.subarray(0,carry),true);
          carry=0;
        } else record(part,true);
        start=end+1;
      }
    }
    if (carry) record(buffer.subarray(0,carry),false);
    if (!fields.size) throw Error("Cannot read "+input.name+" at line 1. Include at least one field.");
    cells-=count*fields.size;
    if (pending) flush();
    return {file:new File(parts,"records.jsonl"),fields:[...fields.values()]};
  };
}
