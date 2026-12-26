import {markerNames} from "./parameters.js";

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

function location(text,start,end) {
  return {start,end,line:text.slice(0,start).split(/\r\n?|\n/).length};
}

export function locate(error,detail,{sql,ranges,input},prefix=0) {
  const span=/^\[(\d+),(\d+)\]$/.exec(detail.location);
  const offset=Number(span?.[1] ?? detail.position)-prefix;
  const end=offset+Number(span?.[2] ?? 1);
  const bytes=encode.encode(sql);
  if (Number.isSafeInteger(offset) && offset>=0 && end<=bytes.length) {
    const utf16=i=>decode.decode(bytes.subarray(0,i)).length;
    error.location=location(input,originalOffset(utf16(offset),ranges,false),originalOffset(utf16(end),ranges,true));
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

// Split only on DuckDB tokens, never semicolons inside comments or literals.
// Validate every read before the caller may execute the first. Binding and
// runtime failures remain local to the statement actually being executed.
export function preflight(input,offsets,validate) {
  const bytes=encode.encode(input);
  const statements=[];
  let begin=0, content=false;
  function finish(last) {
    if (!content) return;
    if (statements.length===10) throw Error("Run up to 10 SQL statements at a time.");
    const raw=decode.decode(bytes.subarray(begin,last));
    const sql=raw.trim();
    const start=decode.decode(bytes.subarray(0,begin)).length+raw.indexOf(sql);
    statements.push({sql,start,end:start+sql.length});
    content=false;
  }
  for (const at of offsets) {
    if (bytes[at]===59) {
      finish(at+1);
      begin=at+1;
    } else content=true;
  }
  finish(bytes.length);
  if (!statements.length) throw Error("Enter a SELECT or WITH query.");
  if (statements.length===1) statements[0]={sql:input,start:0,end:input.length};
  for (const [index,item] of statements.entries()) {
    item.names=markerNames(item.sql);
    try {
      validate(item.sql,"gold",item.names.map(name=>({name,type:"text",value:"x"})),true);
    } catch (error) {
      if (statements.length===1) throw error;
      const {start,end}=error.location ?? {start:0,end:item.sql.length};
      error.location=location(input,item.start+start,item.start+end);
      error.message="Statement "+(index+1)+" · "+error.message;
      throw error;
    }
  }
  return {statements};
}
