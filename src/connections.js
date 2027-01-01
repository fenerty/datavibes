import {combinedFiles, inputFormat, inputExtensions, formatLabel} from "./input-options.js";
import { $, action, button, dialogSignal, modal, node, picker, problem } from "./ui.js";
import { folderPicker, listFiles } from "./folder-picker.js";
import { sameSelection } from "./refresh-snapshot.js";
import { sourceKey, sourceLayer } from "./schemas.js";

// A path under a shared domain cannot isolate IndexedDB or file capabilities.
export const isolated=window.top===window && !(window.localJobs || window.localNotebook) && [
  "https://datavibes.apf.fyi","http://datavibes.localhost:41731"
].includes(location.origin);
const reusable=isolated && typeof window.showOpenFilePicker==="function";
const read={mode:"read"};

// Only bronze may use the original short key. Keeping it stable avoids
// prompting again on unchanged folders, including after a project upgrade.
const linkId=source=>sourceLayer(source)==="bronze"?source.name:sourceKey(source);

export async function manifestKey(sources) {
  const manifests=sources.filter(s=>s.pattern).map(s=>[linkId(s),s.manifest.map(f=>[f.name,f.hash])]);
  const bytes=new TextEncoder().encode(JSON.stringify(manifests));
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}

// A link belongs to the File reviewed for this specific source. Replacing an
// input or switching directories cannot grant authority over the new one.
export function bindings(project,links) {
  if (!isolated || !links || project.demo) return null;
  const folder=project.folder?.handle===links.folder?links.folder:null;
  const files=[];
  const byTable=new Map(links.files.map(t=>[sourceKey(t),t]));
  for (const source of project.sources) {
    if (source.pattern || source.fileCount) continue;
    const link=byTable.get(sourceKey(source));
    if (link && sameSelection(source.file,link.file)) files.push({layer:source.layer,name:source.name,
      handle:link.handle,size:source.file.size,lastModified:source.file.lastModified});
  }
  if (!folder && !files.length) return null;
  return {folder,files,...(folder?{fingerprint:project.folder.fingerprint}:{})};
}
async function pickFile(format) {
  const [handle]=await window.showOpenFilePicker({multiple:false,types:[{
    description:formatLabel(format),accept:{"application/octet-stream":inputExtensions(format).split(",")}
  }]});
  const file=await handle.getFile();
  if (!file.size || inputFormat(file.name)!==format) throw Error("Choose a nonempty "+formatLabel(format)+" file.");
  return {handle,file};
}
function failure(error) {
  if (error.name!=="AbortError") problem(error instanceof DOMException?Error("Cannot read this source. Choose it again."):error);
}
export function connectionSettings(project,existing) {
  const box=node("div",null,"source-links");
  const enabled=node("input");
  enabled.id="rememberConnections";
  enabled.type="checkbox";
  enabled.checked=!!existing;
  const options=node("div",null,"link-options");
  const files=[];
  const linked=new Map(existing?.files.map(t=>[sourceKey(t),t]));
  const folder=project.folder?.handle || null;
  const available=!!folder || (reusable && project.sources.some(s=>!s.pattern && !s.fileCount));
  const label=node("label",null,"recent-check");
  label.append(enabled,"Remember data connections");
  enabled.disabled=!isolated || !available;
  if (enabled.disabled) enabled.checked=false;
  box.append(label,node("p",!isolated?
    "Choose sources again here. Persistent access needs the dedicated DataVibes site or local launcher.":
    !available?"This browser or selection requires reconnecting on each visit.":
    "Use read access to reconnect these sources. New files in a linked folder still go through review."),options);
  // Saving other preferences must never extend an existing grant to a new folder.
  const include=node("input");
  include.type="checkbox";
  include.checked=!existing || existing.folder===folder;
  if (folder && !include.checked) {
    const choice=node("label",null,"recent-check");
    choice.append(include,"Link folder · "+folder.name);
    options.append(choice);
  } else if (folder) options.append(node("div","Folder · "+folder.name,"link-source"));
  for (const source of project.sources) {
    if (source.pattern) continue;
    const {layer,name,file,format}=source, key=sourceKey(source);
    if (source.fileCount) {
      box.append(node("p",key+" · Choose all "+source.fileCount+" files together each time you open this combined table."));
      continue;
    }
    const old=linked.get(key);
    const entry={layer,name,file,handle:sameSelection(file,old?.file)?old.handle:undefined};
    files.push(entry);
    const row=node("div",null,"link-source");
    const link=button(entry.handle?"Linked":"Link file",async()=>{
      const signal=dialogSignal();
      entry.busy=true;
      link.disabled=true;
      try {
        const chosen=await pickFile(format);
        if (signal.aborted) return;
        const next=chosen.file;
        if (next.name!==file.name || next.size!==file.size || next.lastModified!==file.lastModified)
          throw Error("Choose the same, unmodified file as "+key+". Open a project to replace an input.");
        entry.handle=chosen.handle;
        link.textContent="Linked";
        link.disabled=true;
        $("error").hidden=true;
      } catch (error) {if (!signal.aborted) failure(error);}
      finally {entry.busy=false;link.disabled=!!entry.handle;}
    });
    link.disabled=!!entry.handle || !reusable;
    const desc=node("span",key+" · "+file.name);
    desc.id="link-"+linkId(source);
    link.setAttribute("aria-describedby",desc.id);
    row.append(desc,reusable?link:node("small","Choose again on open"));
    options.append(row);
  }
  enabled.onchange=()=>options.hidden=!enabled.checked;
  enabled.onchange();
  return {box,get(){
    if (!enabled.checked) return null;
    if (files.some(item=>item.busy)) throw Error("Wait for the file to finish loading.");
    const unlinked=files.find(item=>!item.handle);
    if (reusable && unlinked && !existing) {
      $("link-"+linkId(unlinked)).nextElementSibling.focus();
      throw Error("Link the file for "+sourceKey(unlinked)+" or turn off Remember data connections.");
    }
    return {folder:include.checked?folder:null,files:files.filter(t=>t.handle)};
  }};
}

