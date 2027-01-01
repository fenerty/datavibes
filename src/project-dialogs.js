import {rowLabel} from "./folder-rows.js";
import {combinedFiles, inputFormat, inputExtensions, formatLabel} from "./input-options.js";
import { $, action, button, dismiss, download, field, modal, node, picker, problem, select, textbox } from "./ui.js";
import { examples, maxProjectBytes, parseRecipe, projectDocument } from "./project.js";
import { projectName, hasPython } from "./workspace.js";
import { folderPicker, matchSummary } from "./folder-picker.js";
import {refreshFiles,reviewHeaders} from "./refresh-files.js";
import {sourceKey} from "./schemas.js";
import {taxiProject} from "./taxi-example.js";

const note = text=>node("p",text);
const count = (n,label,plural=label+"s")=>n+" "+(n===1?label:plural);
const stages=["Source","Prepare","Summarize"];
function inventory(spec) {
  const w=spec.workspace;
  const info=node("div",null,"projectInfo");
  const counts=[count(spec.inputs.length,"source"),count(spec.views.length,"view")];
  if (spec.schemas) counts.push(count(spec.schemas.length,"schema"));
  if (spec.annotations) counts.push(count(spec.annotations.length,"catalog annotation"));
  if (w) {
    const guided=w.others.length+Number(!!w.pipeline);
    if (guided) counts.push(count(guided,"guided pipeline"));
    const saved=w.drafts.filter(d=>d.folder!==undefined).length;
    if (w.organizer?.folders.length) counts.push(count(w.organizer.folders.length,"folder"));
    if (saved) counts.push(count(saved,"saved query","saved queries"));
    if (w.drafts.length>saved) counts.push(count(w.drafts.length-saved,"SQL draft"));
    if (w.snippets) counts.push(count(w.snippets.length,"SQL snippet"));
    if (w.notebook) {
      const books=[w.notebook,...(w.organizer?.notebooks || [])];
      if (books.length>1) counts.push(count(books.length,"notebook"));
      counts.push(count(books.reduce((n,b)=>n+b.cells.length,0),"notebook cell"));
    }
  }
  if (w?.boards) counts.push(count(w.boards.items.length,"dashboard"));
  const exports=w?.boards?.items.filter(b=>b.exportSettings).length;
  if (spec.jobs?.runs.length) counts.push(count(spec.jobs.runs.length,"job run"));
  if (spec.jobs?.workflows?.length) counts.push(count(spec.jobs.workflows.length,"saved job"));
  if (spec.jobs?.checks.length) counts.push(count(spec.jobs.checks.length,"SQL check"));
  if (exports) counts.push(count(exports,"saved export"));
  info.append(node("span",counts.join(" · ")));
  if (spec.jobs?.workflows?.length) info.append(note("Saved jobs stay idle when opening a project. Review tasks and source revisions before running them."));
  if (spec.jobs) info.append(note("Review job history and SQL checks before sharing. Checks run only when you choose Run now in Jobs."));
  if (spec.annotations) info.append(note("Descriptions, tags, and expectations are plain text. Review them before sharing."));
  if (hasPython(w)) info.append(note("Notebook Python is saved as plain text. Review it before sharing. Variables, results and approval stay out of the project."));
  if (w?.organizer) info.append(note("Folder names, saved queries and SQL drafts are plain text. Opening the project never runs saved queries or notebook cells."));
  else if (w?.notebook) info.append(note("Notebook SQL and notes are plain text. Opening the project never runs its cells."));
  if (w) {
    const step=w.pipeline?.steps[w.pipeline.index];
    const folder=w.organizer?.folders.find(f=>f.id===w.organizer.current);
    const where=w.panel==="workspace"?"Workspace"+(folder?" · "+folder.name:""):
      w.panel==="notebook"?"Notebook · "+w.notebook.name+" · Cell "+(w.notebook.active+1):
      w.panel==="jobs"?"Jobs":w.panel==="dashboard"?"Dashboard · "+w.boards.items[w.boards.active].name:
      w.panel==="pipeline" ? stages[w.pipeline.index]+(step.customSql!==null?" · Custom SQL":""):
      w.panel==="editor"?"SQL editor · "+w.drafts[w.active].title:({columns:"Overview",quality:"Quality",lineage:"Lineage",sample:"Sample data"})[w.panel]+" · "+w.selected;
    info.append(node("strong","Resume in "+where));
  } else info.append(node("strong","Definitions only · Version "+spec.version));
  if (exports) info.append(note("Saved export titles, selected group labels, and exact filter values are included in plain text. Keep this project private."));
  return info;
}

function review(json) {
  const details=node("details",null,"projectReview");
  details.append(node("summary","Review SQL and settings"),node("pre",json,"readout"));
  return details;
}

