import {workflowOutcome} from "./workflow-outcome.js";
import {node,button} from "./dom.js";
import {duration,taskType,taskStatus} from "./job-graph.js";

const shortTime=new Intl.DateTimeFormat(undefined,{hour:"2-digit",minute:"2-digit",second:"2-digit"});
const labelOf=t=>["test","nativeTest"].includes(t.kind)?taskType(t)+" · "+t.name:t.name;
const keyOf=t=>t.taskId || t.kind+":"+t.name;

// Each column is one immutable attempt. Missing tasks are empty, never a pass.
// Use the stable task ID across renames and keep the recorded name on hover.
export function runMatrix(records,selected,selectedTask,runStatus,pick){
  const grid=node("div",null,"wfMatrix");
  const table=node("table");
  table.setAttribute("aria-label","Task runs");
  const runs=[...records].reverse();
  const labels=new Map();
  const columns=runs.map(run=>{
    const map=new Map(),counts=new Map();
    for(const task of run.tasks){
      const key=keyOf(task),ordinal=counts.get(key)||0;
      counts.set(key,ordinal+1);
      const id=JSON.stringify([key,ordinal]);
      map.set(id,task);
      labels.set(id,labelOf(task));
    }
    return map;
  });
  const head=table.createTHead().insertRow();
  head.append(node("th","Run duration"));
  const max=Math.max(...runs.map(r=>r.durationMs),1);
  function select(run,task,el){
    grid.querySelector("[aria-current]")?.removeAttribute("aria-current");
    el.setAttribute("aria-current","true");
    pick(run,task);
  }
  for(const run of runs){
    const cell=node("th");
    const sel=button("",()=>select(run,null,sel));
    const total=node("span",null,"wfTotal "+runStatus(run));
    total.style.height=8+Math.round(33*run.durationMs/max)+"px";
    sel.append(node("small",duration(run.durationMs)),total,node("span",shortTime.format(run.startedAt)),node("small","#"+run.id.slice(0,6)));
    sel.title=run.name+" · "+new Date(run.startedAt).toLocaleString()+" · "+runStatus(run);
    sel.setAttribute("aria-label",sel.title+" · "+duration(run.durationMs)+" · "+run.id);
    if(run===selected && !selectedTask) sel.setAttribute("aria-current","true");
    cell.append(sel);
    head.append(cell);
  }
  const body=table.createTBody();
  for(const [id,name] of labels){
    const tr=body.insertRow();
    const label=node("th",name);
    label.scope="row";
    tr.append(label);
    const largest=Math.max(1,...columns.map(c=>c.get(id)?.durationMs || 0));
    columns.forEach((map,i)=>{
      const td=tr.insertCell(),task=map.get(id),run=runs[i];
      if(!task){td.textContent="—";return;}
      const outcome=workflowOutcome(task);
      const el=button("",()=>select(run,task,el),outcome);
      const status=taskStatus(task);
      const bar=node("span",null,"wfDuration");
      bar.style.height=4+Math.round(19*task.durationMs/largest)+"px";
      const label=status.textContent;
      el.append(bar,status.firstChild,node("small",task.status==="skipped" || outcome==="canceled"?label:duration(task.durationMs)));
      el.title=labelOf(task)+" · "+label+(task.status==="skipped"?"":" · "+duration(task.durationMs))+" · "+new Date(run.startedAt).toLocaleString()+" · #"+run.id.slice(0,6);
      el.setAttribute("aria-label",el.title);
      if(run===selected && task===selectedTask) el.setAttribute("aria-current","true");
      td.append(el);
    });
  }
  grid.append(table);
  queueMicrotask(()=>{
    const active=grid.querySelector("[aria-current]");
    if(!active || selected===records[0]) grid.scrollLeft=grid.scrollWidth;
    else{
      const pinned=head.firstChild.offsetWidth;
      grid.scrollLeft+=active.getBoundingClientRect().left-grid.getBoundingClientRect().left-
        (grid.clientWidth+pinned-active.offsetWidth)/2;
    }
  });
  return grid;
}