// Permission prompts must originate in a user gesture. Inspection during
// startup only queries permissions. Never fall back to a similar filename.
export async function inspectConnections(spec,connections,signal) {
  const known=isolated?connections:null;
  const linked=new Map(known?.files.map(t=>[sourceKey(t),t]));
  const inputs=[];
  let directory;
  for (const input of spec.inputs) {
    if (input.pattern) {
      directory??={handle:known?.folder};
      continue;
    }
    const link=input.fileCount?undefined:linked.get(sourceKey(input));
    const row={input,handle:link?.handle,link};
    inputs.push(row);
    if (!link) continue;
    try {
      if (await link.handle.queryPermission(read)==="granted") {
        signal.throwIfAborted();
        row.file=await link.handle.getFile();
        row.changed=row.file.size!==link.size || row.file.lastModified!==link.lastModified;
        if (!row.file.size || inputFormat(row.file.name)!==input.format) row.file=null;
      } else row.prompt=true;
    } catch { row.file=null; }
    signal.throwIfAborted();
  }
  if (directory?.handle) {
    try {
      if (await directory.handle.queryPermission(read)==="granted") {
        directory.files=await listFiles(directory.handle,signal);
        directory.approved=known.fingerprint;
      } else directory.prompt=true;
    } catch {directory.files=null;}
    signal.throwIfAborted();
  }
  return {inputs,directory};
}

