import {button,node} from "./dom.js";
import {cellTitle,maxCellTitle} from "./workspace.js";

// Editing a label must not touch the source textarea, its undo stack or
// the execution state of the cell.
export function titleControls(cell,more,afterPress,commit,report) {
  const action=button("",edit),title=button("",edit,"nb-title");
  let input;
  function show() {
    if (input) {
      input.onblur=null;
      input.remove();
      input=null;
    }
    title.hidden=!cell.title;
    title.textContent=cell.title || "";
    title.title="Edit title · "+(cell.title || "");
    action.textContent=cell.title?"Edit title":"Add title";
  }
  function edit() {
    // Each edit owns a short-lived input and native undo stack.
    input=node("input",null,"nb-title-edit");
    input.maxLength=maxCellTitle;
    input.placeholder="Cell title";
    input.autocomplete="off";
    input.setAttribute("aria-label","Cell title");
    input.onkeydown=key;
    input.onblur=blur;
    title.hidden=true;
    input.value=cell.title || "";
    title.after(input);
    input.focus();
    input.select();
  }
  function save() {
    const value=input.value.trim()?cellTitle(input.value):undefined;
    if (cell.title!==value) commit(value);
  }
  function blur() {
    try {save();} catch (error) {report(error.message);}
    const previous=input;
    if (cell.title) show();
    else afterPress(()=>{if (input===previous && input!==document.activeElement) show();});
  }
  function key(e) {
    if (e.isComposing) return;
    const saving=(e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="s";
    if (e.key!=="Escape" && e.key!=="Enter" && !saving) return;
    if (!saving) e.preventDefault();
    if (e.key!=="Escape") {
      try {save();}
      catch (error) {
        e.preventDefault();
        e.stopPropagation();
        report(error.message);
        input.select();
        return;
      }
    }
    show();
    (cell.title?title:more).focus({preventScroll:true});
  }
  show();
  return {action,title};
}
