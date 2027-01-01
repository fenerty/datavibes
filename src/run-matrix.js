import {workflowOutcome} from "./workflow-outcome.js";
import {node,button} from "./dom.js";
import {duration,taskType,taskStatus,retries,retryMark} from "./job-graph.js";

const shortTime=new Intl.DateTimeFormat(undefined,{hour:"2-digit",minute:"2-digit",second:"2-digit"});
const labelOf=t=>["test","nativeTest"].includes(t.kind)?taskType(t)+" · "+t.name:t.name;
const keyOf=t=>t.taskId || t.kind+":"+t.name;

export const matrixTime=new Intl.DateTimeFormat(undefined,{
  month:"short",day:"numeric",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",fractionalSecondDigits:3
});

// A task's elapsed time includes retry waits. The run clock is never a
// substitute for the first attempt, even for the first visible task.
export function taskTiming(task){
  if(task.status==="skipped" || task.attempts===0) return {start:"Did not run"};
  if(!task.taskId && workflowOutcome(task)==="canceled") return {start:"No task recorded"};
  const at=task.attemptLog?.[0].startedAt ?? task.startedAt;
  return {start:at===undefined?"Not recorded":matrixTime.format(at),elapsed:duration(task.durationMs)};
}

// One shared card per matrix. Keep the same information in each button's
// accessible name and in the inspector for users who tap a cell.
function matrixDetails(grid){
  const tip=node("div",null,"wfTiming");
  tip.popover="manual";
  tip.setAttribute("aria-hidden","true");
  if(tip.showPopover) grid.append(tip);
  let open;
  function hide(){
    open?.abort();
    open=undefined;
    if(tip.matches(":popover-open")) tip.hidePopover();
  }
  function present(el,name,summary,rows){
    hide();
    const box=el.getBoundingClientRect();
    const info=node("dl");
    for(const [key,value] of rows) info.append(node("dt",key),node("dd",value));
    tip.replaceChildren(node("strong",name),node("span",summary),info);
    // The stable scrollbar gutter is included in innerWidth on some browsers.
    const available=document.body.clientWidth;
    tip.style.maxWidth=available-16+"px";
    tip.showPopover();
    const {width,height}=tip.getBoundingClientRect();
    const x=box.left+(box.width-width)/2;
    const y=box.top>=height+8?box.top-height:box.bottom;
    tip.style.left=Math.max(8,Math.min(x,available-width-8))+"px";
    tip.style.top=Math.max(8,Math.min(y,innerHeight-height-8))+"px";
    open=new AbortController();
    const options={signal:open.signal,capture:true};
    // A queued scroll event may arrive after the cell is already in place.
    window.addEventListener("scroll",()=>{
      const now=el.getBoundingClientRect();
      if(now.x!==box.x || now.y!==box.y) hide();
    },options);
    for(const type of ["resize","pointerdown","blur"]) window.addEventListener(type,hide,options);
    window.addEventListener("keydown",e=>{if(e.key==="Escape") hide();},options);
  }
  return (el,run,task,status)=>{
    const name=task?labelOf(task):run.name;
    const summary=[status,task && retries(task),"#"+run.id.slice(0,6)].filter(Boolean).join(" · ");
    const {start,elapsed}=task?taskTiming(task):{start:matrixTime.format(run.startedAt),elapsed:duration(run.durationMs)};
    const rows=[[task?"Task start":"Run start",start]];
    if(elapsed) rows.push(["Duration",elapsed]);
    const text=[name,summary,...rows.map(row=>row.join(" · "))].join(" · ");
    el.setAttribute("aria-label",task?text:text+" · "+run.id);
    if(!tip.showPopover){
      el.title=text;
      return;
    }
    el.onpointerenter=e=>{if(e.pointerType==="mouse") present(el,name,summary,rows);};
    el.onpointerleave=hide;
    el.onfocus=()=>requestAnimationFrame(()=>{
      if(el===document.activeElement && el.matches(":focus-visible")) present(el,name,summary,rows);
    });
    el.onblur=hide;
    el.addEventListener("click",hide);
  };
}

// Each column is one run, including any automatic task retries. Missing tasks are empty, never a pass.
// Use the stable task ID across renames and keep the recorded name on hover.
export function runMatrix(records,selected,selectedTask,runStatus,pick){
  const grid=node("div",null,"wfMatrix");
  const details=matrixDetails(grid);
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
    pick(run,task,el);
  }
  for(const run of runs){
    const cell=node("th");
    const sel=button("",()=>select(run,null,sel));
    const total=node("span",null,"wfTotal "+runStatus(run));
    total.style.height=8+Math.round(33*run.durationMs/max)+"px";
    sel.append(node("small",duration(run.durationMs)),total,node("span",shortTime.format(run.startedAt)),node("small","#"+run.id.slice(0,6)));
    details(sel,run,null,runStatus(run));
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
      el.append(bar,status.firstChild,node("small",typeof task.decision==="boolean" || task.status==="skipped" || outcome==="canceled"?label:duration(task.durationMs)));
      if(retries(task)) el.append(retryMark(task));
      details(el,run,task,label);
      if(run===selected && task===selectedTask) el.setAttribute("aria-current","true");
      td.append(el);
    });
  }
  grid.append(table);
  // Sticky task names and run headers can otherwise cover a focused cell
  // when tabbing backwards or returning from the stacked inspector.
  grid.addEventListener("focusin",event=>{
    const cell=event.target.getBoundingClientRect();
    const corner=head.firstChild.getBoundingClientRect();
    const bounds=grid.getBoundingClientRect();
    if(cell.left<corner.right) grid.scrollLeft+=cell.left-corner.right;
    else if(cell.right>bounds.right) grid.scrollLeft+=cell.right-bounds.right;
    if(cell.top<corner.bottom && body.contains(event.target)) grid.scrollTop+=cell.top-corner.bottom;
  });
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
