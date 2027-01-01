import {button,node} from "./dom.js";
import {jobGraph,taskType,truth} from "./job-graph.js";
import {disabledTasks,workflowOrder} from "./workflow-model.js";

// Expand from one task in a single direction. Do not sweep in siblings
// through a common parent or child. Visit disabled nodes without adding them.
export function related(job,id,upstream=false){
  const ordered=workflowOrder(job.tasks);
  const seen=new Set([id]);
  for(const task of upstream?ordered.reverse():ordered){
    if(upstream){
      if(seen.has(task.id)) for(const key of task.after) seen.add(key);
    }else if(task.after.some(key=>seen.has(key))) seen.add(task.id);
  }
  return job.tasks.filter(t=>t.id!==id && seen.has(t.id));
}

export function taskPicker(job,change){
  const off=disabledTasks(job);
  const tasks=job.tasks.map(t=>({...t,taskId:t.id,offLabel:t.disabled?"Disabled":null}));
  const enabled=tasks.filter(t=>!off.has(t.id)).map(t=>t.id);
  const history=[],cards=new Map();
  let selected=new Set(enabled),active=tasks.find(t=>selected.has(t.id)) || tasks[0];
  let graph=matchMedia("(min-width: 660px)").matches;
  const root=node("div",null,"wfPicker"),canvas=node("div");
  const count=node("strong"),focus=node("strong");
  count.setAttribute("role","status");
  const all=button("Select enabled",()=>update(new Set(enabled)));
  const none=button("Deselect all",()=>update(new Set()));
  const undo=button("Undo",()=>{
    ({selected,active}=history.pop());
    draw();
    if(undo.disabled) cards.get(active.id).focus();
  });
  const up=button("Add upstream",()=>expand(true));
  const down=button("Add downstream",()=>expand(false));
  const tools=node("div",null,"wfTools"),actions=node("div",null,"wfTools");
  const modes=node("div",null,"wfSwitch");
  for(const label of ["Graph","List"]){
    modes.append(button(label,()=>{graph=label==="Graph";draw();}));
  }
  tools.append(count,all,none,undo,modes);
  actions.append(focus,up,down);
  const note=node("p",null,"jobHint");
  root.append(tools,canvas,actions,note);

  function added(upstream){
    return related(job,active.id,upstream).filter(t=>!t.disabled && !selected.has(t.id));
  }
  function expand(upstream){
    update(new Set([...selected,...added(upstream).map(t=>t.id)]));
  }
  function toggle(t){
    const next=new Set(selected);
    if(!next.delete(t.id)) next.add(t.id);
    update(next,t);
  }
  function update(next,task=active){
    history.push({selected,active});
    if(history.length>64) history.shift();
    selected=next;
    active=task;
    const origin=document.activeElement;
    sync();
    if(origin?.disabled) cards.get(active.id).focus();
  }
  function sync(){
    const included=tasks.filter(t=>selected.has(t.id));
    for(const [key,card] of cards){
      card.setAttribute("aria-pressed",String(selected.has(key)));
      if(key===active.id) card.setAttribute("aria-current","true");
      else card.removeAttribute("aria-current");
    }
    count.textContent=selected.size+" of "+tasks.length+" selected";
    all.disabled=selected.size===enabled.length && enabled.every(id=>selected.has(id));
    none.disabled=!selected.size;
    undo.disabled=!history.length;
    focus.textContent=selected.has(active.id)?active.name:"Select a task to expand";
    up.disabled=!selected.has(active.id) || !added(true).length;
    down.disabled=!selected.has(active.id) || !added(false).length;
    const omitted=tasks.filter(t=>!selected.has(t.id) && included.some(i=>
      i.kind!=="condition" && i.branch?.taskId!==t.id && i.after.includes(t.id)));
    const overrides=included.filter(t=>t.disabled);
    note.textContent=overrides.length?"Disabled in the job, included once · "+overrides.map(t=>t.name).join(", ")+". ":
      tasks.some(t=>t.disabled)?"Select disabled tasks individually to run them once. ":"";
    note.textContent+=omitted.length?"Run if ignores unselected dependencies · "+omitted.map(t=>t.name).join(", ")+".":"";
    note.hidden=!note.textContent;
    change(included.map(t=>t.id));
  }
  function draw(){
    cards.clear();
    modes.firstChild.setAttribute("aria-pressed",String(graph));
    modes.lastChild.setAttribute("aria-pressed",String(!graph));
    if(graph){
      canvas.replaceChildren(jobGraph(tasks,active,toggle,{title:"Tasks for this run",decorate:(card,t)=>cards.set(t.id,card)}));
    }else{
      const list=node("div",null,"wfChoices");
      for(const task of tasks){
        const card=button(task.name,()=>toggle(task));
        const parents=tasks.filter(t=>task.after.includes(t.id)).map(t=>t.name);
        card.append(node("small",[taskType(task),task.offLabel,task.branch && truth(task.branch.outcome),
          parents.length?"After "+parents.join(", "):""].filter(Boolean).join(" · ")));
        card.setAttribute("aria-label",task.name);
        card.setAttribute("aria-description",card.lastChild.textContent);
        cards.set(task.id,card);
        list.append(card);
      }
      canvas.replaceChildren(list);
    }
    sync();
  }
  draw();
  return root;
}
