const lineBreak=/[\r\n\u2028\u2029]/;

// The calling dialog limits terms to 500 UTF-16 units before compilation.
// Search the original text. Lowercasing the whole source can shift editor
// offsets when a character expands. No part of the term is a regex operator.
export function* sourceMatches(text,term,{caseSensitive=false}={}) {
  if (!term || term.length>text.length) return;
  const literal=term.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const pattern=new RegExp(literal,caseSensitive?"gu":"giu");
  let line=1,scanned=0;
  for (const hit of text.matchAll(pattern)) {
    // Include newlines inside earlier matches without rescanning prefixes.
    while (scanned<hit.index) {
      const c=text[scanned++];
      if (lineBreak.test(c) && !(c==="\r" && text[scanned]==="\n")) line++;
    }
    yield {start:hit.index,end:hit.index+hit[0].length,line};
  }
}

// Bound both the work per hit and the visible context, even on one long
// line. Avoid leaving half a surrogate pair beside an ellipsis.
function clip(value,limit,tail=false) {
  if (value.length<=limit) return value;
  if (tail) return "…"+value.slice(-limit).replace(/^[\udc00-\udfff]/,"");
  return value.slice(0,limit).replace(/[\ud800-\udbff]$/,"")+"…";
}

export function excerpt(text,{start,end}) {
  const context=48;
  const before=text.slice(Math.max(0,start-context-1),start).split(lineBreak).at(-1);
  const after=text.slice(end,end+context+1).split(lineBreak,1)[0];
  const match=clip(text.slice(start,end),96).replace(/\r\n|[\r\n\u2028\u2029]/g,"↵");
  return {before:clip(before,context,true),match,after:clip(after,context)};
}
