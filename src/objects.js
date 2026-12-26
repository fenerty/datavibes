import { $, node, field, button, select, textbox, modal, action, dismiss, problem, disclosure, download } from "./ui.js";
import { objectName, equalName, notebookName, maxFolders, maxNotebooks, maxDrafts } from "./workspace.js";
import { captureSession, readSession, applyPosition } from "./session-tabs.js";

const kinds=["Folder","Query","Notebook","Dashboard"];
const icon=type=>$(["workspaceNav","newQuery","notebook","dashboards"][kinds.indexOf(type)]).querySelector("svg").cloneNode(true);
const label=item=>item.title??item.name;
const parent=item=>item.parent??item.folder??0;
const dirty=item=>item.sql!==item.original || JSON.stringify(item.parameters)!==JSON.stringify(item.originalParameters);
const named=item=>item.folder!==undefined;
const sort=(a,b)=>label(a).localeCompare(label(b),undefined,{numeric:true});

// The workspace is an index over the real editor documents. Never synchronize
// a second copy of the SQL or look up a document by its display name.
export function workspaceObjects(state,{notebook,boards,showPanel,selectDraft,changed,positions,rememberPosition,closeQuery,validateWorkspace}) {
  const find=$("objectFind"), typeFilter=$("objectType"), tabs=$("openTabs");
  let current=0, folders=[], inactive=[], opened=[], expanded=new Set(), panel, deferredQuery;
  const draft=()=>state.drafts[state.active];
  const books=()=>notebook.snapshot()?[notebook.snapshot(),...inactive]:[];
  const dashboards=()=>state.boards?.items || [];
  const documents=()=>({Query:state.drafts,Notebook:books(),Dashboard:dashboards()});
  const all=()=>[folders,state.drafts.filter(named),books(),dashboards()];
  const folder=id=>folders.find(f=>f.id===id);
  const group=type=>all()[kinds.indexOf(type)];
  function ancestors(id) {
    const list=[];
    while (id) {
      const next=folder(id);
      list.unshift(next);
      id=next.parent;
    }
    return list;
  }
  const path=id=>["Workspace",...ancestors(id).map(f=>f.name)].join(" / ");
  function snapshot() {
    if (panel==="workspace" || folders.length || inactive.length || state.drafts.some(named))
      return {current,folders,notebooks:inactive};
  }
  function restore(data) {
    folders=data?.folders || [];
    current=data?.current || 0;
    inactive=data?.notebooks || [];
    expanded=new Set(ancestors(current).map(f=>f.id));
    find.value=typeFilter.value="";
    opened=[];
    deferredQuery=undefined;
    panel=undefined;
    tabs.replaceChildren();
    $("objectRows").replaceChildren();
    $("folderTree").replaceChildren();
    $("objectPath").replaceChildren();
  }
  function session() {
    rememberPosition();
    return captureSession(documents(),opened,positions,notebook.session());
  }
  function resumeQuery(item) {
    const editor=$("sql");
    if (panel==="editor" && draft()===item && editor.value===item.sql && !document.querySelector(".workbench.building"))
      applyPosition(editor,positions.get(item));
  }
  function resume(data) {
    const saved=readSession(data,documents());
    if (!saved) return false;
    opened=saved.opened;
    updateTabs();
    notebook.resume(saved.notebooks);
    for (const {item,position} of saved.queries) {
      positions.set(item,position);
      if (item===draft()) {
        if (panel==="editor") resumeQuery(item);
        else deferredQuery=item;
      }
    }
    return true;
  }
  function taken(type,id,name,except) {
    return group(type).some(item=>item!==except && (type==="Dashboard" || parent(item)===id) && equalName(label(item),name));
  }
  function check(type,id,name,except) {
    if (taken(type,id,name,except))
      throw Error("A "+type.toLowerCase()+" with this name already exists "+(type==="Dashboard"?"in this project.":"in this folder."));
  }
  function suggested(type,id,base) {
    let name=base;
    for (let i=2;taken(type,id,name);i++) name=base.slice(0,74)+" "+i;
    return name;
  }

  function open(type,item) {
    if (type==="Folder") return browse(item.id);
    if (type==="Query") return selectDraft(state.drafts.indexOf(item));
    if (type==="Notebook") {
      const active=notebook.snapshot();
      if (active!==item) {
        inactive=inactive.filter(b=>b!==item);
        if (active) inactive.push(active);
        notebook.restore(item);
      }
      return showPanel("notebook");
    }
    if (dashboards()[state.boards.active]!==item)
      boards.restore({items:dashboards(),active:dashboards().indexOf(item)});
    showPanel("dashboard");
  }
  function newBook() {
    if (books().length>=maxNotebooks) return problem(Error("This workspace already has 12 notebooks."));
    const name=suggested("Notebook",current,"Untitled notebook");
    open("Notebook",{name,folder:current,cells:[{type:"sql",source:""}],active:0});
    $("notebookName").select();
    changed();
  }
  function importBook(source) {
    if (books().length>=maxNotebooks) throw Error("This workspace already has 12 notebooks.");
    const folder=parent(notebook.snapshot());
    const name=suggested("Notebook",folder,source.name);
    const item={name,folder,cells:source.cells,active:0};
    // Check the resulting workspace, including the outgoing book, against
    // the project limits before changing a tab or losing a result.
    validateWorkspace(w=>({...w,notebook:item,organizer:{...w.organizer,current,folders,notebooks:books()}}));
    dismiss();
    open("Notebook",item);
    $("notebookName").select();
    changed();
  }
  function renameBook(book,name) {
    check("Notebook",parent(book),name,book);
    book.name=name;
    updateTabs();
  }

  function nameDialog(type,id,initial,verb,save,except) {
    const input=textbox(initial);
    input.maxLength=80;
    const location=node("p",path(id),"location");
    modal(verb+" "+type.toLowerCase(),field("Name",input),location);
    const submit=action(verb,()=>{
      const name=type==="Notebook"?notebookName(input.value):objectName(input.value);
      check(type,id,name,except);
      save(name);
      changed();
    },"accent");
    input.onkeydown=e=>{if (e.key==="Enter" && !e.isComposing) submit.click();};
    input.select();
  }
  function createQuery(source,duplicate=false) {
    const id=duplicate?parent(source):current;
    const name=suggested("Query",id,duplicate?source.title.slice(0,74)+" copy":"Untitled query");
    nameDialog("Query",id,name,duplicate?"Duplicate":source?"Save":"Create",title=>{
      if (source && !duplicate) {
        // Promote the draft in place. Only Duplicate should retain another copy.
        source.title=title;
        source.folder=id;
        source.original=source.sql;
        source.originalParameters=source.parameters;
        for (const key of ["note","target","layer","name"]) delete source[key];
        dismiss();
        show("editor");
        $("sql").focus();
        return;
      }
      if (state.drafts.length>=maxDrafts) throw Error("This workspace has reached its query limit.");
      const sql=source?.sql || "";
      const copy={folder:id,title,sql,original:sql};
      if (source?.parameters) copy.originalParameters=copy.parameters=source.parameters;
      state.drafts.push(copy);
      dismiss();
      open("Query",copy);
    });
  }
  function create(type) {
    if (type==="Notebook") return newBook();
    if (type==="Query") return createQuery();
    if (type==="Dashboard") {
      if (!state.catalog.some(t=>t.layer==="gold")) {
        modal("Create dashboard",node("p","Save a Gold view in the SQL editor or Pipeline first. Then create a dashboard here."));
        return;
      }
      return boards.create(state.selected);
    }
    nameDialog("Folder",current,"","Create",name=>{
      if (folders.length>=maxFolders) throw Error("This workspace already has 100 folders.");
      let id=1;
      while (folder(id)) id++;
      folders.push({name,parent:current,id});
      dismiss();
      browse(id);
    });
  }
  function refresh() {
    dismiss();
    changed();
    render();
  }
  function rename(type,item) {
    nameDialog(type,parent(item),label(item),"Rename",name=>{
      if (type==="Query") item.title=name;
      else item.name=name;
      if (item===notebook.snapshot()) $("notebookName").value=name;
      if (type==="Query") choices();
      find.value="";
      dismiss();
      browse(parent(item));
    },item);
  }
  function destination(id=current,valid=folders) {
    const paths=valid.map(f=>[f.id,path(f.id)]).sort((a,b)=>a[1].localeCompare(b[1]));
    const dest=select([[0,"Workspace"],...paths],id);
    dest.title=path(id);
    dest.onchange=()=>dest.title=path(Number(dest.value));
    return dest;
  }
  function move(type,item) {
    const valid=folders.filter(f=>type!=="Folder" || !ancestors(f.id).includes(item));
    const dest=destination(parent(item),valid);
    modal("Move "+type.toLowerCase(),node("p",label(item)),field("Destination",dest));
    action("Move",()=>{
      const id=Number(dest.value);
      check(type,id,label(item),item);
      if (type==="Folder") item.parent=id;
      else item.folder=id;
      choices();
      dismiss();
      browse(id);
    },"accent");
  }
  function remove(type,item) {
    if (type==="Folder" && all().some(group=>group.some(other=>parent(other)===item.id))) {
      modal("Folder is not empty",node("p","Move or delete its contents before deleting this folder."));
      return;
    }
    modal("Delete "+type.toLowerCase()+"?",node("p","Delete “"+label(item)+"” from this workspace? "+
      (type==="Query"?"Both the saved SQL and working edits will be removed. ":"")+
      (item.exportSettings?"This also removes the saved dashboard export settings. ":"")+
      "Catalog tables and source files stay in place."));
    action("Cancel",dismiss);
    action("Delete",()=>{
      opened=opened.filter(tab=>tab.item!==item);
      if (type==="Folder") {
        if (current===item.id) current=item.parent;
        folders=folders.filter(f=>f!==item);
        expanded.delete(item.id);
      } else if (type==="Notebook") {
        if (notebook.snapshot()===item) notebook.restore(inactive.shift());
        else inactive=inactive.filter(book=>book!==item);
      } else if (type==="Dashboard") {
        const active=dashboards()[state.boards.active];
        const items=dashboards().filter(board=>board!==item);
        boards.restore(items.length?{items,active:Math.max(0,items.indexOf(active))}:undefined);
      } else {
        const active=draft();
        state.drafts=state.drafts.filter(d=>d!==item);
        if (active===item) {
          if (!state.drafts.length) state.drafts.push({title:"New query",sql:"",original:""});
          selectDraft(0);
          showPanel("workspace");
        } else {
          state.active=state.drafts.indexOf(active);
          choices();
        }
      }
      refresh();
    },"remove");
    $("actions").firstElementChild.focus();
  }

  function matches(text) {
    const query=text.trim().toLowerCase();
    return all().flatMap((items,i)=>items.filter(item=>label(item).toLowerCase().includes(query))
      .sort(sort).map(item=>({type:kinds[i],item})));
  }
  function search(term) {
    // Unnamed queries belong to the tab strip, never to a workspace folder.
    const tabs=new Set(opened.map(tab=>tab.item));
    const drafts=opened.filter(({type,item})=>type==="Query" && !named(item) &&
      label(item).toLowerCase().includes(term));
    return [...matches(term),...drafts].map(({type,item})=>{
      const unsaved=type==="Query" && !named(item);
      const b=button(label(item),()=>{
        dismiss();
        if (type==="Query" && panel==="editor" && item===draft() && !document.querySelector(".workbench.building"))
          return $("sql").focus();
        if (type==="Folder") showPanel("workspace");
        open(type,item);
      });
      b.append(node("small",unsaved?"Query · Open tab":type+" · "+path(parent(item))));
      const exact=label(item).toLowerCase()===term;
      const rank=!term ? (tabs.has(item)?0:1) :
        exact ? (!unsaved && parent(item)===current?0:1) : 3;
      return {rank,button:b};
    });
  }
  function browse(id) {
    current=id;
    for (const f of ancestors(id)) expanded.add(f.id);
    find.value=typeFilter.value="";
    render();
    $("objectPath").querySelector("h2").focus({preventScroll:true});
    changed();
  }
  function treeRow(root,id,depth) {
    const row=node("div",null,"folder-row");
    row.style.paddingLeft=Math.min(depth,6)*14+"px";
    const children=folders.filter(f=>f.parent===id).sort(sort);
    const name=id?folder(id).name:"Workspace";
    if (id && children.length) {
      const toggle=button("",()=>{
        if (!expanded.delete(id)) expanded.add(id);
        renderTree();
        $("folderTree").querySelector('[data-id="'+id+'"]')?.focus();
      },"folder-toggle");
      toggle.dataset.id=id;
      toggle.setAttribute("aria-expanded",String(expanded.has(id)));
      toggle.setAttribute("aria-label","Toggle "+name);
      row.append(toggle);
    }
    const go=button("",()=>browse(id),"folder-open");
    go.append(icon("Folder"),node("span",name));
    go.title=path(id);
    if (id===current) go.setAttribute("aria-current","location");
    row.append(go);
    root.append(row);
    if (!id || expanded.has(id)) for (const f of children) treeRow(root,f.id,depth+1);
  }
  function renderTree() {
    $("folderTree").replaceChildren();
    treeRow($("folderTree"),0,0);
  }
  function row({item,type}) {
    const line=node("div",null,"object-row");
    const name=button("",()=>open(type,item),"object-open");
    name.append(icon(type),node("span",label(item)));
    if (dirty(item)) name.append(node("small","Edited"));
    const title=node("div");
    title.append(name);
    if (find.value.trim()) title.append(node("small",path(parent(item))));
    const menu=node("div",null,"object-menu"), list=node("div",null,"popList");
    const more=button("⋯",null,"object-more");
    more.setAttribute("aria-label","Actions for "+label(item));
    more.setAttribute("aria-expanded","false");
    list.hidden=true;
    list.append(button("Rename",()=>rename(type,item)),button("Move",()=>move(type,item)));
    if (type==="Query") list.append(button("Duplicate",()=>createQuery(item,true)),
      button("Download saved SQL",()=>download(new Blob([item.original],{type:"text/plain"}),"query.sql")));
    list.append(button("Delete",()=>remove(type,item),"remove"));
    menu.append(more,list);
    disclosure(more,list);
    line.append(title,node("span",type),menu);
    return line;
  }
  function renderRows() {
    const header=node("div",null,"object-row object-labels");
    header.append(node("span","Name"),node("span","Type"));
    const search=find.value.trim();
    const items=matches(search).filter(({type,item})=>(search || parent(item)===current) &&
      (!typeFilter.value || type===typeFilter.value));
    const rows=$("objectRows");
    rows.replaceChildren(header,...items.map(row));
    if (!items.length) rows.append(node("p",search || typeFilter.value?"No matching items.":"Use Create to add a folder, query, notebook or dashboard."));
  }
  function render() {
    renderTree();
    const chain=[{name:"Workspace",id:0},...ancestors(current)];
    $("objectPath").replaceChildren(...chain.map(({name,id})=>{
      if (id===current) {
        const title=node("h2",name);
        title.tabIndex=-1;
        return title;
      }
      const go=button(name,()=>browse(id));
      go.setAttribute("aria-label",name);
      return go;
    }));
    renderRows();
  }
  for (const type of kinds) {
    const b=button(type,()=>create(type));
    b.prepend(icon(type));
    $("objectKinds").append(b);
    typeFilter.add(new Option(type,type));
  }
  find.oninput=typeFilter.onchange=renderRows;
  disclosure($("createObject"),$("objectKinds"));
  $("newNotebook").onclick=newBook;

  function choices() {
    $("examples").replaceChildren(...state.drafts.map((d,i)=>
      new Option(d.folder?path(d.folder)+" / "+d.title:d.title,i)));
    $("examples").value=state.active;
  }
  function closeTab(tab,active) {
    if (tab.type==="Query") closeQuery(tab.item);
    if (tab.type==="Notebook") notebook.closeTab(tab.item);
    const index=opened.indexOf(tab);
    opened.splice(index,1);
    if (tab.item!==active) {
      updateTabs();
      (tabs.hidden?$("workspaceNav"):tabs.querySelector('[aria-pressed=true]')).focus();
      return;
    }
    const next=opened[Math.min(index,opened.length-1)];
    if (next) open(next.type,next.item);
    else showPanel("workspace");
  }
  function updateTabs() {
    const type={editor:"Query",notebook:"Notebook",dashboard:"Dashboard"}[panel];
    const active=type==="Query"?draft():type==="Notebook"?notebook.snapshot():
      type==="Dashboard"?dashboards()[state.boards?.active]:null;
    opened=opened.filter(tab=>tab.type!=="Dashboard" || dashboards().includes(tab.item));
    if (active && !opened.some(tab=>tab.item===active)) opened.push({type,item:active});
    tabs.hidden=!active || (opened.length===1 && !folders.length && !inactive.length && !state.drafts.some(named));
    if (tabs.hidden) return;
    if (type==="Dashboard") $("dashHead").before(tabs);
    else document.querySelector(".workspace > .bar").before(tabs);
    const counts=new Map();
    for (const {item} of opened) counts.set(label(item),(counts.get(label(item)) || 0)+1);
    tabs.replaceChildren(...opened.map(tab=>{
      const {type,item}=tab;
      const pair=node("div",null,"open-item");
      const b=button("",()=>{if (item!==active) open(type,item);},"item-select");
      const same=counts.get(label(item))>1;
      const caption=same?label(item)+" · "+(folder(parent(item))?.name || "Workspace"):label(item);
      b.title=same?type+" · "+path(parent(item))+" / "+label(item):label(item);
      b.setAttribute("aria-label",b.title+(dirty(item)?" · Edited":""));
      b.setAttribute("aria-pressed",String(item===active));
      b.append(icon(type),node("span",caption));
      if (dirty(item)) b.append(node("small","Edited"));
      const close=button("×",()=>closeTab(tab,active),"item-close");
      close.setAttribute("aria-label","Close "+b.title);
      pair.append(b,close);
      return pair;
    }));
    const add=button("+",()=>$("newQuery").click(),"add-query");
    add.setAttribute("aria-label","New SQL query");
    tabs.append(add);
    revealTab();
  }
  function revealTab() {
    const selected=tabs.querySelector('[aria-pressed=true]')?.parentElement;
    if (!selected || !tabs.clientWidth) return;
    const delta=selected.getBoundingClientRect().left-tabs.getBoundingClientRect().left;
    if (delta<0 || delta+selected.offsetWidth>tabs.clientWidth) tabs.scrollLeft+=delta;
  }
  new ResizeObserver(revealTab).observe(tabs);
  function edit() {
    const item=draft();
    if (!item) return;
    $("reset").hidden=named(item);
    $("compareQuery").hidden=!named(item);
    $("saveQuery").disabled=named(item) && !dirty(item);
    if (named(item)) $("context").textContent=dirty(item)?
      "Working edits · Save query to replace the saved SQL.":"Saved in "+path(item.folder)+" · Save project to keep a local copy.";
    const selected=tabs.querySelector('[aria-pressed=true]');
    if (selected && panel==="editor") {
      selected.setAttribute("aria-label",selected.title+(dirty(item)?" · Edited":""));
      const marker=selected.querySelector("small");
      if (dirty(item) && !marker) selected.append(node("small","Edited"));
      if (!dirty(item)) marker?.remove();
    }
  }
  $("saveQuery").onclick=()=>{
    const item=draft();
    if (!named(item)) return createQuery(item);
    item.original=item.sql;
    item.originalParameters=item.parameters;
    edit();
    changed();
  };
  $("compareQuery").onclick=()=>{
    const item=draft();
    const box=node("div",null,"sql-compare");
    const saved=item.original.split("\n"), working=item.sql.split("\n");
    // Highlight the changed span between the common leading and trailing lines.
    let start=0, end=0;
    const length=Math.min(saved.length,working.length);
    while (start<length && saved[start]===working[start]) start++;
    while (end<length-start && saved.at(-end-1)===working.at(-end-1)) end++;
    for (const [heading,lines] of [["Saved SQL",saved],["Working SQL",working]]) {
      const side=node("div");
      const pre=node("pre",null,"readout");
      const last=lines.length-end;
      if (start>=last) pre.textContent=lines.join("\n");
      else {
        if (start) pre.append(lines.slice(0,start).join("\n")+"\n");
        pre.append(node("mark",lines.slice(start,last).join("\n")));
        if (end) pre.append("\n"+lines.slice(last).join("\n"));
      }
      side.append(node("h3",heading),pre);
      const definitions=lines===saved?item.originalParameters:item.parameters;
      if (definitions) side.append(node("p",definitions.map(p=>p.name+" · "+p.type).join(", ")));
      box.append(side);
    }
    modal("Compare · "+item.title,box,node("p",dirty(item)?
      "Restoring replaces your working edits. Your data and catalog views stay unchanged.":"Working SQL matches the saved query."));
    if (dirty(item)) action("Restore saved SQL",()=>{
      item.sql=item.original;
      item.parameters=item.originalParameters;
      dismiss();
      selectDraft(state.active);
      changed();
    },"accent");
  };
  function show(name) {
    if (panel==="notebook" && name!=="notebook") notebook.remember();
    panel=name;
    $("objectBrowser").hidden=name!=="workspace";
    if (name==="workspace") render();
    if (name==="editor") {
      choices();
      edit();
      // A hidden editor cannot scroll until showPanel has revealed it.
      if (deferredQuery) {
        const item=deferredQuery;
        deferredQuery=undefined;
        queueMicrotask(()=>resumeQuery(item));
      }
    }
    updateTabs();
  }
  return {snapshot,restore,show,search,edit,dirty,renameBook,newBook,importBook,updateTabs,session,resume,destination};
}
