import {parameterLabel} from "./parameters.js";
import { readNotebookSource } from "./notebook-source.js";
import { maxProjectBytes } from "./project.js";
import {editorText} from "./chart-dashboard.js";
import { $, node, field, picker, button, select, textbox, modal, action, dismiss, problem, disclosure, download, dialogSignal } from "./ui.js";
import { objectName, equalName, notebookName, maxFolders, maxNotebooks, maxDrafts } from "./workspace.js";
import { captureSession, readSession, applyPosition } from "./session-tabs.js";
import { validateBoards } from "./dashboard-model.js";

const kinds=["Folder","Query","Notebook","Dashboard"];
const icons={Folder:"workspaceNav",Query:"newQuery",Notebook:"notebook",Dashboard:"dashboards",
  Pipeline:"pipeline",Job:"jobsNav","Import notebook":"notebook","Add data":"import"};
const icon=type=>$(icons[type]).querySelector("svg").cloneNode(true);
const label=item=>item.title??item.name;
const parent=item=>item.parent??item.folder??0;
const dirty=item=>item.sql!==item.original || item.querySchema!==item.originalQuerySchema ||
  JSON.stringify(item.parameters)!==JSON.stringify(item.originalParameters);
function saveBaseline(item) {
  item.original=item.sql;
  item.originalParameters=item.parameters;
  item.originalQuerySchema=item.querySchema;
}
const named=item=>item.folder!==undefined;
const sort=(a,b)=>label(a).localeCompare(label(b),undefined,{numeric:true});

