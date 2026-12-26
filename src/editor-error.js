// Worker locations and selection offsets refer to UTF-16 positions in
// the visible SQL. Never infer a position from text in an error message.
export function gotoError(input,error,offset=0) {
  const {start,end}=error?.location || {};
  input.focus({preventScroll:true});
  if (![start,end,offset].every(Number.isSafeInteger) || start<0 || offset<0 ||
      end<start || offset+end>input.value.length) return false;
  const at=offset+start;
  input.setSelectionRange(at,offset+end);
  const height=parseFloat(getComputedStyle(input).lineHeight);
  const before=input.value.slice(0,at);
  const line=before.split("\n").length-1;
  if (Number.isFinite(height)) input.scrollTop=height*line-input.clientHeight/2;
  // Both SQL textareas use a monospace font with soft wrap off.
  if (input.scrollWidth>input.clientWidth) {
    const context=document.createElement("canvas").getContext("2d");
    if (context) {
      context.font=getComputedStyle(input).font;
      const column=before.slice(before.lastIndexOf("\n")+1);
      input.scrollLeft=context.measureText(column).width-input.clientWidth/2;
    }
  }
  return true;
}
