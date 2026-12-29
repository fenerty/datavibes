import {textPoint} from "./dom.js";

// Worker locations and selection offsets refer to UTF-16 positions in
// the visible SQL. Never infer a position from text in an error message.
export function gotoError(input,error,offset=0) {
  const {start,end}=error?.location || {};
  input.focus({preventScroll:true});
  if (![start,end,offset].every(Number.isSafeInteger) || start<0 || offset<0 ||
      end<start || offset+end>input.value.length) return false;
  const at=offset+start;
  input.setSelectionRange(at,offset+end);
  const {left,top,height}=textPoint(input,at);
  input.scrollTop=top+(height-input.clientHeight)/2;
  input.scrollLeft=left-input.clientWidth/2;
  input.onscroll?.();
  return true;
}
