import {node} from "./dom.js";

export function noteHeading(source) {
  const heading=/^(#{1,6})[ \t]+(\S.*)/m.exec(source);
  if (heading && source.split("\n").length<=200)
    return {level:heading[1].length,text:heading[2].trimEnd()};
}

// Markdown headings and flat lists only. Render source as text nodes,
// including embedded markup, image and link syntax. Bound DOM expansion.
export function noteBlocks(source) {
  if (!/^(?:#{1,6}|[-+*]|\d{1,5}\.)[ \t]+\S/m.test(source)) return;
  const lines=source.split("\n");
  if (lines.length>200) return;
  const fragment=document.createDocumentFragment();
  let list;
  for (const line of lines) {
    const bullet=/^([-+*]|\d{1,5}\.)[ \t]+(.+)/.exec(line);
    if (bullet) {
      const tag=bullet[1].endsWith(".")?"ol":"ul";
      if (list?.localName!==tag) {
        list=node(tag);
        if (tag==="ol") list.start=parseInt(bullet[1],10);
        fragment.append(list);
      }
      list.append(node("li",bullet[2]));
      continue;
    }
    list=null;
    const title=/^(#{1,6})[ \t]+(.+)/.exec(line);
    if (title) fragment.append(node("h"+Math.min(6,title[1].length+2),title[2]));
    else if (line.trim()) fragment.append(node("p",line));
  }
  return fragment;
}