export function filename(name) {
  const base=name.replace(/[<>:"/\\|?*]/g,"_").replace(/[. ]+$/,"");
  return (base || "Workspace")+".datavibes.json";
}

export function projectDialogs(state,{install,reset,snapshot,otherPipelines,reopen,removePath,folder,saving,home,remember,checkpoint,openVersions}) {
  const replaceFiles=()=>refreshFiles(state.project,install,snapshot);
  function saveProject() {
    const opener=document.activeElement;
    const name=textbox(state.project.name || (state.project.demo?"Cycling":"Workspace"));
    name.maxLength=80;
    const kind=select([["workspace","Workspace and SQL drafts"],["recipe",state.project.annotations?.length?"Views, schemas, and catalog annotations":"Saved views and schemas only"]]);
    const content=node("div");
    const settings=button("Autosave and recovery",()=> {
      try { saving.settings(projectName(name.value)); } catch (e) { problem(e); }
    },"savingLink");
    modal("Save project",...saving.pendingNotice(),field("Project name",name),field("Include",kind),content,settings);
    function build() {
      return projectDocument({...state.project,name:projectName(name.value)},state.catalog,
        kind.value==="workspace"?snapshot():null);
    }
    const submit=action("Download project",()=>{
      const {json}=build();
      state.project.name=name.value.trim();
      download(json,filename(state.project.name));
      if (kind.value==="workspace") {
        saving.downloadRequested();
        checkpoint("Saved project");
      }
      saving.changed();
      // Edge may briefly report a collapsed selection when a pointer-initiated
      // download returns focus, even though typing still replaces the range.
      const range=opener instanceof HTMLTextAreaElement &&
        [opener.selectionStart,opener.selectionEnd,opener.selectionDirection];
      dismiss();
      if (range && document.activeElement===opener) opener.setSelectionRange(...range);
    },"accent");
    function refresh() {
      try {
        const {spec,json,omittedRuns}=build();
        content.replaceChildren(inventory(spec),
          ...(spec.workspace && saving.lastDownload?[note(saving.lastDownload)]:[]),
          ...(omittedRuns?[note("The oldest "+(omittedRuns===1?"run is":omittedRuns+" runs are")+" omitted from this copy to stay within 2 MB. All job definitions are included.")]:[]),
          note(spec.sample?"The cycling files reconnect automatically.":spec.inputs.some(t=>t.pattern)?
            "Includes filename patterns and matching rules. Reconnect the folder once on open. Any separate files still need individual selection.":spec.inputs.length?
            "Keep your files separately. Reconnect them or choose new exports next time.":"You can reopen this project without source files."),
          ...(state.snippets.length?[note(spec.workspace?
            "SQL snippets are included in plain text. Check them for private values.":
            "SQL snippets are excluded from this copy.")]:[]),
          note(spec.workspace?
            "This plain-text file includes pipelines, dashboard layouts, saved tasks and SQL editor drafts. Names, filters, and edits may reveal private information. Source files, results, and temporary selections are excluded.":
            "Includes table names, column types, and view SQL in plain text. Excludes workspace folders, saved queries, notebooks, dashboards, controls, drafts, source files, and results."),
          review(json));
        $("error").hidden=true;
        submit.disabled=false;
      } catch (e) {
        content.replaceChildren();
        problem(e);
        submit.disabled=true;
      }
    }
    name.oninput=kind.onchange=refresh;
    refresh();
    name.select();
  }

  function openTaxi() {
    // Only this built-in example supplies a link. Projects cannot specify one.
    const intro=node("div",null,"taxiStart");
    const guide=node("a","Get the two CSVs in the online guide ↗");
    guide.href="https://datavibes.apf.fyi/guide/#nyc-taxi";
    guide.target="_blank";
    guide.rel="noopener noreferrer";
    intro.append(note("Trace extra pickups in a January 2025 taxi join using a dashboard and SQL notebook."),
      node("strong","Opening replaces this session. Save your work first."),guide,
      node("small","Opens a new tab with links to NYC Open Data. Already have the extracts? Choose them below to work offline."));
    confirmOpen(parseRecipe(JSON.stringify(taxiProject())),null,intro);
  }
  function confirmOpen(spec,recovery=null,intro=null) {
    const rows=[];
    const mapping=node("div",null,"inputMapping");
    const rules=spec.inputs.filter(t=>t.pattern);
    const matches=node("div",null,"matchList");
    const directory=rules.length?folderPicker(files=>{
      matches.replaceChildren();
      if (files) matches.append(...matchSummary(files,rules));
    }):null;
    if (!spec.sample && spec.inputs.length) {
      mapping.append(node("h3",intro?"Connect local files":"Reconnect tables"));
      if (directory) {
        mapping.append(note("Choose one folder for these tables. Only matching files at the top level are read."),
          ...rules.map(t=>node("div",sourceKey(t)+" · "+t.pattern+" · "+rowLabel(t),"savedRule")),
          directory.root,matches);
      }
      if (!intro && spec.inputs.length>rules.length) mapping.append(note(spec.inputs.some(t=>t.fileCount)?
        "Choose all files for each combined table together. Column order can change. Names and types must match. Repeated rows are included.":
        "Choose a file for each table. Column order can change. If a header changed, match it when opening. Check files with identical columns carefully."));
      for (const t of spec.inputs.filter(t=>!t.pattern)) {
        const input=picker(inputExtensions(t.format),!!t.fileCount);
        const status=node("small",count(t.columns.length,"column")+" expected");
        const row=node("div",null,"mappingRow");
        const title=sourceKey(t);
        const label=field(title+" · "+(intro?t.name+".csv":formatLabel(t.format))+(t.fileCount?" · "+t.fileCount+" files":""),input);
        const schema=node("details",null,"projectReview");
        const mapped=new Map(t.renames);
        schema.append(node("summary","Expected columns"),node("pre",t.columns.map(([key,type])=>
          (mapped.has(key)?mapped.get(key)+" → ":"")+key+"  "+type).join("\n"),"readout"));
        if (t.renames) label.append(node("small","Saved mapping · "+t.renames.map(([k,v])=>v+" → "+k).join(", ")));
        row.append(label,status,schema);
        mapping.append(row);
        const item={t,input,row};
        input.onchange=()=>{
          const file=input.files[0];
          item.review?.fields.remove();
          item.review=undefined;
          row.classList.remove("mismatch");
          input.removeAttribute("aria-invalid");
          status.textContent=t.fileCount?input.files.length+" of "+t.fileCount+" files"+
            (input.files.length===t.fileCount?" · "+Array.from(input.files,f=>f.name).join(", "):""):
            file?"Selected · "+count(t.columns.length,"column")+" expected":"Choose a file";
          $("error").hidden=true;
        };
        rows.push(item);
      }
    }
    const label=spec.name || "Saved definitions";
    const details=intro?[intro,mapping,inventory(spec)]:[
      node("h3",label,"projectName"),inventory(spec),mapping,
      note(spec.sample?"Uses the built-in cycling files. Opening replaces this session.":
        "Opening replaces this session after the inputs and views pass validation.")
    ];
    modal(intro?label:"Review project",...saving.pendingNotice(),...details,
      note("Review the SQL first. Saved views and generated previews can run on open. Select Run yourself for unfinished drafts."),
      review(JSON.stringify(spec,null,2)));
    const resume=node("input");
    if (recovery) {
      resume.type="checkbox";
      const label=node("label",null,"check continueRecovery");
      label.append(resume,"Continue crash recovery for this copy in this browser");
      $("content").append(label);
    }
    function markInput(item,focus=item.input) {
      item.row.classList.add("mismatch");
      item.row.append($("error"));
      item.input.setAttribute("aria-invalid","true");
      focus.focus({preventScroll:true});
      requestAnimationFrame(()=>item.row.scrollIntoView({block:"center"}));
    }
    async function connect(preview) {
      $("actions").before($("error"));
      for (const {row,input} of rows) {
        row.classList.remove("mismatch");
        input.removeAttribute("aria-invalid");
      }
      const sample=spec.sample?examples().sources:[];
      if (directory && !await directory.rescan()) return;
      const selection=directory?.selection;
      const sources=spec.sample?spec.inputs.map(t=>sample.find(s=>sourceKey(s)===sourceKey(t))):spec.inputs.map(t=>{
        if (t.pattern) return t;
        const item=rows.find(row=>row.t===t);
        const {input}=item;
        if (t.fileCount) {
          try { return {...t,files:combinedFiles(input.files,t.format,t.fileCount)}; }
          catch (error) { markInput(item); throw error; }
        }
        const file=input.files[0];
        if (!file || !file.size || inputFormat(file.name)!==t.format) {
          markInput(item);
          throw Error("Choose a "+formatLabel(t.format)+" file for "+sourceKey(t)+".");
        }
        return {...t,file,renames:item.review?item.review.read():t.renames};
      });
      try {
        const folderPlan=selection && {files:selection.files,confirm:"Open project"};
        await install({name:spec.name,sources,schemas:spec.schemas,views:spec.views,annotations:spec.annotations,jobs:spec.jobs,demo:spec.sample,folder:selection?.binding},
          {replace:true,expected:spec.inputs,reviewHeaders:true,workspace:spec.workspace,preview,folderPlan,
            recovery:resume.checked?recovery:null});
      } catch(e) {
        const item=e.mismatch && rows.find(({t})=>sourceKey(t)===sourceKey(e.mismatch));
        if (item) {
          if (item.t.fileCount) { markInput(item); throw e; }
          const review=reviewHeaders(item.t,e.mismatch.columns);
          item.review?.fields.remove();
          item.review=review.read?review:undefined;
          if (review.read) {
            review.fields.onchange=()=>{
              if (item.row.contains($("error"))) $("error").hidden=true;
              item.row.classList.remove("mismatch");
              item.input.removeAttribute("aria-invalid");
            };
            item.row.append(review.fields);
          }
          markInput(item,review.fields.querySelector("select") || item.input);
          throw Error(review.read?review.message:e.message+" "+review.message);
        }
        const match=rows.find(({t})=>e.message.startsWith("Input changed for "+sourceKey(t)+":"));
        if (match) markInput(match);
        else requestAnimationFrame(()=>$("error").scrollIntoView({block:"center"}));
        throw e;
      }
    }
    if (spec.workspace) action("Open without preview",()=>connect(false));
    action("Open and run",()=>connect(true),"accent");
  }

  function openProject() {
    const input=picker(".json");
    modal("Open project",field("Choose a datavibes project",input),
      note("Open a trusted .datavibes.json file. You can review its contents and choose replacement files before switching projects."));
    action("Review project",async()=>{
      const file=input.files[0];
      if (!file || file.size>maxProjectBytes) throw Error("Choose a project up to 2 MB.");
      const text=await file.text();
      if (input.isConnected && input.files[0]===file) confirmOpen(parseRecipe(text));
    },"accent");
  }

  function loadExample() {
    modal("Replace this session?",...saving.pendingNotice(),note("This clears the current workspace, including folders, saved queries, notebooks, dashboards and drafts."));
    action("Load example",()=>install(examples(),{replace:true}),"accent");
  }

  function project() {
    modal("Project",node("h3",state.project.name || (state.project.demo?"Cycling example":"Local workspace"),"projectName"),
      note(saving.description()),...saving.pendingNotice());
    const menu=node("div",null,"menu");
    if (!(window.localJobs || window.localNotebook)) menu.append(button("Home",home),button(saving.remembered?"Workspace preferences":"Remember workspace",remember));
    menu.append(button("Save project",saveProject),button("Open project",openProject),
      button("Version history",()=>openVersions()),
      button("Autosave and recovery",()=>saving.settings()),...((window.localJobs || window.localNotebook)?[]:[button("Recovery copies",()=>saving.copies())]),
      button(state.project.folder?"Manage folder":"Connect folder",()=>folder()),
      ...(state.project.folder?[button("Refresh folder",()=>folder(true))]:[]),
      ...(!state.project.demo && state.project.sources.some(s=>!s.pattern)?[button("Refresh files",replaceFiles)]:[]),
      button("Load cycling example",loadExample),button("Clear workspace",()=>{
        modal("Clear workspace?",...saving.pendingNotice(),note((window.localJobs || window.localNotebook)?"Remove the current workspace and stop file autosave. Your saved files remain available.":"Remove the current workspace and all unsaved changes from this tab. Source files and project files stay on disk. Clear stops automatic saving. Forget remembered workspaces in Home and delete recovery copies separately."));
        action("Clear workspace",()=>{dismiss();reset();},"accent");
      }));
    $("content").append(menu);
    const others=otherPipelines();
    if (others.length) {
      const list=node("div",null,"pipelineList");
      others.forEach((name,i)=>list.append(button(name,()=>{dismiss();reopen(i);})));
      const remove=button("Remove path",()=>{
        const path=select([["","Choose a pipeline"],...others.map((name,i)=>[i,name])]);
        const chosen=node("strong",null,"projectName");
        chosen.hidden=true;
        modal("Remove path?",field("Other pipeline",path),chosen,
          note("This removes its visual steps and unsaved edits from this workspace. Saved views, dashboards and files stay intact."));
        action("Cancel",project);
        const confirm=action("Remove path",()=>{
          removePath(Number(path.value));
          saving.changed();
          project();
        });
        confirm.disabled=true;
        path.onchange=()=>{
          chosen.hidden=confirm.disabled=path.value==="";
          chosen.textContent=chosen.hidden?"":others[Number(path.value)];
        };
      },"stepLink");
      const header=node("div",null,"pipelineHeader");
      header.append(node("h3","Other pipelines"),remove);
      $("content").append(header,list);
    }
  }
  return {saveProject,openProject,openTaxi,project,loadExample,confirmOpen,replaceFiles};
}
