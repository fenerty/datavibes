import {button,modal,node} from "./ui.js";
import {sourceMatches,excerpt} from "./source-search.js";
import {editorText} from "./chart-dashboard.js";

const limit=100;
function codeResults(sources,term,status) {
  const results=[];
  if (!term) {
    status.textContent="Search saved SQL and notebook cells. Matches can show nearby code.";
    return results;
  }
  for (const doc of sources()) {
    const text=editorText(doc.text);
    for (const hit of sourceMatches(text,term)) {
      if (results.length===limit) {
        status.textContent="Showing the first "+limit+" matches. Narrow your search to see others.";
        return results;
      }
      const row=button(doc.name,()=>doc.reveal(hit),"sourceResult");
      const lineStart=text.lastIndexOf("\n",hit.start-1)+1;
      row.setAttribute("aria-description","Column "+(hit.start-lineStart+1));
      const location=doc.cell?"Cell "+doc.cell+" · ":"";
      const details=doc.type+" · "+doc.path+" · "+location+"Line "+hit.line;
      const code=node("code");
      const {before,match,after}=excerpt(text,hit);
      code.append(before,node("mark",match,"searchHit"),after);
      row.append(node("small",details+(doc.compare?" · Compare saved SQL":"")),code);
      results.push(row);
    }
  }
  status.textContent=results.length?results.length+(results.length===1?" match":" matches")+" in saved SQL and notebook cells":"";
  return results;
}

export function workspaceSearch(sources,lookup) {
  const input=node("input"),matches=node("div"),scope=node("div",null,"searchScope");
  const status=node("small");
  status.setAttribute("role","status");
  const names=button("Names & catalog",()=>choose(false));
  const code=button("Code & notes",()=>choose(true));
  scope.append(names,code);
  scope.setAttribute("role","group");
  scope.setAttribute("aria-label","Search in");
  input.type="search";
  input.autocomplete="off";
  input.spellcheck=false;
  input.maxLength=500;
  matches.id="matches";
  let content;
  function choose(value) {
    content=value;
    names.setAttribute("aria-pressed",String(!content));
    code.setAttribute("aria-pressed",String(content));
    input.placeholder=content?"Find text in saved SQL or notebook cells":"Find a workspace item, table or column";
    input.setAttribute("aria-label",input.placeholder);
    input.focus();
    render();
  }
  function render() {
    const term=input.value.trim();
    status.textContent="";
    const results=content?codeResults(sources,term,status):lookup(term.toLowerCase());
    status.hidden=!status.textContent;
    matches.replaceChildren(...results);
    matches.scrollTop=0;
    if (!results.length && (!content || term)) {
      const empty=node("p",content?"No matches in saved SQL or notebook cells.":"No matches. Try a different name, column or tag.");
      empty.setAttribute("role","status");
      matches.append(empty);
    }
  }
  input.oninput=render;
  input.onkeydown=e=>{
    if (e.isComposing) return;
    if (e.key==="Enter") {
      e.preventDefault();
      matches.querySelector("button")?.click();
    }
    if (e.key==="ArrowDown" || e.key==="ArrowUp") {
      e.preventDefault();
      (e.key==="ArrowDown"?matches.firstElementChild:matches.lastElementChild)?.focus();
    }
  };
  matches.onkeydown=e=>{
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key==="Backspace" || e.key.length===1 && e.key!==" ") {
      // Return to the search field to refine a keyboard-selected result.
      input.focus();
      return;
    }
    if (!["ArrowUp","ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const next=e.key==="ArrowDown"?e.target.nextElementSibling:e.target.previousElementSibling;
    (next || input).focus();
  };
  modal("Search workspace and catalog",input,scope,status,matches);
  choose(false);
}
