import {$, action, button, dialogSignal, dismiss, modal, node, problem} from "./ui.js";
import {parseRecipe, projectDocument} from "./project.js";
import {filename} from "./project-dialogs.js";
import {checkpoint} from "./checkpoint.js";
import {chooseFile} from "./autosave-file.js";
import {deleteCopy, listCopies, readCopy, writeCopy} from "./recovery-store.js";

const time = ms=>new Date(ms).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",second:"2-digit"});
const date = ms=>ms ? new Date(ms).toLocaleString() : "Date unavailable";
const label = "Autosave and recovery";
const issue = target=>target?.status.error || (target?.status.invalid ?
  "Check the current settings and the 2 MB project limit. Saving resumes after a valid edit." : "");

export function createSaving(state,snapshot,review,pendingEditors) {
  let disk,local,details,remembered,requested,edited=false;
  const lastDownload=()=>requested?"Workspace download requested at "+time(requested)+". Check Downloads. Later edits need a new copy.":"";
  let generation=0;
  const name = ()=>state.project.name || (state.project.demo?"Cycling":state.project.sources[0]?.name || "Workspace");
  const capture = (title=name())=>projectDocument({...state.project,name:title},state.catalog,snapshot()).json;
  const active = ()=>!!(disk || local || remembered);

  let pendingCount=0;
  function pendingNotice(){
    const edits=pendingEditors();
    if (!edits.length) return [];
    const section=node("section",null,"pendingEdits");
    section.append(node("strong","Only in this tab"),
      node("p","Downloads, autosave and browser copies exclude these edits. Return to each editor and save or apply your changes before closing."));
    for (const {label,open} of edits) {
      section.append(button(label,()=>{dismiss();open();}));
    }
    return [section];
  }

  function draftChanged(){
    if (pendingCount!==pendingEditors().length) update();
  }

  function description() {
    if (!active() && (window.localJobs || window.localNotebook)) return "Save edits to a file before closing this temporary window.";
    if (!active()) return "Save a project or turn on crash recovery to keep your work after closing this tab.";
    if (issue(local) || issue(disk) || issue(remembered)) return "Saving needs attention. Check Autosave and recovery before closing.";
    if (remembered && !disk && !local) return "Remembered in this browser. Use Home to manage or forget this workspace.";
    const location = disk && local ? "File autosave and crash recovery are on." :
      local ? "Crash recovery is on in this browser." : "File autosave is on.";
    return location+" Opening another project stops saving this one.";
  }

  function sessionLabel() {
    $("session").textContent=state.project.demo?"Cycling example · Synthetic":
      state.project.folder?"Local folder · Read only":active()?"Local inputs":"Session only";
  }

  function update() {
    const error=issue(local) || issue(disk) || issue(remembered);
    const busy=[disk,local,remembered].some(t=>t?.status.busy || t?.status.queued);
    const status=$("saveStatus");
    pendingCount=pendingEditors().length;
    status.hidden=!active() && !pendingCount;
    const text=error?"Save paused":pendingCount?"Review edits":busy?"Saving…":disk?"Autosave on":local?"Recovery on":"Remembered";
    status.firstElementChild.textContent=text;
    status.classList.toggle("saveError",!!error);
    status.classList.toggle("hasDrafts",!!pendingCount);
    const actionLabel=pendingCount && !active()?"Save project":remembered && !disk && !local?"Workspace preferences":label;
    const warning=pendingCount?"Only in this tab · "+pendingCount+(pendingCount===1?" unsaved draft":" unsaved drafts"):"";
    status.setAttribute("aria-label",actionLabel+" · "+(warning || text)+(warning && error?" · Save paused":""));
    status.title=warning?warning+". "+(error || "Review edits excluded from your project."):(error || description());
    const footer=$("localStatus");
    const lines=[],destinations=[];
    for (const [target,title] of [[disk,"File"],[local,"Recovery"],[remembered,"Workspace"]]) {
      if (!target) continue;
      const {time:saved,busy,queued}=target.status;
      const paused=issue(target);
      const current=!paused && !busy && !queued && saved;
      const suffix=paused?" paused":busy || queued?" saving…":current?" saved":" on";
      lines.push(title+suffix+(current?" "+time(saved):""));
      if (destinations.length) destinations.push(" · ");
      destinations.push(node("span",(target===remembered?"Browser":title)+suffix,paused?"saveError":""));
    }
    const query=$("queryStatus");
    const manual=requested?(edited?"Download again":"Download requested"):"This tab only";
    query.lastElementChild.replaceChildren(...(destinations.length?destinations:[manual]));
    query.title=active()?status.getAttribute("aria-label")+". "+lines.join(" · "):
      "Save project · "+(lastDownload() || "Download the workspace to keep SQL editor drafts after closing.");
    const message=[warning,...lines].filter(Boolean).join(" · ") || "Local session · Save your work before closing";
    if (footer.textContent!==message) footer.textContent=message;
    sessionLabel();
    footer.classList.toggle("saveError",!!error);
    if (details?.isConnected) renderStatus();
  }

  function changed(editing=false) {
    if (requested && !edited && editing===true) {
      edited=true;
      update();
    }
    if (pendingCount) draftChanged();
    remembered?.schedule(editing===true);
    disk?.schedule(editing===true);
    local?.schedule(editing===true);
  }
  function flush() {
    return Promise.all([local?.flush(),disk?.flush(),remembered?.flush()]);
  }

  function protect(meta=null) {
    const target=checkpoint({capture,delay:500,limit:2000,notify:update,write:async json=>{
      target.meta=await writeCopy(target.meta,json);
    }});
    target.meta=meta;
    local=target;
    $("recoveryOffer").hidden=true;
    if (meta) target.status.time=meta.savedAt;
    else target.flush();
    update();
  }

  function importNotice() {
    return (local && !local.status.error?" This starts a separate browser recovery copy.":"")+
      (disk?" File autosave stops.":"");
  }

  function disconnect({clear=false}={}) {
    generation++;
    // Capture synchronously before reset can clear the editor. In-flight
    // writes may finish against the old snapshot but never the next project.
    for (const target of [local,disk,remembered]) {
      if (clear && target!==remembered) target?.detach();
      else if (target) Promise.resolve(target.flush()).finally(target.detach);
    }
    local=disk=details=remembered=requested=null;
    $("recoveryOffer").hidden=true;
    update();
  }

  function activateFile(target,title) {
    state.project.name=title;
    $("recoveryOffer").hidden=true;
    disk=checkpoint({capture,write:target.write,stop:target.stop,notify:update,delay:5000,limit:15000});
    disk.target=target;
    disk.flush();
    local?.schedule();
    settings();
  }

  async function pick(existing,title) {
    const signal=dialogSignal();
    try {
      // Validate before invoking a picker that could create a new file.
      capture(title);
      const target=await chooseFile(filename(title+"-"+crypto.randomUUID().slice(0,6)),existing);
      if (!target || signal.aborted) return;
      if (!target.existing) return activateFile(target,title);
      modal("Replace project file?",node("h3",target.name,"projectName"),
        ...pendingNotice(),node("p","This replaces the selected project with your workspace, including SQL drafts, notebooks and applied changes. It will keep updating as you work."));
      action("Cancel",()=>settings(title));
      action("Replace and autosave",()=>activateFile(target,title),"accent");
    } catch (e) {
      if (!signal.aborted) problem(e);
    }
  }

  function renderStatus() {
    const saveNow=details.querySelector(".saveNow");
    if (saveNow) saveNow.hidden=!!disk?.status.error;
    for (const [kind,target] of [["browser",local],["file",disk],["remember",remembered]]) {
      const line=details.querySelector("."+kind+"State");
      if (!line) continue;
      const issueText=issue(target);
      const stamp=target?.status.time;
      const status=issueText?"Paused":target?.status.busy || target?.status.queued?"Saving…":!target?"Off":stamp?"Saved "+time(stamp):"On";
      line.textContent=status;
      line.classList.toggle("enabled",!!target && !issueText);
      line.classList.toggle("saveError",!!issueText);
      const warning=details.querySelector("."+kind+"Warning");
      warning.hidden=!issueText;
      warning.textContent=issueText+(target?.status.error && kind!=="remember" ?
        (kind==="file"?" Turn off autosave to choose another file.":" Turn off recovery before trying again."):"");
    }
  }

  function settings(title=name()) {
    details=node("div",null,"savingSettings");
    function section(kind,heading,info,controls) {
      const row=node("section");
      const header=node("div",null,"savingHeading");
      const badge=node("span",null,kind+"State");
      badge.setAttribute("role","status");
      header.append(node("strong",heading),badge);
      const group=node("div",null,"savingActions");
      group.append(...controls);
      const warning=node("p",null,kind+"Warning saveError");
      row.append(header,node("p",info),warning,group);
      details.append(row);
    }

    const browserAction=local ? button("Turn off recovery",()=>{
      local.detach();
      local=null;
      update();
      settings(title);
    }) : button("Turn on recovery",()=>{
      state.project.name=title;
      protect();
      disk?.schedule();
      settings(title);
    },"enableSaving");
    if ((window.localJobs || window.localNotebook)) section("browser","Crash recovery","This window uses a temporary browser profile. Save edits to a file before closing.",[]);
    else section("browser","Crash recovery",local ?
      "Changes are kept in this browser. Turning recovery off leaves the last copy until you delete it." :
      "Resume even before your first save. This browser keeps a copy after you close the tab. You can delete it at any time.",
      [browserAction,button("Manage copies",()=>copies())]);

    const controls=[];
    let message;
    if (disk) {
      message="Autosave destination · "+disk.target.name+". File access ends when this project closes.";
      controls.push(button("Turn off autosave",()=>{
        disk.detach();
        disk=null;
        update();
        settings(title);
      }));
      if (!disk.status.error) controls.push(button("Save now",()=>disk.flush(),"saveNow"));
    } else if (typeof window.showSaveFilePicker==="function") {
      message="Save after five seconds of inactivity. Choose an unused filename. Replacing a file in the picker can erase it.";
      controls.push(button("Choose new file",()=>pick(false,title),"enableSaving"));
      if (typeof window.showOpenFilePicker==="function")
        controls.push(button("Use existing project",()=>pick(true,title)));
    } else {
      message="This browser cannot write directly to a project file. Use Save → Download project to keep a copy.";
    }
    section("file","File autosave",message,controls);
    if (remembered) section("remember","Remembered workspace",
      "This browser updates a separate copy. Manage it from Home.",[
        button("Workspace preferences",()=>remembered.settings())
      ]);
    const privacy=((window.localJobs || window.localNotebook)?"File autosave stores":remembered?"These options store":"Both options store")+
      " folder names, SQL drafts, notebooks, filters and applied changes in plain text. Results stay out. Reconnect source files when reopening."+
      ((window.localJobs || window.localNotebook)?"":" Other pages on this site can access browser copies.");
    details.append(node("p",privacy,"savingPrivacy"));
    modal(label,...pendingNotice(),details);
    renderStatus();
    action("Done",dismiss,"accent");
  }

  async function copies() {
    const list=node("div","Loading…","recoveryList");
    modal("Recovery copies",node("p","Review the project before opening it. Reconnect its original files if prompted. Deleting a copy leaves your files on disk untouched."),list);
    action("Back",()=>settings());
    const signal=dialogSignal();
    try {
      await local?.flush();
      if (signal.aborted) return;
      const entries=await listCopies();
      if (signal.aborted) return;
      list.replaceChildren();
      if (!entries.length) {
        list.textContent="No recovery copies in this browser.";
        $("recoveryOffer").hidden=true;
      }
      for (const item of entries) {
        const row=node("div",null,"copyRow");
        const heading=node("div");
        const current=item.id===local?.meta?.id;
        heading.append(node("strong",item.name),node("small",date(item.savedAt)+(current?" · This workspace":"")));
        const open=button("Review",async()=>{
          try {
            const {json,...meta}=await readCopy(item.id);
            if (signal.aborted) return;
            const spec=parseRecipe(json);
            if (!spec.workspace) throw Error("This copy has no workspace.");
            review(spec,meta);
          } catch (e) { if (!signal.aborted) problem(e); }
        });
        const remove=button("Delete",()=>{
          modal("Delete recovery copy?",node("h3",item.name,"projectName"),
            node("p","Saved "+date(item.savedAt)+". This cannot be undone."+(current?" Crash recovery will stop for this workspace.":"")));
          const confirm=dialogSignal();
          action("Cancel",copies);
          action("Delete copy",async()=>{
            await deleteCopy(item);
            if (item.id===local?.meta?.id) {
              local.detach();
              local=null;
              update();
            }
            if (!confirm.aborted) return copies();
          },"removeCopy");
        });
        row.append(heading);
        if (!current) row.append(open);
        row.append(remove);
        list.append(row);
      }
    } catch (e) {
      if (!signal.aborted) list.textContent=e.message;
    }
  }

  async function discover() {
    const initial=generation;
    try {
      const entries=await listCopies();
      if (initial!==generation || !entries.length || active()) return;
      $("recoveryOffer").querySelector("span").textContent=entries.length===1 ?
        "A recovery copy is available in this browser." : entries.length+" recovery copies are available in this browser.";
      $("recoveryOffer").hidden=false;
    } catch { /* Unavailable storage is only relevant when recovery is requested. */ }
  }

  $("saveStatus").onclick=()=>!active()?$("saveProject").click():remembered && !disk && !local?remembered.settings():settings();
  $("reviewCopies").onclick=copies;
  $("dismissOffer").onclick=()=>{ $("recoveryOffer").hidden=true; };
  // The full project model owns persisted state, not individual form fields.
  // Keep temporary edits inside dialogs out of the checkpoint stream.
  for (const event of ["input","change","click","drop","toggle","keydown"]) {
    document.addEventListener(event,e=>{
      if ((!active() && !requested) || e.target.closest?.("dialog,[data-tab-draft]")) return;
      if (event==="keydown" && !["Enter"," "].includes(e.key)) return;
      changed(event==="input" && e.target.matches("textarea,#notebookName"));
    },true);
  }
  $("dialog").addEventListener("close",changed);
  document.addEventListener("visibilitychange",()=>{if (document.hidden) flush();});
  return {sessionLabel,pendingNotice,draftChanged,changed,disconnect,settings,copies,description,discover,protect,importNotice,
    downloadRequested(){requested=Date.now();edited=false;update();},
    get lastDownload(){return lastDownload();},
    get remembered(){return remembered;},
    remember(target){remembered?.detach();remembered=target;update();},
    update,
    get recovering(){return !!local && !local.status.error;}};
}
