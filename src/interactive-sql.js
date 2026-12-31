import {parameterPlaceholders} from "./parameters.js";

// DuckDB positions are byte offsets. Textarea selection uses UTF-16. Keep
// the original marker lengths, never the user's bound values, in this map.
const encode = new TextEncoder();
const decode = new TextDecoder("utf-8",{ignoreBOM:true});
function originalOffset(offset, ranges, right) {
  let delta=0;
  for (const {start,end,from,to} of ranges) {
    if (offset<=from) break;
    if (offset<to) return right ? end : start;
    delta=end-to;
  }
  return offset+delta;
}

// DuckDB locates tables in the UTF-8 SQL with prepared parameters. Insert
// only a validated schema prefix at a real token in the original text.
// Keep marker names, quoting, comments and the optional terminator intact.
export function qualifyTables({input,sql,ranges}, offsets, references, schema) {
  const prefix='"'+schema+'".', starts=new Set(offsets);
  const bytes=encode.encode(sql), insertions=[];
  const unsupported=()=>Error("Use an explicit schema and table name for this reference.");
  let text="",previous=0,byte=0,prepared=0,position=0;
  for (const [at,name] of [...references].sort(([a],[b])=>a-b)) {
    if (!Number.isInteger(at) || at<position || at>=bytes.length) throw unsupported();
    prepared+=decode.decode(bytes.subarray(position,at)).length;
    position=at;
    const start=originalOffset(prepared,ranges,false);
    const token=input[start]==='"'?'"'+name+'"':name;
    const before=input.slice(previous,start);
    byte+=encode.encode(before).length;
    if (!starts.has(byte) || input.slice(start,start+token.length).toLowerCase()!==token) throw unsupported();
    text+=before;
    insertions.push({start,end:start,from:text.length,to:text.length+prefix.length});
    text+=prefix;
    previous=start;
  }
  return {text:text+input.slice(previous),insertions};
}

function location(text,start,end) {
  return {start,end,line:text.slice(0,start).split(/\r\n?|\n/).length};
}

export function locate(error,detail,{sql,ranges,input,insertions=[]},prefix=0) {
  const span=/^\[(\d+),(\d+)\]$/.exec(detail.location);
  const offset=Number(span?.[1] ?? detail.position)-prefix;
  const end=offset+Number(span?.[2] ?? 1);
  const bytes=encode.encode(sql);
  if (Number.isSafeInteger(offset) && offset>=0 && end<=bytes.length) {
    const utf16=i=>decode.decode(bytes.subarray(0,i)).length;
    const original=(at,right)=>originalOffset(originalOffset(utf16(at),ranges,right),insertions,right);
    error.location=location(input,original(offset,false),original(end,true));
  }
  return error;
}

// Prepared statements may prepend a category to the structured exception.
// Strip internal metadata and expose only the message and editor position.
export function engineError(error,source,query) {
  const message=String(error.message || error);
  const first=message.indexOf("{");
  if (first<0 || first>64) return error;
  let detail;
  try { detail=JSON.parse(message.slice(first)); } catch { return error; }
  if (typeof detail?.exception_type!=="string" || typeof detail.exception_message!=="string") return error;
  const clean=Error(detail.exception_type+" Error: "+detail.exception_message);
  if (!source) return clean;
  // Generated wrappers always start the submitted statement on line two.
  // Only use positions within that exact text.
  const start=query.indexOf("\n")+1;
  if (!start || !query.startsWith(source.sql,start)) return clean;
  return locate(clean,detail,source,encode.encode(query.slice(0,start)).length);
}

// DuckDB token offsets are bytes and skip comments. Inspect only real
// terminators. Decode at most ten slices for a batch or two for the caret.
function boundaries(input,offsets) {
  const bytes=encode.encode(input),spans=[];
  let begin=0,content=false;
  for (const at of offsets) {
    if (bytes[at]!==59) {content=true;continue;}
    if (content) spans.push([begin,at+1]);
    begin=at+1;
    content=false;
  }
  if (content) spans.push([begin,bytes.length]);
  if (!spans.length) throw Error("Enter a SELECT or WITH query.");
  function read([first,last]) {
    const raw=decode.decode(bytes.subarray(first,last));
    const sql=raw.trim();
    const start=decode.decode(bytes.subarray(0,first)).length+raw.indexOf(sql);
    return {sql,start,end:start+sql.length};
  }
  return {spans,read};
}

export function statementAt(input,offsets,caret) {
  if (!Number.isInteger(caret) || caret<0 || caret>input.length)
    throw Error("Place the cursor in a SQL statement.");
  const {spans,read}=boundaries(input,offsets);
  const at=encode.encode(input.slice(0,caret)).length;
  // End on a terminated line belongs to that line. Home on the next
  // line belongs to the following read, as does the next inline token.
  const found=spans.findIndex(([,end])=>at<end);
  let index=found<0?spans.length-1:found;
  if (found>0 && /^[ \t]*(?:\r?\n|$)/.test(input.slice(caret))) {
    const previous=spans[found-1];
    if (at===previous[1] || /^[ \t]*$/.test(input.slice(read(previous).end,caret))) index--;
  }
  return {...read(spans[index]),number:index+1,count:spans.length};
}

// Validate every read before the caller may execute the first.
export function preflight(input,offsets,validate) {
  const {spans,read}=boundaries(input,offsets);
  if (spans.length>10) throw Error("Run up to 10 SQL statements at a time.");
  const statements=spans.map(read);
  if (statements.length===1) statements[0]={sql:input,start:0,end:input.length};
  const types=new Map();
  for (const [index,item] of statements.entries()) {
    try {
      const parameters=parameterPlaceholders(item.sql,types);
      item.names=parameters.map(p=>p.name);
      validate(item.sql,{parameters,interactive:true});
    } catch (error) {
      if (statements.length>1) {
        const {start,end}=error.location ?? {start:0,end:item.sql.length};
        error.location=location(input,item.start+start,item.start+end);
        error.message="Statement "+(index+1)+" · "+error.message;
      }
      // Jobs can identify the failed read without retaining or parsing a diagnostic.
      if (error.location) error.location.statement=index+1;
      throw error;
    }
  }
  return {statements};
}
