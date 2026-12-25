import {$,action,dialogSignal,dismiss,field,modal,node,picker} from "./ui.js";
import {maxHistoryBytes,mergeRuns,readHistory} from "./job-model.js";

export function openHistory(state,refresh) {
  const input=picker(".json");
  modal("Open run history",field("Choose datavibes.runs.json",input),
    node("p","Review recorded runs from a local CLI project. History contains no executable tasks. Match the project before using links to current SQL and tables."));
  action("Review runs",async()=>{
    const signal=dialogSignal();
    const file=input.files[0];
    if (!file || file.size>maxHistoryBytes) throw Error("Choose a run history file up to 500 KB.");
    const content=await file.text();
    if (signal.aborted || input.files[0]!==file) return;
    let runs;
    try { runs=readHistory(JSON.parse(content)); }
    catch { throw Error("Invalid run history. Choose the datavibes.runs.json file from a local CLI project."); }
    if (!runs.length) throw Error("This history has no runs.");
    const old=state.project.jobs || {runs:[],checks:[]};
    const merged=mergeRuns(old.runs,runs);
    const ids=new Set(old.runs.map(r=>r.id));
    const added=merged.filter(r=>!ids.has(r.id)).length;
    if (!added) throw Error("No new runs fit in the recent history of this workspace.");
    const details=node("details",null,"projectReview");
    details.append(node("summary","Review recorded tasks"),node("pre",JSON.stringify(runs,null,2),"readout"));
    modal("Review run history",node("h3",file.name,"projectName"),
      node("p",added+" new "+(added===1?"run":"runs")+" · "+(old.runs.length+added-merged.length)+" older runs removed"),
      node("p","These records are unverified. Adding runs includes their names, times and dependencies in full project saves and recovery copies."),details);
    action("Cancel",dismiss);
    action("Add runs",()=>{
      state.project.jobs={...old,runs:merged};
      dismiss();
      refresh();
    },"accent");
  },"accent");
}
