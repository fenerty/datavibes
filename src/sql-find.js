import {$,insertText} from "./dom.js";
import {sourceMatches} from "./source-search.js";

// Offsets refer to the visible textarea. Walk the paint layer just once,
// including matches that cross syntax tokens, without changing text layout.
function ranges(matches) {
  const walker=document.createTreeWalker($("paint"),NodeFilter.SHOW_TEXT);
  let text=walker.nextNode(),offset=0;
  function seek(at) {
    while (text && offset+text.length<at) {
      offset+=text.length;
      text=walker.nextNode();
    }
    return [text,at-offset];
  }
  return matches.map(hit=>{
    const range=new Range();
    range.setStart(...seek(hit.start));
    range.setEnd(...seek(hit.end));
    return range;
  });
}

export function sqlFind(input,highlight) {
  const bar=$("sqlFind"),trigger=$("findSQL"),term=$("sqlTerm"),replacement=$("sqlReplace");
  const status=$("sqlFindStatus"),issue=$("findIssue"),scope=$("sqlScope"),caseButton=$("sqlCase");
  const toggle=$("toggleReplace"),one=$("replaceOne"),all=$("replaceEvery");
  const pressed=button=>button.getAttribute("aria-pressed")==="true";
  let source="",from=0,to=0,matches=[],marks=[],active=0,changing=false;
  function reveal() {
    const box=input.closest(".codebox");
    const top=bar.getBoundingClientRect().top,bottom=box.getBoundingClientRect().bottom;
    if (bottom-top<=innerHeight) {
      if (top<0) bar.scrollIntoView({block:"nearest"});
      else if (bottom>innerHeight) box.scrollIntoView({block:"nearest"});
    }
  }
  function expand(on) {
    replacement.hidden=$("replaceActions").hidden=!on;
    toggle.setAttribute("aria-expanded",String(on));
    reveal();
  }
  function clear() {
    CSS.highlights?.delete("dv-find");
    CSS.highlights?.delete("dv-current");
    marks=[];
  }
  function close(focus=false) {
    if (bar.hidden) return;
    clear();
    matches=[];
    // Retire native undo for both transient inputs. Otherwise Ctrl+Z in
    // SQL can undo an invisible search or expose terms from another draft.
    term.replaceWith(term);
    replacement.replaceWith(replacement);
    source=term.value=replacement.value=status.textContent=issue.textContent="";
    bar.hidden=true;
    trigger.setAttribute("aria-expanded","false");
    if (focus) input.focus({preventScroll:true});
  }
  function move(index) {
    const count=matches.length;
    issue.hidden=true;
    one.disabled=all.disabled=$("sqlPrev").disabled=$("sqlNext").disabled=!count;
    active=count?(index+count)%count:0;
    status.textContent=count?(active+1)+" of "+count:term.value?"No matches":"";
    if (!count) return;
    if (marks.length) CSS.highlights.set("dv-current",new Highlight(marks[active]));
    highlight(matches[active]);
    const rect=marks[active]?.getBoundingClientRect(),box=input.getBoundingClientRect();
    if (rect) {
      if (rect.top<box.top+5 || rect.bottom>box.top+input.clientHeight-5)
        input.scrollTop+=rect.top-box.top-input.clientHeight/2;
      if (rect.left<box.left+5 || rect.right>box.left+input.clientWidth-5)
        input.scrollLeft+=rect.left-box.left-input.clientWidth/3;
    } else input.scrollTop=(matches[active].line-1)*parseFloat(getComputedStyle(input).lineHeight);
    input.onscroll();
    reveal();
  }
  function search(origin=from) {
    clear();
    const start=pressed(scope)?from:0;
    const text=pressed(scope)?source.slice(from,to):source;
    matches=term.value?[...sourceMatches(text,term.value,{caseSensitive:pressed(caseButton)})]:[];
    for (const hit of matches) {hit.start+=start;hit.end+=start;}
    if (matches.length && CSS.highlights && typeof Highlight!=="undefined") {
      marks=ranges(matches);
      CSS.highlights.set("dv-find",new Highlight(...marks));
    }
    const first=matches.findIndex(hit=>hit.start>=origin);
    move(first<0?0:first);
  }
  function open(replace) {
    if (bar.hidden) {
      source=input.value;
      from=input.selectionStart;to=input.selectionEnd;
      const selected=source.slice(from,to);
      term.value=selected.length<=500 && !selected.includes("\n")?selected:"";
      scope.disabled=from===to;
      scope.setAttribute("aria-pressed","false");
      caseButton.setAttribute("aria-pressed","false");
      trigger.setAttribute("aria-expanded","true");
      bar.hidden=false;
      $("findDelete").hidden=false;
      expand(replace);
      search();
    } else if (replace) expand(true);
    term.select();
  }
  function apply(every) {
    if (!matches.length || source!==input.value || input.readOnly) return;
    const text=replacement.value,hits=every?matches:[matches[active]];
    const first=hits[0].start,last=hits.at(-1).end;
    const delta=hits.reduce((n,h)=>n+text.length-(h.end-h.start),0);
    if (source.length+delta>input.maxLength) {
      issue.textContent="This would exceed 16,000 characters. Shorten the replacement or select fewer matches.";
      issue.hidden=false;
      return;
    }
    let cursor=first,insert="";
    for (const hit of hits) {
      insert+=source.slice(cursor,hit.start)+text;
      cursor=hit.end;
    }
    if (insert!==source.slice(first,last)) {
      changing=true;
      try {insertText(input,first,last,insert);}
      finally {changing=false;}
      source=input.value;
      if (pressed(scope)) to+=delta;
      else if (first<to) {
        // A replacement spanning the old boundary no longer has an
        // unambiguous selection. Never apply the old offsets to new text.
        from=to=first;
        scope.disabled=true;
      }
    }
    search(first+insert.length);
    replacement.focus({preventScroll:true});
  }
  trigger.onclick=()=>open(false);
  toggle.onclick=()=>{expand(replacement.hidden);(replacement.hidden?term:replacement).focus();};
  for (const button of [caseButton,scope]) button.onclick=()=>{
    button.setAttribute("aria-pressed",String(!pressed(button)));
    search();
  };
  $("closeFind").onclick=()=>close(true);
  $("sqlNext").onclick=()=>move(active+1);
  $("sqlPrev").onclick=()=>move(active-1);
  term.oninput=()=>search();
  replacement.oninput=()=>{issue.hidden=true;$("findDelete").hidden=!!replacement.value;};
  one.onclick=()=>apply(false);
  all.onclick=()=>apply(true);
  bar.onkeydown=e=>{
    if (e.isComposing) return;
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase()==="h") {
      e.preventDefault();expand(true);replacement.focus();return;
    }
    if (e.key==="Escape") {e.preventDefault();close(true);}
    else if (e.key==="Enter" && (e.target===term || e.target===replacement)) {
      e.preventDefault();
      if (e.target===term) move(active+(e.shiftKey?-1:1));
      else apply(false);
    }
  };
  input.addEventListener("input",()=>{if (!changing) close();});
  return {close,shortcut(e) {
    const key=e.key.toLowerCase();
    if (e.isComposing || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return false;
    if (key!=="f" && !(e.ctrlKey && key==="h")) return false;
    e.preventDefault();
    open(key==="h");
    return true;
  }};
}
