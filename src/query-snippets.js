import {node,field,button,textbox,action,modal,dismiss,problem} from "./ui.js";
import {maxSnippets} from "./workspace.js";
import {expandSnippet,insertSnippet} from "./snippet-insert.js";

// Capture the intended edit before moving focus into the library. Creating
// or editing a definition never changes the SQL in the originating editor.
export function querySnippets(items,save,input) {
  const start=input.selectionStart,end=input.selectionEnd,sql=input.value;
  const seed=sql.slice(start,end);
  function library(selected) {
    const toolbar=node("div",null,"snippet-tools");
    const search=textbox("");
    search.type="search";
    search.placeholder="Search snippets";
    search.setAttribute("aria-label",search.placeholder);
    const create=button("Create snippet",()=>form());
    create.disabled=items.length>=maxSnippets;
    toolbar.append(search,create);
    const list=node("div",null,"snippet-list"),preview=node("pre",null,"readout snippet-preview");
    modal("Query snippets",toolbar,list,preview,
      node("p","Type a name in SQL and press Ctrl+Space for suggestions. Tab moves between placeholders."));
    action("Cancel",dismiss);
    const edit=action("Edit",()=>form(selected));
    const insert=action("Insert",()=>{
      if (!input.isConnected || input.value!==sql || input.disabled || input.readOnly)
        throw Error("Return to an editable SQL cell or query and try again.");
      if (sql.length-(end-start)+expandSnippet(selected.source).text.length>input.maxLength)
        throw Error("This snippet would exceed the editor’s "+input.maxLength.toLocaleString()+" character limit.");
      dismiss();
      if (!insertSnippet(input,start,end,selected.source))
        problem(Error("Could not insert the snippet. Check the selected SQL and try again."));
    },"accent");
    function draw() {
      const term=search.value.trim().toLowerCase();
      const shown=items.filter(s=>(s.name+" "+s.description).toLowerCase().includes(term));
      if (!shown.includes(selected)) selected=shown[0];
      edit.disabled=insert.disabled=!selected;
      preview.hidden=!selected;
      preview.textContent=selected?.source??"";
      list.replaceChildren();
      if (!shown.length) {
        list.append(node("p",items.length?"No matching snippets.":seed?"Create a snippet from the selected SQL.":"Save a SQL fragment to reuse in queries and notebook cells in this project."));
        return;
      }
      for (const item of shown) {
        const row=button("",()=>{
          selected=item;
          for (const b of list.children) b.setAttribute("aria-pressed",String(b===row));
          preview.textContent=item.source;
          preview.scrollTop=0;
        });
        row.setAttribute("aria-pressed",String(item===selected));
        row.append(node("strong",item.name),node("span",item.description));
        list.append(row);
      }
    }
    search.oninput=draw;
    draw();
    if (selected) list.querySelector('[aria-pressed=true]').scrollIntoView({block:"nearest"});
    (items.length?search:create).focus();
  }
  function form(item,draft=item) {
    const name=textbox(draft?.name??""),description=textbox(draft?.description??"");
    const source=node("textarea",null,"snippet-source");
    name.placeholder="e.g. weekly_total";
    description.maxLength=200;
    description.placeholder="Optional";
    source.value=draft?.source??seed;
    source.maxLength=16000;
    source.spellcheck=false;
    source.placeholder="SUM(${1:miles})";
    modal(item?"Edit query snippet":"Create query snippet",
      field("Replace",name),node("p","Type this name in SQL to find the snippet."),
      field("Description",description),field("Snippet",source),
      node("p","Use ${1:column} for a selected default. Tab visits numbered stops in order, with ${0} last. Snippets are saved with the full project."));
    const values=()=>({name:name.value,description:description.value,source:source.value});
    if (item) action("Delete",()=>{
      modal("Delete snippet?",node("p","Remove "+item.name+" from this project? Previously inserted SQL stays unchanged."));
      action("Cancel",()=>form(item,values()));
      action("Delete snippet",()=>{
        items=save(items.filter(s=>s!==item));
        library();
      },"remove");
    },"remove");
    action("Cancel",()=>library(item));
    action(item?"Save":"Create",()=>{
      const next=items.slice(),i=item?items.indexOf(item):items.length;
      next[i]={name:name.value.trim(),description:description.value.trim(),source:source.value};
      items=save(next);
      library(items[i]);
    },"accent");
    name.focus();
  }
  library();
}
