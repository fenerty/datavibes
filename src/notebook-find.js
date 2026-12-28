import {node,button,modal,action,dismiss,textbox,$} from "./ui.js";
import {findInBook,replacements} from "./notebook-replace.js";
import {excerpt} from "./source-search.js";
import {editorText} from "./chart-dashboard.js";

function check(name) {
  const control=node("input");
  control.type="checkbox";
  control.setAttribute("aria-label",name);
  return control;
}

export function findDialog(book,selection,reveal,apply,origin) {
  const root=node("div",null,"nbFind");
  const find=textbox(selection),replacement=textbox("");
  find.maxLength=500;
  replacement.maxLength=16000;
  find.placeholder="Find in notebook";
  find.setAttribute("aria-label","Find");
  replacement.placeholder="Replace with";
  replacement.setAttribute("aria-label","Replace with");
  const sensitive=check("Match case"),matchCase=node("label");
  matchCase.append(sensitive,"Match case");
  const tools=node("div",null,"findTools"),bar=node("div",null,"findBar");
  const previous=button("↑",()=>move(-1)),next=button("↓",()=>move(1));
  previous.setAttribute("aria-label","Previous match");
  next.setAttribute("aria-label","Next match");
  const toggle=button("Replace",()=>{
    replacement.hidden=!replacement.hidden;
    toggle.setAttribute("aria-expanded",String(!replacement.hidden));
    paint();
    (replacement.hidden?find:replacement).focus();
  });
  toggle.setAttribute("aria-expanded","false");
  const status=node("small"),list=node("div",null,"findRows");
  status.setAttribute("role","status");
  replacement.hidden=true;
  const selectAll=button("Select all",()=>{
    for (const hit of hits) selected.add(hit);
    update();
    replacement.focus();
  });
  tools.append(toggle,matchCase,selectAll,status);
  bar.append(find,previous,next);
  root.append(bar,tools,replacement,list);

  modal("Find and replace",root);
  action("Close",dismiss);
  const jump=action("Open match",()=>visit(hits[active]));
  const single=action("Replace current",()=>commit([hits[active]]));
  const batch=action("",()=>commit(hits.filter(hit=>selected.has(hit))),"accent");
  let hits=[],active=0,truncated=false,reviewAgain=false;
  const selected=new Set(),rows=[],groups=[];
  function visit(hit) {
    if (!hit || book.cells[hit.index]!==hit.cell || hit.cell.source!==hit.source) return;
    dismiss();
    // Textareas expose normalized line endings.
    const start=editorText(hit.source.slice(0,hit.start)).length;
    reveal(hit.cell,{start,end:start+hit.end-hit.start});
  }
  function commit(chosen) {
    if (truncated || !chosen.length || chosen.some(hit=>!selected.has(hit))) return;
    const edits=replacements(book,chosen,replacement.value);
    if (!edits.length) throw Error("These matches already have that text.");
    apply(book,edits);
  }
  function move(step) {
    if (!hits.length) return;
    active=(active+step+hits.length)%hits.length;
    update();
    rows[active].row.scrollIntoView({block:"nearest"});
  }
  function update() {
    $("error").hidden=true;
    const count=selected.size,review=!replacement.hidden;
    if (hits.length && count===hits.length) reviewAgain=false;
    selectAll.hidden=!review || truncated || !hits.length || !reviewAgain;
    const summary=hits.length?(active+1)+" of "+hits.length:"No matches";
    status.textContent=!find.value?"":truncated?"First 200 matches. Narrow your search to replace.":
      review && reviewAgain && !count && hits.length?"Search changed. Select matches again.":
      summary+(review && hits.length?" · "+count+" selected":"");
    previous.disabled=next.disabled=hits.length<2;
    jump.hidden=review;
    jump.disabled=!hits.length;
    single.hidden=batch.hidden=!review;
    single.disabled=truncated || !selected.has(hits[active]);
    batch.disabled=truncated || !count;
    batch.textContent="Replace "+count+(count===1?" match":" matches");
    for (const {control,items} of groups) {
      const n=items.filter(hit=>selected.has(hit)).length;
      control.checked=items.length===n;
      control.indeterminate=!!n && n<items.length;
    }
    for (const [i,{row,choice,preview,hit}] of rows.entries()) {
      row.classList.toggle("activeHit",i===active);
      choice.checked=selected.has(hit);
      preview.hidden=!review || !choice.checked || truncated;
      if (!preview.hidden) {
        preview.textContent=replacement.value || "Delete match";
        preview.classList.toggle("deletion",!replacement.value);
      }
    }
  }
  function paint() {
    const editable=!replacement.hidden && !truncated;
    rows.length=groups.length=0;
    list.replaceChildren();
    let group;
    for (const [i,hit] of hits.entries()) {
      const number=hit.index+1;
      const title="Cell "+number+" · "+({sql:"SQL",text:"Text",python:"Python"})[hit.type];
      if (!group || group.index!==hit.index) {
        const control=check("Include cell "+number);
        const items=[];
        group={index:hit.index,control,items};
        groups.push(group);
        const label=node("label",null,"findGroup");
        if (editable) label.append(control);
        label.append(title);
        list.append(label);
        control.onchange=()=>{
          for (const item of items) control.checked?selected.add(item):selected.delete(item);
          update();
        };
      }
      group.items.push(hit);
      const row=node("div",null,"findRow"),choice=check("Include match "+(i+1));
      choice.onchange=()=>{
        if (choice.checked) selected.add(hit);
        else selected.delete(hit);
        update();
      };
      const open=button("",()=>visit(hit));
      const preview=node("ins"),code=node("code");
      const {before,match,after}=excerpt(hit.source,hit);
      open.setAttribute("aria-label",title+" · Line "+hit.line+" · Match "+(i+1)+" · "+before+match+after);
      code.append(before,node("mark",match,"searchHit"),preview,after);
      open.append(node("small","Line "+hit.line),code);
      if (editable) row.append(choice);
      row.append(open);
      rows.push({row,choice,preview,hit});
      list.append(row);
    }
    update();
    if (hits.length) rows[active].row.scrollIntoView({block:"nearest"});
  }
  function search(initial=false) {
    const result=findInBook(book,find.value,sensitive.checked);
    // Never re-include a skipped cell or occurrence silently when the
    // search gets broader, narrower or passes through an empty term.
    if (selected.size<hits.length) reviewAgain=true;
    hits=result.matches;
    truncated=result.truncated;
    selected.clear();
    if (!reviewAgain) for (const hit of hits) selected.add(hit);
    active=0;
    if (initial===true && selection) {
      const index=hits.findIndex(hit=>hit.cell===origin.cell &&
        editorText(hit.source.slice(0,hit.start)).length===origin.start);
      if (index>=0) active=index;
    }
    paint();
    if (!active) list.scrollTop=0;
  }
  find.oninput=sensitive.onchange=search;
  replacement.oninput=update;
  find.onkeydown=replacement.onkeydown=e=>{
    if (e.key==="Enter" && !e.isComposing) {
      e.preventDefault();
      move(e.shiftKey?-1:1);
    }
  };
  search(true);
  find.focus();
  find.select();
}
