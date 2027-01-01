import { $, button, dialogSignal, node, picker, problem } from "./ui.js";
import {inputFormat} from "./input-options.js";
import { matchFiles } from "./folder-files.js";
import { sourceKey } from "./schemas.js";

// Get metadata only. No recursive traversal or writes. Only the matching
// subset is read into memory later, after the rules have been checked.
export async function listFiles(handle, signal) {
  const files=[];
  let entries=0;
  for await (const entry of handle.values()) {
    signal.throwIfAborted();
    if (++entries>10000) throw Error("Choose a folder with at most 10,000 entries.");
    if (entry.kind==="file" && inputFormat(entry.name) && !/^[.~]/.test(entry.name))
      files.push(await entry.getFile());
  }
  return files;
}

export function folderPicker(onPick) {
  const root=node("div",null,"folderPicker");
  const input=picker("",true);
  input.setAttribute("webkitdirectory","");
  input.hidden=true;
  const status=node("span","No folder selected");
  status.setAttribute("role","status");
  const native=typeof window.showDirectoryPicker==="function";
  const choose=button("Choose folder",()=>native?load():input.click());
  const fallback=button("Select once instead",()=>input.click(),"linkAction");
  fallback.hidden=true;
  const hint=node("small",native?"Read only · Access is used in this tab.":"Choose this folder again on each refresh.");
  root.append(input,choose,status,hint,fallback);
  let selection;
  function failed(error) {
    selection=undefined;
    input.value="";
    choose.textContent="Choose folder";
    status.textContent="No folder selected";
    onPick(null);
    problem(error instanceof DOMException?Error("Could not read this folder. Choose it again or select it once."):error);
    $("error").scrollIntoView({block:"center"});
  }
  function set(files,binding) {
    if (!files.some(f=>inputFormat(f.name))) throw Error("Choose a folder with CSV, TSV, JSON Lines or Parquet files at the top level.");
    selection={files,binding};
    choose.textContent="Change folder";
    status.textContent=binding.name;
    hint.textContent=binding.handle?"Read only · Choose this folder once when reopening.":"Choose this folder again on each refresh.";
    fallback.hidden=true;
    $("error").hidden=true;
    onPick(files,binding);
  }
  input.onchange=()=>{
    const first=input.files[0];
    if (!first) return;
    try {
      if (input.files.length>10000) throw Error("Choose a folder with at most 10,000 files.");
      const files=Array.from(input.files).filter(f=>f.webkitRelativePath.split("/").length===2);
      set(files,{name:first.webkitRelativePath.split("/")[0],handle:null});
    } catch(e) { failed(e); }
    finally { input.value=""; }
  };
  async function load(previous) {
    const signal=dialogSignal();
    const old=status.textContent;
    status.textContent="Reading folder…";
    choose.disabled=true;
    fallback.disabled=true;
    try {
      const options={mode:"read"};
      const handle=previous || await window.showDirectoryPicker(options);
      if (previous?.requestPermission && await previous.requestPermission(options)!=="granted")
        throw Error("Folder access expired. Choose the folder again.");
      const files=await listFiles(handle,signal);
      if (signal.aborted) return;
      set(files,{handle,name:handle.name});
      return true;
    } catch(e) {
      if (signal.aborted) return;
      if (e.name==="AbortError") status.textContent=old;
      else {
        fallback.hidden=false;
        failed(e);
      }
    } finally {
      choose.disabled=false;
      fallback.disabled=false;
    }
  }
  return {root,load,get busy(){return choose.disabled;},async rescan(){
    const {binding}=this.selection;
    return binding.handle?load(binding.handle):true;
  },get selection(){
    if (choose.disabled) throw Error("Wait for the folder to finish loading.");
    if (!selection) throw Error("Choose the folder containing your exports.");
    return selection;
  }};
}

export function matchSummary(files,rules) {
  const groups=matchFiles(files,rules);
  return groups.map((group,i)=>{
    const details=node("details",null,"projectReview");
    const title=sourceKey(rules[i])+" · "+group.length+(group.length===1?" file":" files");
    details.append(node("summary",title),node("pre",group.map(f=>f.name).join("\n"),"readout"));
    return details;
  });
}
