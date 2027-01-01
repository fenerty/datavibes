import { homePage } from "./home.js";
import { $, action, button, dialogSignal, dismiss, field, modal, node, problem, textbox } from "./ui.js";
import { projectDocument, parseRecipe, examples } from "./project.js";
import { projectName } from "./workspace.js";
import { checkpoint } from "./checkpoint.js";
import { reviewHeaders } from "./refresh-files.js";
import { bindings, connectionSettings, inspectConnections, repairConnections } from "./connections.js";
import { listRecent, loadRecent, saveRecent, forgetRecent } from "./recent-store.js";
import { sourceKey } from "./schemas.js";

function check(id,text,value) {
  const label=node("label",null,"recent-check");
  const box=node("input");
  box.type="checkbox";
  box.id=id;
  box.checked=value;
  label.append(box,text);
  return label;
}

export function recentWorkspaces(state,{objects,saving,form,snapshot,install,query}) {
  let generation=0;
  const active=()=>saving.remembered;
  const currentEntry=meta=>active()?.meta.id===meta.id && active().meta.revision===meta.revision;
  const title=()=>state.project.name || (state.project.demo?"Cycling":state.project.sources[0]?.name || "Workspace");
  const page=homePage({objects,form,settings,query,example:()=>{
    if (!$("homeBack").hidden || active()) return form.loadExample();
    install(examples(),{replace:true}).catch(problem);
  }});

  function capture(name,links,restoreTabs) {
    const {json}=projectDocument({...state.project,name},state.catalog,snapshot());
    const session=JSON.stringify(restoreTabs?objects.session():{});
    return {json,session,connections:bindings(state.project,links)};
  }
  // Each queue closes over only its own id, revision and source grants.
  function track(meta,links,restoreTabs,rebound=false) {
    const target=checkpoint({
      // Downloading a project under a different name must not rename this entry.
      capture:()=>capture(meta.name,linked(),restoreTabs),
      delay:400,limit:1800,notify:saving.update,
      // Simply viewing a second tab must not take over revision ownership.
      initial:rebound?undefined:capture(meta.name,links,restoreTabs),
      equal:(a,b)=>a?.json===b.json && a.session===b.session &&
        a.connections?.fingerprint===b.connections?.fingerprint &&
        a.connections?.files.length===b.connections?.files.length,
      write:async record=>{target.meta=await saveRecent(target.meta,record);}
    });
    function linked() {
      if (!links) return null;
      // Release handles when inputs are removed or replaced.
      const kept=bindings(state.project,links);
      const keys=new Set(kept?.files.map(sourceKey));
      links=kept?{folder:kept.folder,files:links.files.filter(link=>keys.has(sourceKey(link)))}:null;
      return links;
    }
    Object.assign(target,{meta,linked,restoreTabs,settings});
    target.status.time=meta.savedAt;
    saving.remember(target);
  }
  function attach({record,links,rebound}) {
    const layout=JSON.parse(record.session);
    const restoreTabs=Array.isArray(layout.tabs);
    if (restoreTabs) objects.resume(layout);
    track(record.meta,links,restoreTabs,rebound ||
      (links?.folder && record.connections?.fingerprint!==state.project.folder?.fingerprint));
  }
  function settings() {
    const current=active();
    const name=textbox(current?.meta.name || title());
    name.id="recentName";
    name.maxLength=80;
    const original=current?.meta.startup || false;
    const startup=check("resumeStartup","Open this workspace on startup",original);
    const tabs=check("rememberTabs","Restore tabs and cursor positions",current?.restoreTabs??true);
    const options=node("div",null,"recent-options");
    const connections=connectionSettings(state.project,current?.linked());
    options.append(tabs,startup);
    if (!state.project.demo && state.project.sources.length) options.append(connections.box);
    modal(current?"Workspace preferences":"Remember workspace",...saving.pendingNotice(),field("Workspace name",name),options,
      node("p","Keep a continuously updated copy in this browser, including SQL drafts, notes and applied changes. Anyone using this profile or pages on this origin can access it. No source rows or results are copied."),
      node("p","Use Save for a portable backup. File autosave stays separate. Home lets you forget a workspace."));
    const signal=dialogSignal();
    if (current?.status.error) problem(Error(current.status.error+" Download your edits before opening a newer copy from Home."));
    if (current) action("Forget workspace",()=>forget(current.meta),"remove");
    action("Cancel",dismiss);
    action(current?"Save preferences":"Remember",async()=>{
      const next=projectName(name.value);
      const links=connections.get();
      const restoreTabs=$("rememberTabs").checked;
      const start=$("resumeStartup").checked;
      await locked(async()=>{
        await current?.flush();
        if (signal.aborted) return;
        const record=capture(next,links,restoreTabs);
        const meta=await saveRecent(current?.meta??null,{...record,...(!current || original!==start?{startup:start}:{})});
        if (signal.aborted) return;
        state.project.name=next;
        track(meta,links,restoreTabs);
        dismiss();
        saving.changed();
        if (page.visible()) await home();
      }).catch(error=>{if (!signal.aborted) name.select();throw error;});
    },"accent");
    name.select();
  }

  // Prevent overlapping updates while the user commits settings or forgets.
  async function locked(fn) {
    const signal=dialogSignal();
    $("dialog").oncancel=event=>event.preventDefault();
    $("close").disabled=true;
    $("actions").inert=$("content").inert=true;
    try {await fn();}
    finally {
      $("actions").inert=$("content").inert=false;
      if (!signal.aborted) {
        $("close").disabled=false;
        $("dialog").oncancel=null;
      }
    }
  }

  function forget(meta,starting=false) {
    modal("Forget workspace?",node("h3",meta.name,"projectName"),
      node("p","Delete this browser’s remembered copy, tab positions and connection links. Open work stays in the tab. Disk files, browser permissions and separate recovery copies stay in place."));
    action("Cancel",()=>home(undefined,starting));
    action("Forget",()=>locked(async()=>{
      const current=currentEntry(meta)?active():null;
      await current?.flush();
      await forgetRecent(current?.meta || meta);
      if (active()?.meta.id===meta.id) saving.remember(null);
      await home(undefined,starting);
    }),"remove");
  }

  function switchTo(meta) {
    if (currentEntry(meta)) return page.resume();
    modal("Open workspace?",...saving.pendingNotice(),node("h3",meta.name,"projectName"),
      node("p","This replaces the current session after validation. Save any changes you need first. File autosave and recovery stop for the current project."));
    action("Back",()=>home());
    action("Open workspace",()=>open(meta),"accent");
  }

  async function home(entries,starting=page.visible() && $("homeBack").hidden && !active()) {
    const request=++generation;
    dismiss();
    page.show(starting,!!active());
    const list=$("recentList");
    list.replaceChildren(node("p","Loading…"));
    try {
      if (!entries) {
        await active()?.flush();
        entries=await listRecent();
      }
      if (request!==generation || !page.visible()) return;
      list.replaceChildren();
      if (!entries.length) list.append(node("p","Choose Project → Remember workspace to keep a project here on this device."));
      for (const entry of entries) {
        const row=node("div",null,"recent-row");
        const here=currentEntry(entry);
        const go=button("",()=>starting?open(entry,true):switchTo(entry),"recent-open");
        go.append(node("strong",entry.name),node("small",new Date(entry.savedAt).toLocaleString()));
        if (entry.startup) go.append(node("span","Startup","startup-tag"));
        if (here) go.append(node("span","Open"));
        const forgetButton=button("Forget",()=>forget(entry,starting),"forget-workspace");
        forgetButton.title="Forget "+entry.name;
        forgetButton.setAttribute("aria-label",forgetButton.title);
        row.append(go,forgetButton);
        list.append(row);
      }
    } catch (error) {
      if (request===generation && page.visible()) list.textContent=error.message;
    }
  }

  async function open(meta,starting=false) {
    modal("Opening workspace",node("h3",meta.name,"projectName"),node("p","Checking local connections…"));
    const signal=dialogSignal();
    try {
      const record=await loadRecent(meta);
      if (signal.aborted) return;
      const spec=parseRecipe(record.json);
      const sample=spec.sample?examples().sources:null;
      const selection=await inspectConnections(spec.sample?{inputs:[]}:spec,record.connections,signal);
      if (signal.aborted) return;
      const {directory,inputs}=selection;
      let rebound=false;
      const repair=message=>{
        rebound=true;
        repairConnections(spec,selection,connect,()=>home(undefined,starting),message);
      };
      async function connect() {
        const before=dialogSignal();
        const folder=directory?{name:directory.handle?.name || directory.name || "Local folder",handle:directory.handle}:null;
        const sources=spec.inputs.map(t=>{
          if (sample) return sample.find(s=>sourceKey(s)===sourceKey(t));
          if (t.pattern) return t;
          const item=inputs.find(r=>r.input===t);
          if (t.fileCount) return {...t,files:item.files};
          return {...t,file:item.file,renames:item.review?item.review.read():t.renames};
        });
        const links=record.connections?{
          folder:record.connections.folder?directory?.handle:null,
          files:inputs.filter(r=>r.handle && r.link)
            .map(r=>({layer:r.input.layer,name:r.input.name,file:r.file,handle:r.handle}))
        }:null;
        const folderPlan=directory?{files:directory.files,approved:directory.approved,confirm:"Open workspace"}:null;
        try {
          const ok=await install({name:spec.name,sources,schemas:spec.schemas,views:spec.views,annotations:spec.annotations,
            jobs:spec.jobs,demo:spec.sample,folder},{expected:spec.inputs,workspace:spec.workspace,
            replace:true,preview:false,reviewHeaders:true,folderPlan,remembered:{record,links,rebound}});
          if (!ok && !before.aborted) repair("Opening was cancelled. Your saved workspace is unchanged.");
        } catch (error) {
          if (before.aborted) return;
          const item=error.mismatch && inputs.find(r=>sourceKey(r.input)===sourceKey(error.mismatch));
          if (!item || item.input.fileCount) return repair(error.message);
          const review=reviewHeaders(item.input,error.mismatch.columns);
          item.review=review.read?review:undefined;
          repair(review.read?review.message:error.message+" "+review.message);
          review.fields.querySelector("select")?.focus();
        }
      }
      if (inputs.some(row=>!row.file || row.changed) || (directory && !directory.files)) repair();
      else await connect();
    } catch (error) {
      if (!signal.aborted) {
        problem(error);
        action("Home",()=>home(undefined,starting));
      }
    }
  }

  async function start() {
    const token=++generation;
    document.querySelector("main").inert=document.querySelector("header").inert=true;
    let entries;
    try {entries=await listRecent();}
    catch {entries=null;}
    finally {document.querySelector("main").inert=document.querySelector("header").inert=false;}
    if (token!==generation) return;
    const startup=entries?.find(m=>m.startup);
    await home(entries,true);
    if (startup && page.visible()) return open(startup,true);
  }
  $("homeNav").onclick=$("home").onclick=()=>home();
  if ((window.localJobs || window.localNotebook)) {
    $("home").hidden=true;
    const logo=node("div",null,"brand vibeType");
    logo.append(...$("home").childNodes);
    $("home").after(logo);
  }
  for (const event of ["select","selectionchange","scroll","keyup","pointerup"]) {
    document.addEventListener(event,e=>{
      if (active()?.restoreTabs && !$("dialog").open &&
          (e.target.closest?.("#editor,#notebookPanel,#openTabs") ||
          (event==="selectionchange" && document.activeElement?.matches("textarea")))) active().schedule();
    },true);
  }
  return {home,settings,start,attach,visible:page.visible,leave:page.leave,render:page.render,cancel:()=>generation++};
}