export function repairConnections(spec,selection,open,back,message) {
  const {inputs,directory}=selection;
  const box=node("div",null,"repair-connections");
  modal("Reconnect workspace",node("h3",spec.name,"projectName"),
    node("p",message || "Review your sources. Opening checks the saved views and leaves your queries and notebook cells idle."),box);
  const signal=dialogSignal();
  let choose;
  if (directory) {
    const previous=directory.handle;
    let grant;
    choose=folderPicker((files,binding)=>{
      directory.files=files;
      directory.approved=null;
      if (!files) {
        summary.textContent="Reconnect the folder to continue.";
        return;
      }
      grant?.remove();
      directory.handle=binding.handle;
      directory.name=binding.name;
      directory.prompt=false;
      summary.textContent="Selected folder · "+binding.name;
    });
    const summary=node("div",directory.files?"Connected · "+(directory.handle?.name || directory.name):"Reconnect the folder for "+spec.inputs.filter(t=>t.pattern).map(t=>sourceKey(t)+" · "+t.pattern).join(", "));
    box.append(summary,choose.root);
    if (directory.prompt) {
      grant=button("Allow folder access",async()=>{
        if (await choose.load(previous)) grant.remove();
      });
      box.append(grant);
    }
  }
  for (const row of inputs) {
    const {format,fileCount}=row.input;
    const group=node("div",null,"link-source");
    const label=node("span");
    label.id="input-"+linkId(row.input);
    if (fileCount) {
      // Keep the native selection visible when another input needs repair.
      const choose=row.picker??=picker(inputExtensions(format),true);
      const title=sourceKey(row.input)+" · Choose "+fileCount+" "+formatLabel(format)+" files together";
      const render=()=>label.textContent=title+(row.files?" · "+row.files.map(f=>f.name).join(", "):"");
      choose.setAttribute("aria-label",title);
      choose.onchange=()=>{
        row.files=null;
        try {
          row.files=combinedFiles(choose.files,format,fileCount);
          $("error").hidden=true;
        } catch (error) { problem(error); }
        render();
      };
      render();
      group.append(label,choose);
      box.append(group);
      continue;
    }
    const render=()=>label.textContent=sourceKey(row.input)+" · "+(row.file?
      (row.changed?"File changed · ":"")+row.file.name:"Choose a "+formatLabel(format)+" file");
    const set=(file,handle)=>{
      if (signal.aborted) return;
      row.review?.fields.remove();
      row.review=undefined;
      if (!file?.size || inputFormat(file.name)!==format) {
        row.file=null;
        render();
        return problem(Error("Choose a nonempty "+formatLabel(format)+" file."));
      }
      row.file=file;
      row.handle=handle;
      row.prompt=false;
      row.changed=!!row.link && (row.link.size!==file.size || row.link.lastModified!==file.lastModified);
      grant.remove();
      $("error").hidden=true;
      render();
    };
    async function load(select) {
      if (row.busy) return;
      row.busy=true;
      group.inert=true;
      try {
        const {file,handle}=await select();
        set(file,handle);
      } catch (error) {
        if (signal.aborted || error.name==="AbortError") return;
        row.review?.fields.remove();
        row.review=undefined;
        row.file=null;
        render();
        failure(error);
      } finally {
        row.busy=false;
        group.inert=false;
      }
    }
    const grant=button("Allow access",()=>load(async()=>{
      if (await row.handle.requestPermission(read)!=="granted") throw Error("Access was declined. Choose a file to continue.");
      return {file:await row.handle.getFile(),handle:row.handle};
    }));
    const once=picker(inputExtensions(format));
    once.onchange=()=>{if (once.files[0]) set(once.files[0],null);};
    group.append(label);
    if (row.prompt) group.append(grant);
    if (reusable && row.handle) group.append(button("Choose file",()=>load(()=>pickFile(format))));
    else group.append(once);
    for (const control of group.querySelectorAll("button,input")) control.setAttribute("aria-describedby",label.id);
    render();
    box.append(group);
    if (row.review) box.append(row.review.fields);
  }
  box.append(node("p","Opening updates this browser copy. Replacement links are kept only for previously remembered connections."));
  action("Back",back);
  action("Open workspace",()=>{
    if (choose?.busy) throw Error("Wait for the folder to finish loading.");
    if (inputs.some(row=>row.busy)) throw Error("Wait for the file to finish loading.");
    if (directory && !directory.files) {
      choose.root.querySelector("button").focus();
      throw Error("Reconnect the source folder first.");
    }
    const missing=inputs.find(row=>!row.file && !row.files);
    if (missing) {
      $("input-"+linkId(missing.input)).nextElementSibling.focus();
      throw Error("Reconnect "+sourceKey(missing.input)+" to open this workspace.");
    }
    return open();
  },"accent");
}