// The workspace is an index over the real editor documents. Never synchronize
// a second copy of the SQL or look up a document by its display name.
export function workspaceObjects(state,{notebook,boards,showPanel,selectDraft,changed,positions,rememberPosition,closeQuery,
  validateWorkspace,workingChart,selectMatch,identity,versions,beforeDelete,checkpoint,historyOn,
  createJob,openJob,launchPipeline,importFiles,renderHome}) {
  const find=$("objectFind"), typeFilter=$("objectType"), tabs=$("openTabs");
  let current=0, folders=[], inactive=[], opened=[], expanded=new Set(), panel, deferredQuery;
  let favorites=new Set(),recent=[],savedLinks,scope="All";
  // Home also reaches unfinished queries and project jobs. Keep these links
  // session-only so they cannot displace saved documents in the project.
  let homeRecent=[];
  const jobStars=new Set();
  const jobs=()=>window.localJobs?[]:state.project.jobs?.workflows || [];
  let filesOpen=false, fileFolders=new Set();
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
  function restore(data,links,preserve=false) {
    folders=data?.folders || [];
    current=data?.current || 0;
    inactive=data?.notebooks || [];
    expanded=new Set(ancestors(current).map(f=>f.id));
    scope="All";
    if(!preserve){
      favorites=new Set();
      recent=[];
      homeRecent=[];
      jobStars.clear();
      savedLinks=links;
      filesOpen=false;
      fileFolders=new Set();
    }
    $("fileTree").replaceChildren();
    find.value=typeFilter.value="";
    opened=[];
    deferredQuery=undefined;
    panel=undefined;
    tabs.replaceChildren();
    $("objectRows").replaceChildren();
    $("folderTree").replaceChildren();
    $("objectPath").replaceChildren();
  }
  // Restore runs before the editor, notebook and dashboard load their items.
  // Resolve links once those real objects exist. Tab-only recents don't
  // introduce IDs or opt anyone into browser storage.
  function resolveLinks() {
    if (!savedLinks || !state.drafts.length) return;
    const byId=new Map(all().slice(1).flat().map(item=>[identity.id(item),item]));
    const items=ids=>ids.map(id=>byId.get(id)).filter(Boolean);
    favorites=new Set(items(savedLinks.favorites));
    recent=items(savedLinks.recent);
    homeRecent=recent.slice();
    savedLinks=undefined;
  }
  function bookmarks() {
    if (!identity.key) return;
    resolveLinks();
    const live=new Set(all().slice(1).flat());
    const ids=items=>[...items].filter(item=>live.has(item)).map(identity.id);
    if (favorites.size || recent.length) return {favorites:ids(favorites),recent:ids(recent)};
  }
  function remember(item,saved=true) {
    if (homeRecent[0]!==item) homeRecent=[item,...homeRecent.filter(other=>other!==item)].slice(0,20);
    if (saved && recent[0]!==item) recent=[item,...recent.filter(other=>other!==item)].slice(0,20);
  }
  function rememberJob(id) {
    // Editing or renaming a job replaces the object. Its ID stays stable.
    // On delete retire the old link even if that ID is used again later.
    const live=new Set(jobs().map(j=>j.id));
    for (const key of jobStars) if (!live.has(key)) jobStars.delete(key);
    homeRecent=homeRecent.filter(key=>typeof key!=="string" || live.has(key));
    if (live.has(id)) remember(id,false);
  }
  function star(item,home=false,job=false) {
    const stars=job?jobStars:favorites,key=job?item.id:item;
    const on=stars.has(key);
    const b=button(on?"★":"☆",()=>{
      const host=home?$("homePanel"):$("objectRows");
      const at=[...host.querySelectorAll(".object-star")].indexOf(b);
      if (on) stars.delete(key);
      else stars.add(key);
      if (!job && !on) {
        const first=!identity.key;
        try {identity.enable();validateWorkspace(w=>w);}
        catch (error) {
          stars.delete(key);
          if (first) identity.reset();
          return problem(error);
        }
      }
      if (!job) changed(true);
      if (home) renderHome();
      else renderRows();
      const next=host.querySelectorAll(".object-star");
      const fallback=home?$("homeFavorites"):$("objectScope").querySelector("[aria-pressed=true]");
      (next[at] || next[at-1] || fallback).focus();
    },"object-star");
    b.title=(on?"Remove from favorites":"Add to favorites")+" · "+label(item);
    b.setAttribute("aria-label",b.title);
    b.setAttribute("aria-pressed",String(on));
    if (job) b.setAttribute("aria-description","Job favorites last for this session.");
    return b;
  }
  function homeItems(scope) {
    resolveLinks();
    const items=new Map();
    for (const [type,docs] of Object.entries(documents()))
      for (const item of docs) items.set(item,{type,item});
    for (const item of jobs()) items.set(item.id,{type:"Job",item});
    const keys=scope==="Favorites"?[...favorites,...jobStars]:[...new Set([...homeRecent,...recent,
      ...state.drafts.filter(item=>!named(item) && dirty(item))])];
    const rows=[];
    for (const key of keys) {
      if (!items.has(key)) continue;
      const {type,item}=items.get(key);
      const job=type==="Job",draft=type==="Query" && !named(item);
      if (draft && !item.sql.trim() && !dirty(item)) continue;
      rows.push({type,name:label(item),draft,edited:type==="Query" && dirty(item),
        path:job?"Project":draft?opened.some(tab=>tab.item===item)?"Open tab":"Draft":path(parent(item)),
        open:()=>open(type,item),star:draft?null:star(item,true,job)});
      if (scope!=="Favorites" && rows.length===20) break;
    }
    return rows;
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
  function copyName(type,source) {
    const base=label(source).replace(/[/\\]/g," ").slice(0,74).trim();
    return suggested(type,current,(base || type)+" copy");
  }
  function importObject(type,source,override) {
    const name=objectName(override??copyName(type,source));
    if (!["Query","Notebook","Dashboard"].includes(type)) throw Error("Choose a query, notebook or dashboard.");
    check(type,current,name);
    // The history reader provides a validated source definition. Give every
    // object (including cells) an independent identity and keep tabs and
    // unsaved work untouched. Do not open a dashboard and run its queries.
    const item=structuredClone(source);
    delete item.exportSettings;
    item.folder=current;
    if (type==="Query") {
      if (state.drafts.length>=maxDrafts) throw Error("This workspace has reached its query limit.");
      item.title=name;
      saveBaseline(item);
    } else item.name=name;
    const organizer={current,folders,notebooks:inactive};
    const next={organizer};
    if (type==="Notebook") {
      if (books().length>=maxNotebooks) throw Error("This workspace already has 12 notebooks.");
      if (notebook.snapshot()) organizer.notebooks=[...inactive,item];
      else next.notebook=item;
    } else if (type==="Query") next.drafts=[...state.drafts,item];
    else {
      if (dashboards().length>=12) throw Error("This workspace already has 12 dashboards.");
      next.boards={active:state.boards?.active??0,items:[...dashboards(),item]};
      validateBoards(next.boards,state.catalog);
    }
    validateWorkspace(w=>({...w,...next,panel:"workspace"}));
    if (next.drafts) state.drafts=next.drafts;
    if (next.boards) state.boards=next.boards;
    if (next.notebook) notebook.restore(item);
    inactive=organizer.notebooks;
    dismiss();
    scope="All";
    find.value=typeFilter.value="";
    showPanel("workspace");
    rowButtons.get(item)?.focus();
    changed(true);
    checkpoint("Restored "+name+" as a copy");
    return item;
  }

  function open(type,item) {
    if (type==="Job") return openJob(item.id);
    if (type==="Folder") return browse(item.id);
    if (type==="Query") return selectDraft(state.drafts.indexOf(item));
    if (type==="Notebook") {
      const active=notebook.snapshot();
      if (active!==item) {
        inactive=inactive.filter(b=>b!==item);
        if (active) inactive.push(active);
        notebook.switchTo(item);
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
    open("Notebook",{name,folder:current,cells:[{type:notebook.language,source:""}],active:0});
    $("notebookName").select();
    changed(true);
    checkpoint("Created "+name);
  }
  function chooseBook(folder) {
    const file=picker(".ipynb,.sql");
    const formats=node("p","Choose a Jupyter notebook or Databricks SQL source with this first line");
    formats.append(node("br"),node("code","-- Databricks notebook source"));
    file.onchange=()=>{
      $("error").hidden=true;
      file.removeAttribute("aria-invalid");
    };
    modal("Import notebook",node("p",path(folder),"location"),field("Notebook file (.ipynb or .sql)",file),formats,
      node("p","Opens an editable copy without results. Nothing runs on import."));
    action("Cancel",dismiss);
    action("Import",async()=>{
      const signal=dialogSignal(), selected=file.files[0];
      try {
        if (!selected) throw Error("Choose a notebook file.");
        if (selected.size>maxProjectBytes) throw Error("Choose a notebook up to 2 MB.");
        const source=await selected.text();
        if (!signal.aborted && file.files[0]===selected) importBook(readNotebookSource(source,selected.name),folder);
      } catch (error) {
        if (signal.aborted || file.files[0]!==selected) return;
        file.setAttribute("aria-invalid","true");
        file.focus();
        throw error;
      }
    },"accent");
  }
  function importBook(source,folder) {
    if (books().length>=maxNotebooks) throw Error("This workspace already has 12 notebooks.");
    const name=suggested("Notebook",folder,source.name);
    const item={name,folder,cells:source.cells,active:0};
    // Check the resulting workspace, including the outgoing book, against
    // the project limits before changing a tab or losing a result.
    validateWorkspace(w=>({...w,notebook:item,organizer:{...w.organizer,current,folders,notebooks:books()}}));
    dismiss();
    open("Notebook",item);
    $("notebookName").select();
    changed(true);
    checkpoint("Imported "+name);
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
      changed(true);
      checkpoint(({Save:"Saved",Create:"Created",Duplicate:"Duplicated",Rename:"Renamed"})[verb]+" "+name);
    },"accent");
    input.onkeydown=e=>{
      if (e.key!=="Enter" || e.isComposing) return;
      // Creating a query moves focus to its textarea during this keydown.
      e.preventDefault();
      submit.click();
    };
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
        saveBaseline(source);
        for (const key of ["note","target","layer","name"]) delete source[key];
        dismiss();
        show("editor");
        $("sql").focus();
        return;
      }
      if (state.drafts.length>=maxDrafts) throw Error("This workspace has reached its query limit.");
      const sql=source?.sql || "";
      const copy={folder:id,title,sql,parameters:source?.parameters,querySchema:source?.querySchema};
      saveBaseline(copy);
      if (source?.viz && source.sql===source.original && source.querySchema===source.originalQuerySchema) copy.viz={...source.viz};
      state.drafts.push(copy);
      dismiss();
      open("Query",copy);
    });
  }
  function create(type) {
    if (type==="Import notebook") return chooseBook(current);
    if (type==="Add data") return importFiles();
    if (type==="Pipeline") return launchPipeline();
    if (type==="Job") return createJob();
    if (type==="Notebook") return newBook();
    if (type==="Query") return createQuery();
    if (type==="Dashboard") {
      if (!state.catalog.length) return showPanel("dashboard");
      return boards.create(state.selected);
    }
    if (type!=="Folder") return;
    nameDialog("Folder",current,"","Create",name=>{
      if (folders.length>=maxFolders) throw Error("This workspace already has 100 folders.");
      let id=1;
      while (folder(id)) id++;
      folders.push({name,parent:current,id});
      dismiss();
      if (panel!=="workspace" || !$("homePanel").hidden) showPanel("workspace");
      browse(id);
    });
  }
  function refresh() {
    dismiss();
    changed(true);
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
      const moved=id!==parent(item);
      if (type==="Folder") item.parent=id;
      else item.folder=id;
      choices();
      dismiss();
      browse(id,moved);
      checkpoint("Moved "+label(item));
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
      "Catalog tables and source files stay in place."+
      (type==="Folder"?"":historyOn()?" Version history will keep a copy of the saved definition.":
        " Version history is off. You can’t undo this here.")));
    action("Cancel",dismiss);
    const confirm=action("Delete",async()=>{
      const signal=dialogSignal();
      confirm.disabled=true;
      try {
        if (type!=="Folder" && !await beforeDelete(type,item)) return;
      } finally {confirm.disabled=false;}
      if (signal.aborted) return;
      opened=opened.filter(tab=>tab.item!==item);
      favorites.delete(item);
      recent=recent.filter(other=>other!==item);
      homeRecent=homeRecent.filter(other=>other!==item);
      if (type==="Folder") {
        if (current===item.id) current=item.parent;
        folders=folders.filter(f=>f!==item);
        expanded.delete(item.id);
      } else if (type==="Notebook") {
        notebook.closeTab(item);
        if (notebook.snapshot()===item) notebook.switchTo(inactive.shift());
        else inactive=inactive.filter(book=>book!==item);
      } else if (type==="Dashboard") {
        const active=dashboards()[state.boards.active];
        const items=dashboards().filter(board=>board!==item);
        boards.restore(items.length?{items,active:Math.max(0,items.indexOf(active))}:undefined);
      } else {
        const active=draft();
        closeQuery(item);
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
    const workflows=jobs().filter(j=>j.name.toLowerCase().includes(term)).sort(sort).map(item=>({type:"Job",item}));
    return [...matches(term),...drafts,...workflows].map(({type,item})=>{
      const unsaved=type==="Query" && !named(item);
      const b=button(label(item),()=>{
        dismiss();
        if (type==="Query" && panel==="editor" && item===draft() && $("homePanel").hidden && !document.querySelector(".workbench.building"))
          return $("sql").focus();
        if (type==="Folder") showPanel("workspace");
        open(type,item);
      });
      b.append(node("small",type==="Job"?"Job · Project":unsaved?"Query · Open tab":type+" · "+path(parent(item))));
      const exact=label(item).toLowerCase()===term;
      const rank=!term ? (tabs.has(item)?0:1) :
        exact ? (!unsaved && type!=="Job" && parent(item)===current?0:1) : 3;
      return {rank,button:b};
    });
  }
  // Only the saved query definition and notebook sources belong in search.
  // Resolve each hit against its document, never its title or tab position.
  function* sources() {
    for (const item of state.drafts.filter(named)) yield {
      type:"Query",name:label(item),path:path(parent(item)),text:item.original,
      compare:dirty(item),
      reveal(hit) {
        dismiss();
        if (!$("homePanel").hidden || panel!=="editor" || draft()!==item || document.querySelector(".workbench.building")) open("Query",item);
        if (dirty(item)) compare(hit);
        else selectMatch(hit);
      }
    };
    for (const item of books()) for (const [i,cell] of item.cells.entries()) yield {
      type:"Notebook",name:label(item),path:path(parent(item)),text:cell.source,cell:i+1,
      reveal(hit) {
        dismiss();
        if (!$("homePanel").hidden || panel!=="notebook" || notebook.snapshot()!==item) open("Notebook",item);
        notebook.reveal(cell,hit);
      }
    };
  }
  // A move also opens its destination. Ordinary browsing only updates position.
  function browse(id,moved=false) {
    current=id;
    scope="All";
    for (const f of ancestors(id)) expanded.add(f.id);
    find.value=typeFilter.value="";
    render();
    $("objectPath").querySelector("h2").focus({preventScroll:true});
    changed(moved);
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
  const rowButtons=new WeakMap();
  function row({item,type}) {
    const line=node("div",null,"object-row");
    const name=button("",()=>open(type,item),"object-open");
    rowButtons.set(item,name);
    name.append(icon(type),node("span",label(item)));
    if (dirty(item)) name.append(node("small","Edited"));
    const title=node("div");
    title.append(name);
    if (find.value.trim() || scope!=="All") title.append(node("small",path(parent(item))));
    const menu=node("div",null,"object-menu"), list=node("div",null,"popList");
    const more=button("⋯",null,"object-more");
    more.setAttribute("aria-label","Actions for "+label(item));
    more.setAttribute("aria-expanded","false");
    list.hidden=true;
    list.append(button("Rename",()=>rename(type,item)),button("Move",()=>move(type,item)));
    if (type==="Query") list.append(button("Duplicate",()=>createQuery(item,true)),
      button("Download saved SQL",()=>download(new Blob([item.original],{type:"text/plain"}),"query.sql")));
    if (type!=="Folder") list.append(button("View versions",()=>versions(type,item)));
    list.append(button("Delete",()=>remove(type,item),"remove"));
    menu.append(more,list);
    disclosure(more,list);
    line.append(title,node("span",type),type==="Folder"?node("span"):star(item),menu);
    return line;
  }
  function renderRows() {
    resolveLinks();
    for (const b of $("objectScope").children) b.setAttribute("aria-pressed",String(b.textContent===scope));
    const header=node("div",null,"object-row object-labels");
    header.append(node("span","Name"),node("span","Type"));
    const search=find.value.trim();
    const items=matches(search).filter(({type,item})=>{
      if (typeFilter.value && type!==typeFilter.value) return false;
      if (scope==="Favorites") return favorites.has(item);
      if (scope==="Recents") return recent.includes(item);
      return search || parent(item)===current;
    });
    if (scope==="Recents") items.sort((a,b)=>recent.indexOf(a.item)-recent.indexOf(b.item));
    const rows=$("objectRows");
    rows.replaceChildren(header,...items.map(row));
    if (!items.length) rows.append(node("p",search || typeFilter.value?"No matching items.":
      scope==="Favorites"?"Star a query, notebook or dashboard to find it here.":
      scope==="Recents"?"Open a saved query, notebook or dashboard to see it here.":
      "Use Create to add a folder, query, notebook or dashboard."));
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
  for (const type of Object.keys(icons)) {
    if (type==="Job" && window.localJobs) continue;
    const b=button(type,()=>create(type));
    if (type==="Job" || type==="Pipeline") {
      b.title="Create a "+type.toLowerCase()+" in this project";
      b.setAttribute("aria-description",b.title);
    }
    b.prepend(icon(type));
    $("objectKinds").append(b);
    if (kinds.includes(type)) typeFilter.add(new Option(type,type));
  }
  find.oninput=typeFilter.onchange=renderRows;
  $("versionHistory").onclick=()=>versions();
  for (const b of $("objectScope").children) b.onclick=()=>{
    scope=b.textContent;
    find.value=typeFilter.value="";
    renderRows();
  };
  disclosure($("createObject"),$("objectKinds"));
  $("newNotebook").onclick=newBook;
  $("nbImport").onclick=()=>chooseBook(parent(notebook.snapshot()));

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
  // The editor follows the active tab independently of the folder the
  // person is browsing in Workspace (the destination for new objects).
  const tree=$("fileTree"),toggle=$("toggleFiles");
  function renderFiles(type,active) {
    const editing=active && (type==="Query" || type==="Notebook");
    const available=!!(editing && (folders.length || books().length || dashboards().length || state.drafts.some(named)));
    const show=filesOpen && available;
    const [catalog,files]=$("sidebarTitle").querySelectorAll("h2");
    toggle.hidden=!available;
    toggle.textContent=show?"Catalog":"Files";
    toggle.title=show?"Show catalog":"Show workspace files";
    toggle.setAttribute("aria-expanded",String(show));
    $("sidebar").setAttribute("aria-label",show?"Workspace files":"Catalog");
    if (show) $("browse").textContent="Files · "+label(active);
    else if (!tree.hidden) $("browse").textContent=state.selected?"Catalog · "+state.selected:"Browse catalog";
    catalog.hidden=$("tree").hidden=$("sidebar").querySelector(".search").hidden=show;
    files.hidden=tree.hidden=!show;
    tree.replaceChildren();
    if (!show) return;
    const saved=type!=="Query" || named(active);
    if (saved) for (const f of ancestors(parent(active))) fileFolders.add(f.id);
    const items=matches("");
    function branch(id,depth) {
      for (const {type,item} of items) {
        if (parent(item)!==id) continue;
        const b=button("",()=>{
          if (type==="Folder") {
            if (!fileFolders.delete(item.id)) fileFolders.add(item.id);
            draw();
            tree.querySelector('[data-folder="'+item.id+'"]').focus({preventScroll:true});
          } else {
            $("browse").setAttribute("aria-expanded","false");
            if (item!==active) open(type,item);
            else (type==="Query"?$("sql"):$("nbCells").querySelector(".active")).focus();
          }
        },"file-link");
        b.style.paddingLeft=(6+Math.min(depth,6)*14)+"px";
        if (type==="Folder") {
          b.dataset.folder=item.id;
          b.setAttribute("aria-expanded",String(fileFolders.has(item.id)));
        } else if (item===active) b.setAttribute("aria-current","page");
        b.title=type+" · "+path(id)+" / "+label(item);
        b.setAttribute("aria-label",b.title);
        b.append(icon(type),node("span",label(item)));
        tree.append(b);
        if (type==="Folder" && fileFolders.has(item.id)) branch(item.id,depth+1);
      }
    }
    function draw() {
      tree.replaceChildren();
      if (!saved) tree.append(node("p","Save this query to add it here."));
      branch(0,0);
    }
    draw();
    requestAnimationFrame(()=>{
      const selected=tree.querySelector("[aria-current]");
      if (!selected) return;
      const offset=selected.getBoundingClientRect().top-tree.getBoundingClientRect().top;
      if (offset<0 || offset+selected.offsetHeight>tree.clientHeight) tree.scrollTop+=offset;
    });
  }
  toggle.onclick=()=>{filesOpen=!filesOpen;updateTabs();};
  // Arrow keys preview the focus target only. Native activation still
  // handles Enter and Space, and each close button remains tabbable.
  tabs.onkeydown=e=>{
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key==="Escape" && panel==="editor") {
      e.preventDefault();
      $("sql").focus();
      return;
    }
    if (!e.target.matches(".item-select")) return;
    const titles=[...tabs.querySelectorAll(".item-select")],i=titles.indexOf(e.target);
    const next={ArrowRight:(i+1)%titles.length,ArrowLeft:(i+titles.length-1)%titles.length,
      Home:0,End:titles.length-1}[e.key];
    if (!Number.isInteger(next)) return;
    e.preventDefault();
    titles[next].focus();
  };
  function focusTabs() {
    if (tabs.hidden) updateTabs(true);
    tabs.querySelector(".item-select[aria-pressed=true]")?.focus();
  }
  function updateTabs(showSingle=false) {
    const type={editor:"Query",notebook:"Notebook",dashboard:"Dashboard"}[panel];
    const active=type==="Query"?draft():type==="Notebook"?notebook.snapshot():
      type==="Dashboard"?dashboards()[state.boards?.active]:null;
    resolveLinks();
    if (active) remember(active,type!=="Query" || named(active));
    renderFiles(type,active);
    opened=opened.filter(tab=>tab.type!=="Dashboard" || dashboards().includes(tab.item));
    if (active && !opened.some(tab=>tab.item===active)) opened.push({type,item:active});
    tabs.hidden=!active || (!showSingle && opened.length===1 && !folders.length && !inactive.length && !state.drafts.some(named));
    if (tabs.hidden) return;
    if (type==="Dashboard") $("dashHead").before(tabs);
    else document.querySelector(".workspace > .bar").before(tabs);
    const counts=new Map();
    for (const {item} of opened) counts.set(label(item),(counts.get(label(item)) || 0)+1);
    tabs.replaceChildren(...opened.map(tab=>{
      const {type,item}=tab;
      const pair=node("div",null,"open-item");
      const b=button("",()=>{
        if (item!==active) open(type,item);
        else if (type==="Query") $("sql").focus();
      },"item-select");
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
    // The strip can move into a hidden panel during a document switch.
    // Equal widths before and after that move need not fire ResizeObserver.
    if (tabs.clientWidth) revealTab();
    else queueMicrotask(revealTab);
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
    $("queryStatus").hidden=!named(item) && !!item.note && !dirty(item);
    $("queryStatus").firstElementChild.hidden=named(item);
    if (named(item)) $("context").textContent=dirty(item)?
      "Working edits · Save query to replace the saved SQL.":"Saved SQL · "+path(item.folder)+(historyOn()?" · Version history on":"");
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
    saveBaseline(item);
    const chart=workingChart(item);
    if(chart) item.viz=chart;
    edit();
    changed(true);
    checkpoint("Saved "+item.title);
  };
  $("compareQuery").onclick=()=>compare();
  function compare(hit) {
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
      if (hit && lines===saved) {
        const sql=editorText(item.original);
        const mark=node("mark",sql.slice(hit.start,hit.end),"searchHit");
        mark.tabIndex=-1;
        pre.append(sql.slice(0,hit.start),mark,sql.slice(hit.end));
      } else if (start>=last) pre.textContent=lines.join("\n");
      else {
        if (start) pre.append(lines.slice(0,start).join("\n")+"\n");
        pre.append(node("mark",lines.slice(start,last).join("\n")));
        if (end) pre.append("\n"+lines.slice(last).join("\n"));
      }
      side.append(node("h3",heading),pre);
      if (item.originalQuerySchema || item.querySchema) {
        const schema=lines===saved?item.originalQuerySchema:item.querySchema;
        side.append(node("p","Query schema · "+(schema || "Qualified only")));
      }
      const definitions=lines===saved?item.originalParameters:item.parameters;
      if (definitions) side.append(node("p",definitions.map(p=>p.name+" · "+parameterLabel(p.type)).join(", ")));
      box.append(side);
    }
    modal("Compare · "+item.title,box,node("p",dirty(item)?
      "Restoring replaces your working edits. Your data and catalog views stay unchanged.":"Working SQL matches the saved query."));
    if (hit) {
      const target=box.querySelector(".searchHit");
      target.focus({preventScroll:true});
      target.scrollIntoView({block:"nearest",inline:"nearest"});
    }
    if (dirty(item)) action("Restore saved SQL",()=>{
      closeQuery(item);
      item.sql=item.original;
      item.parameters=item.originalParameters;
      item.querySchema=item.originalQuerySchema;
      dismiss();
      selectDraft(state.active);
      changed(true);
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
  function openSource({kind,target}){
    const [type,items]=kind==="query"?["Query",state.drafts.filter(d=>d.folder!==undefined)]:
      kind==="notebook"?["Notebook",books()]:["Dashboard",dashboards()];
    const item=items.find(doc=>identity.id(doc)===target);
    if(item) open(type,item);
  }
  return {openSource,snapshot,restore,show,search,sources,create,homeItems,rememberJob,edit,dirty,renameBook,newBook,updateTabs,focusTabs,session,resume,destination,
    folderPath:()=>path(current),copyName,importObject,bookmarks,validateCurrent:()=>validateWorkspace(w=>w)};
}
