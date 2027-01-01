import {$,action,button,dismiss,field,modal,node,problem,select,textbox} from "./ui.js";
import {icon,jobGraph,status,truth,comparison} from "./job-graph.js";
import {cloneName,cloneTask,comparisonOperators,conditions,disabledTasks,inputName,maxWorkflowTasks,runIfParents,workflowInputs} from "./workflow-model.js";
import {parameterLabel,validateValue,validName} from "./parameters.js";
import {related,taskPicker} from "./workflow-picker.js";
import {dateRangeInputs} from "./parameter-bar.js";

export const kinds={query:"SQL query",condition:"If/else condition",notebook:"SQL notebook",sql:"Table scan",quality:"Quality checks",check:"SQL assertion",dashboard:"Dashboard"};
const hint=text=>node("p",text,"jobHint");
const group=(cls,...children)=>{
  const div=node("div",null,cls);
  div.append(...children);
  return div;
};
const nameBox=value=>{
  const input=textbox(value);
  input.maxLength=80;
  return input;
};
const match=(sources,task)=>sources.find(s=>s.kind===task?.kind && s.target===task.target);
const needsReview=(sources,t)=>t.kind!=="condition" && match(sources,t)?.revision!==t.revision;
const path=s=>[s.folder,s.name].filter(Boolean).join(" / ");
function code(source){
  const d=source.definition;
  if(source.kind==="notebook") return d.cells.map((c,i)=>c.type==="sql" && c.source.trim()?"-- Cell "+(i+1)+"\n"+c.source:"").filter(Boolean).join("\n\n");
  if(source.kind==="sql") return (source.sql?source.sql+"\n\n":"")+d.columns.map(([name,type])=>name+"   "+type).join("\n");
  return d.original || d.sql || JSON.stringify(d,null,2);
}
function reviewSource(source,heading){
  const detail=node("details",null,"wfSource");
  const text=node("pre",code(source),"readout");
  text.tabIndex=0;
  detail.append(node("summary",heading));
  if(source.kind==="query" && source.definition.originalQuerySchema)
    detail.append(hint("Query schema · "+source.definition.originalQuerySchema));
  detail.append(text);
  return detail;
}
export function editJobName(job,save){
  const name=nameBox(job.name);
  modal("Rename job",field("Job name",name));
  action("Cancel",dismiss);
  action("Rename",()=>{save({...job,name:name.value});dismiss();},"accent");
  name.select();
}
function reviewClone(job,task,save,stale){
  const name=nameBox(cloneName(job,task));
  const message=node("p","The clone uses the same source"+(task.after.length?" and dependencies":"")+" as ");
  message.append(node("strong",task.name),".");
  if(job.tasks.some(t=>t.after.includes(task.id)))
    message.append(" Downstream tasks stay connected to the original.");
  modal("Clone task",field("Cloned task name",name),message);
  if(task.bindings) message.append(" The copy shares the same job inputs until you change them in Task details.");
  if(task.disabled) message.append(" The copy will also be disabled.");
  if(stale) message.after(node("p","The source changed or is missing. Review both tasks before running.","jobFailure"));
  action("Cancel",dismiss);
  const submit=action("Clone",()=>{
    try{
      const copy=cloneTask(job,task,name.value);
      save({...job,tasks:[...job.tasks,copy]},copy.id);
      dismiss();
    }catch(error){
      name.focus();
      throw error;
    }
  },"accent");
  name.oninput=()=>{$("error").hidden=true;};
  name.onkeydown=e=>{
    if(e.key==="Enter" && !e.isComposing){e.preventDefault();submit.click();}
  };
  name.select();
  name.scrollLeft=name.scrollWidth;
}

export function confirmDelete(name,detail,remove){
  modal("Delete "+name+"?",node("p",detail));
  action("Cancel",dismiss).focus();
  action("Delete",()=>{remove();dismiss();});
}

// The task stores names only. Blank restores the same-name job input.
function parameterFields(review,parameters,task,draft){
  const removed=task?.bindings?.filter(b=>!parameters.some(p=>p.name===b.name));
  if(removed?.length)
    review.append(hint("Saving removes mappings for missing parameters: "+removed.map(b=>":"+b.name).join(", ")+"."));
  if(!parameters.length) return [];
  const rows=group("wfBindings",group("wfBinding",node("strong","Parameter"),node("strong","Job input name")));
  const fields=parameters.map(({name,type})=>{
    const el=textbox(draft?.get(name)??inputName(task,name));
    el.removeAttribute("maxlength"); // Validate pasted names instead of silently truncating them.
    el.placeholder=name;
    el.setAttribute("aria-label","Job input name for :"+name);
    const label=node("label",null,"wfBinding");
    const marker=node("span",":"+name);
    marker.append(node("small",parameterLabel(type)));
    label.append(marker,el);
    rows.append(label);
    return {name,el,label};
  });
  rows.append(hint("Matching names share a value. Enter values at run time."));
  review.append(rows);
  return fields;
}

function readFields(fields){
  const bindings=[];
  for(const {name,el,label} of fields){
    const input=el.value.trim() || name;
    if(input===name) continue;
    if(!validName(input)){
      if(!el.hasAttribute("aria-invalid")){
        const alert=node("div","Use up to 63 letters, digits or underscores. Start with a letter or underscore.","jobFailure");
        alert.setAttribute("role","alert");
        label.after(alert);
        el.setAttribute("aria-invalid","true");
        el.oninput=()=>{
          el.removeAttribute("aria-invalid");
          alert.remove();
        };
      }
      el.focus();
      label.nextElementSibling.scrollIntoView({block:"nearest"});
      return;
    }
    bindings.push({name,input});
  }
  return bindings;
}

// One inspector for the first task, additions and edits. Changing an
// upstream choice never silently repins another task in the graph.
function taskForm({job,task,from,sources,save,cancel,remove,openSource,tools}){
  const form=node("form",null,"wfForm");
  const first=!job;
  const jobName=first?nameBox(""):null;
  if(first) form.append(field("Job name",jobName));
  const label=nameBox(task?.name || "");
  const source=match(sources,task);
  const preferred=Object.keys(kinds).find(k=>sources.some(s=>s.kind===k));
  const type=select(Object.entries(kinds).filter(([k])=>!first || k!=="condition"),task?.kind || preferred);
  const target=node("select"),review=node("div",null,"wfReview");
  const sourceField=field("Source",target);
  const operator=select(comparisonOperators.map(op=>[op,op]),task?.operator || ">");
  const value=textbox(String(task?.value??0));
  value.autocomplete="off";
  const compare=group("wfPair",field("Operator",operator),field("Value",value));
  const title=node("h3",first?"First task":task?"Task details":"New task");
  const conditionsBox=select(Object.entries(conditions),task?.condition || "success");
  const after=node("fieldset",null,"wfAfter");
  after.append(node("legend","Depends on"));
  const upstream=[],routes=new Map(),queries=[];
  const affected=task?related(job,task.id):[];
  for(const candidate of job?.tasks || []){
    if(task===candidate || affected.includes(candidate)) continue;
    const input=node("input");
    input.type="checkbox";
    input.checked=from===candidate.id || !!task?.after.includes(candidate.id);
    if(candidate.kind==="query") queries.push({name:candidate.name,target:candidate.id});
    input.value=candidate.id;
    const check=node("label");
    check.append(input,node("span",candidate.name));
    if(candidate.kind==="condition"){
      const route=select([["true","True"],["false","False"]],String(task?.branch?.taskId===candidate.id?task.branch.outcome:true));
      route.setAttribute("aria-label","Outcome for "+candidate.name);
      routes.set(input,route);
      after.append(group("wfRoute",check,route));
    }else after.append(check);
    upstream.push(input);
  }
  const retries=select([["0","No retries"],["1","1 retry"],["2","2 retries"]],String(task?.retries || 0));
  const delay=node("input");
  delay.type="number";delay.min="0";delay.max="5000";delay.value=String(task?.delayMs || 0);
  for(const [el,name] of [[type,"Type"],[target,"Source"],[conditionsBox,"Run if"],[retries,"Retry policy"]]) el.setAttribute("aria-label",name);
  const retryBox=group("wfPair",field("Retry policy",retries),field("Delay (ms)",delay));
  const conditionField=field("Run if",conditionsBox);
  const saveTask=button(first?"Create job":task?"Save task":"Add task",null,"jobPrimary");
  saveTask.type="submit";
  const error=node("p",null,"jobFailure");
  error.setAttribute("role","alert");
  const actions=group("jobLine wfActions");
  if(remove) actions.append(button("Delete task",remove,"jobLink"));
  actions.append(button("Cancel",cancel),saveTask);
  form.append(tools?group("jobLine wfHeading",title,tools):title,field("Task name",label),group("wfPair",field("Type",type),sourceField),compare,review);
  if(upstream.length) form.append(after,conditionField);
  if(affected.length) form.append(hint("Downstream · "+affected.map(t=>t.name).join(", ")));
  form.append(retryBox,error,actions);
  function behavior(){
    delay.disabled=retryBox.hidden || retries.value==="0";
    const gate=type.value==="condition";
    compare.hidden=!gate;
    after.hidden=gate;
    for(const [input,route] of routes) route.hidden=!input.checked;
    conditionField.hidden=gate || !upstream.some(el=>el.checked && !routes.has(el));
  }
  after.onchange=retries.onchange=behavior;
  const drafts=new Map();
  let choice,auto=!task,available=[],confirm,fields=[];
  label.oninput=()=>{auto=!label.value;};
  function update(){
    if(fields.length) drafts.set(choice,new Map(fields.map(({name,el})=>[name,el.value])));
    review.replaceChildren();
    fields=[];
    error.textContent="";
    confirm=null;
    choice=available.find(s=>s.target===target.value);
    retryBox.hidden=!["sql","query","notebook"].includes(type.value);
    behavior();
    saveTask.disabled=!choice;
    if(!choice){
      const reasons={condition:"Add a SQL query task to this job first.",query:"Save a named query in the SQL editor first.",notebook:"Choose a notebook with SQL and optional notes. Python cells stay out of Jobs.",
        dashboard:"Save a dashboard first.",quality:"Add an expectation in Catalog → Quality first.",check:"Open a project with a Boolean SQL check."};
      review.append(hint(available.length?"The previous source is missing. Choose a replacement.":reasons[type.value] || "Choose a source."));
      return;
    }
    if(auto){
      const base=(type.value==="condition"?"If ":choice.kind==="quality"?"Check ":"")+choice.name;
      label.value=base.slice(0,80);
      for(let n=2;job?.tasks.some(t=>t.name===label.value);n++) label.value=base.slice(0,75)+" "+n;
    }
    if(type.value==="condition"){
      review.append(hint("Return one row and one column. Compare a whole number, or use == or != with True or False."));
      if(disabledTasks(job).has(choice.target)) review.append(hint("Enable the SQL task before running or this condition will fail."));
      return;
    }
    const stale=source===choice && task.revision!==choice.revision;
    const caption=(stale?"Changed · ":"")+"Revision "+choice.revision.slice(0,10);
    const details=reviewSource(choice,caption);
    details.open=stale;
    review.append(details);
    if(openSource && ["query","notebook","dashboard"].includes(choice.kind)){
      const open=button("Open source",()=>openSource(choice),"jobLink");
      open.disabled=form.classList.contains("wfDirty");
      review.append(open);
    }
    if(choice.parameters.length>32){
      review.append(hint("Choose or edit a source to use at most 32 parameters before saving this task."));
      saveTask.disabled=true;
      return;
    }
    fields=parameterFields(review,choice.parameters,choice===source?task:null,drafts.get(choice));
    if(stale){
      confirm=node("input");
      confirm.type="checkbox";
      const line=node("label",null,"wfConfirm");
      line.append(confirm,"Use this revision instead of "+task.revision.slice(0,10));
      review.append(line);
    }
  }
  function load(keep=false){
    const gate=type.value==="condition";
    const caption=gate?"SQL task":"Source";
    sourceField.firstChild.textContent=caption;
    target.setAttribute("aria-label",caption);
    available=gate?queries:sources.filter(s=>s.kind===type.value).sort((a,b)=>path(a).localeCompare(path(b)));
    target.replaceChildren();
    if(keep && task && !gate && !source) target.add(new Option("Choose a replacement",""));
    for(const s of available) target.add(new Option(path(s),s.target));
    if(keep && (gate || source)) target.value=task.target;
    if(!available.length) target.add(new Option("None available",""));
    target.disabled=!available.length;
    update();
  }
  type.onchange=()=>load();
  target.onchange=update;
  load(true);
  form.onsubmit=event=>{
    event.preventDefault();
    try{
      if(!choice || saveTask.disabled) return;
      if(confirm && !confirm.checked) throw Error("Review the changed source and confirm the new revision.");
      const count=retryBox.hidden?0:Number(retries.value);
      const id=task?.id || crypto.randomUUID();
      const next={id,name:label.value,kind:type.value,target:choice.target,
        condition:conditionField.hidden?"success":conditionsBox.value,retries:count,delayMs:count?Number(delay.value):0};
      if(type.value==="condition"){
        const raw=value.value.trim().toLowerCase();
        next.after=[choice.target];
        next.operator=operator.value;
        next.value=raw==="true" || raw==="false"?raw==="true":/^[+-]?\d+$/.test(raw)?Number(raw):NaN;
      }else{
        const bindings=readFields(fields);
        if(!bindings) return;
        if(bindings.length) next.bindings=bindings;
        next.revision=choice.revision;
        next.after=upstream.filter(c=>c.checked).map(c=>c.value);
        for(const [input,route] of routes) if(input.checked){
          if(next.branch) throw Error("Choose only one If/else dependency.");
          next.branch={taskId:input.value,outcome:route.value==="true"};
        }
      }
      if(task?.disabled) next.disabled=true;
      const tasks=task?job.tasks.map(t=>t===task?next:t):[...(job?.tasks || []),next];
      save({id:job?.id || crypto.randomUUID(),name:first?jobName.value:job.name,tasks},id);
    }catch(e){error.textContent=e.message;error.scrollIntoView({block:"nearest"});}
  };
  return form;
}

export function newWorkflow(sources,save){
  const form=taskForm({sources,save(job,id){save(job,id);dismiss();},cancel:dismiss});
  modal("Create job",form);
  form.querySelector("input").focus();
}

const offLabel=reason=>reason==="direct"?"Disabled":"Upstream disabled";

function toggleTask(job,task,save){
  const next={...task};
  if(task.disabled) delete next.disabled;
  else next.disabled=true;
  save({...job,tasks:job.tasks.map(t=>t===task?next:t)},task.id);
}

function disabledNote(job,task,off,pick){
  const note=group("wfOffNote",node("strong",offLabel(off.get(task.id))));
  if(task.disabled) note.append("This task keeps its settings and skips future runs.");
  else{
    if(task.branch && off.has(task.branch.taskId)) note.append("Enable the If/else condition to reopen its branches.");
    else note.append("Saved rule · "+conditions[task.condition]+". Review the disabled dependencies or change Run if.");
    for(const parent of job.tasks.filter(t=>task.after.includes(t.id) && off.has(t.id))){
      const link=button(parent.name,()=>pick(parent.id),"jobLink");
      link.setAttribute("aria-label","Inspect upstream task "+parent.name);
      note.append(link);
    }
  }
  return note;
}

export function taskDesign(host,job,sources,active,{pick,dirty,save,openSource,graphMode,setGraph}){
  const off=disabledTasks(job);
  const adding=active==="add" || !!active?.from;
  const task=adding?null:job.tasks.find(t=>t.id===active) || job.tasks[0];
  const heading=node("h3","Tasks");
  heading.append(node("span",job.tasks.length,"catalogCount"));
  const add=button("+ Add task",()=>pick(task?.kind==="condition"?{from:task.id}:"add"));
  add.disabled=job.tasks.length>=maxWorkflowTasks;
  const switcher=node("div",null,"jobLine wfSwitch");
  const canvas=node("div");
  const draw=graph=>{
    switcher.replaceChildren();
    for(const label of ["Graph","List"]){
      const control=button(label,()=>{
        setGraph(label==="Graph");
        draw(label==="Graph");
        switcher.querySelector("[aria-pressed=true]").focus();
      });
      control.setAttribute("aria-pressed",String(graph===(label==="Graph")));
      switcher.append(control);
    }
    const nodes=job.tasks.map(t=>({...t,taskId:t.id,offLabel:off.has(t.id)?offLabel(off.get(t.id)):null}));
    if(graph){
      canvas.replaceChildren(jobGraph(nodes,nodes.find(t=>t.id===task?.id),t=>pick(t.id)));
    }else{
      const list=node("div",null,"wfList");
      for(const t of nodes){
        const choice=button(t.name,()=>pick(t.id),"jobLink");
        if(t.id===task?.id) choice.setAttribute("aria-current","true");
        const detail=t.kind==="condition"?comparison(t):t.after.length+(t.after.length===1?" dependency":" dependencies");
        const row=group("jobLine",choice,hint(kinds[t.kind]+" · "+detail+(t.branch?" · "+truth(t.branch.outcome):"")));
        if(t.offLabel){
          row.append(status("disabled",t.offLabel));
          choice.setAttribute("aria-description",t.offLabel);
        }
        list.append(row);
      }
      canvas.replaceChildren(list);
    }
  };
  const stale=job.tasks.filter(t=>!off.has(t.id) && needsReview(sources,t));
  const left=group("wfGraph",group("jobLine jobTaskHeading",heading,switcher,add),canvas);
  if(stale.length){
    const alert=group("jobLine wfMismatch",node("strong","Review changed or missing sources"));
    for(const t of stale) alert.append(button(t.name,()=>pick(t.id),"jobLink"));
    left.append(alert);
  }
  draw(graphMode);
  const remove=task && job.tasks.length>1?()=>confirmDelete("task",task.name+" will be removed. Delete or disconnect dependent tasks first.",
    ()=>save({...job,tasks:job.tasks.filter(t=>t!==task)},job.tasks.find(t=>t!==task).id)):null;
  let tools;
  if(task){
    const toggle=button(task.disabled?"Enable task":"Disable task",()=>{
      try{toggleTask(job,task,save);}
      catch(error){
        const alert=form.querySelector(".jobFailure");
        alert.textContent=error.message;
        alert.scrollIntoView({block:"nearest"});
      }
    },"jobLink");
    toggle.prepend(status(task.disabled?"succeeded":"disabled").firstChild);
    const clone=button("Clone task",()=>reviewClone(job,task,save,needsReview(sources,task)),"jobLink");
    tools=group("jobLine",toggle,clone);
    clone.prepend(icon("M7 7h10v10H7zM13 5V3H3v10h2"));
    clone.setAttribute("aria-haspopup","dialog");
    clone.disabled=add.disabled;
    if(add.disabled) clone.title=add.title="This job has reached the "+maxWorkflowTasks+"-task limit.";
  }
  const form=taskForm({job,task,from:active?.from,sources,save,openSource,remove,tools,cancel:()=>pick(job.tasks[0].id)});
  form.dataset.tabDraft="";
  const header=form.querySelector(".wfHeading,h3");
  if(add.disabled) header.after(hint(add.title));
  if(task && off.has(task.id)) header.after(disabledNote(job,task,off,pick));
  const note=hint("Only in this tab. Save the task to include these changes in your project, or cancel to discard them.");
  note.setAttribute("role","status");
  form.addEventListener("input",()=>{
    form.classList.add("wfDirty");
    header.after(note);
    for(const el of form.querySelectorAll(".jobLink")) el.disabled=true;
    add.disabled=true;
    dirty();
  },{once:true});
  left.addEventListener("click",event=>{
    if(!form.classList.contains("wfDirty") || event.target.closest(".wfSwitch")) return;
    event.stopPropagation();
    note.scrollIntoView({block:"nearest"});
    form.querySelector("input").focus({preventScroll:true});
  },true);
  host.replaceChildren(group("jobSplit wfDesign",left,form));
  if(adding){
    form.querySelector("input").select();
    if(active?.from) form.querySelector(".wfRoute select:not([hidden])")?.scrollIntoView({block:"nearest"});
  }
  else if(active){
    const selected=canvas.querySelector("[aria-current]");
    if(!graphMode) selected?.scrollIntoView({block:"nearest"});
    if(form.getBoundingClientRect().top>left.getBoundingClientRect().top){
      const title=form.querySelector("h3");
      title.tabIndex=-1;
      title.focus({preventScroll:true});
      form.scrollIntoView({block:"start"});
    }else selected?.focus();
  }
}

// Use the pinned definitions in this review. A task on a conditional
// branch can share an input even when its branch won't ultimately run.
function inputScope(tasks,plan){
  const scope=node("div",null,"wfInputScope");
  const many=tasks.length>4;
  const body=many?node("details"):scope;
  const shared="Shared by "+tasks.length+" tasks";
  if(many){
    body.append(node("summary",shared));
    body.ontoggle=()=>{if(body.open) scope.scrollIntoView({block:"nearest"});};
    scope.append(body);
  }
  function line(label,users){
    if(!users.length) return;
    const row=node("div");
    row.append(node("strong",label));
    for(const [i,{name,suffix}] of users.entries()){
      const entry=node("span");
      entry.append(node("bdi",!many && name.includes(",")?"“"+name+"”":name),suffix);
      if(!many) row.append(i?", ":" ");
      row.append(entry);
    }
    body.append(row);
  }
  if(plan){
    line("Rerun ·",tasks.filter(t=>plan.rerun.includes(t.id)));
    line("Verify for reuse ·",tasks.filter(t=>plan.reuse.includes(t.id)));
  }else{
    line(many || tasks.length===1?"Used by":shared+" ·",tasks);
  }
  return scope;
}

function runInput({name,type},tasks,plan,index){
  const scope=inputScope(tasks,plan);
  const id="wfInput"+index;
  scope.id=id+"Scope";
  if(type==="dateRange"){
    const {start,end,controls}=dateRangeInputs(name);
    for(const input of [start,end]) input.setAttribute("aria-describedby",scope.id);
    return {name,type,el:start,end,field:group("field",":"+name+" · Date range",scope,controls)};
  }
  const el=node("input"),label=node("label",":"+name+" · "+type);
  label.htmlFor=el.id=id;
  el.type=type==="date"?"date":"text";
  el.autocomplete="off";
  el.maxLength=16000;
  el.setAttribute("aria-describedby",scope.id);
  return {name,type,el,field:group("field",label,scope,el)};
}

function runFields(job,sources,plan,selection){
  const off=selection?new Map():disabledTasks(job);
  const enabled=job.tasks.filter(t=>selection?selection.includes(t.id):!off.has(t.id));
  const inputs=workflowInputs(job,sources,selection);
  const users=new Map(inputs.map(({name})=>[name,[]]));
  const review=node("div",null,"wfRun");
  if(!selection) review.append(node("h3",job.name),hint(plan?
    plan.rerun.length+" to rerun · "+plan.reuse.length+" to reuse. Files will be verified again.":
    "Review the saved sources. Draft queries stay out."+(off.size && !inputs.length?"":" Parameter values are used only for this run.")));
  if(selection){
    review.append(node("h4","Selected sources"),hint("Review saved sources and enter values for this run only. Partial runs cannot be repaired."));
  }else if(off.size){
    const continues=enabled.some(t=>t.condition==="done" && t.after.some(id=>off.has(id)));
    review.append(hint(off.size+" disabled · "+enabled.length+" enabled. "+
      (continues?"All done can run even with disabled dependencies.":"Disabled tasks skip this run.")));
  }else if(enabled.some(t=>t.after?.length))
    review.append(hint("Run if applies to all jobs, including older projects. Tasks with only excluded dependencies are excluded. With other dependencies, exclusions count as successes. Upstream failures count as failures."));
  if(enabled.some(t=>t.kind==="condition"))
    review.append(hint("Only the matching branch can run. Run if applies to other dependencies. History keeps the True or False decision."));
  if(!selection && enabled.some(t=>t.kind==="query" || t.kind==="notebook"))
    review.append(hint("Queries and SQL cells check all returned rows and columns. SQL limits still apply. Results stay out of run history."));
  for(const t of job.tasks){
    if(selection && !selection.includes(t.id)) continue;
    if(off.has(t.id)){
      review.append(node("div",offLabel(off.get(t.id))+" · "+t.name,"wfDisabled"));
      continue;
    }
    const label=(plan?(plan.reuse.includes(t.id)?"Reuse · ":"Rerun · "):"")+t.name+" · "+kinds[t.kind];
    if(t.kind==="condition"){
      const query=job.tasks.find(s=>s.id===t.target);
      const rule=group("wfRule",node("strong",label),hint(query.name+" · "+comparison(t)));
      if(off.has(query.id)) rule.append(node("p","This condition will fail because its SQL task is disabled.","jobFailure"));
      review.append(rule);
      continue;
    }
    const source=match(sources,t);
    const names=new Map();
    for(const {name} of source.parameters){
      const input=inputName(t,name);
      if(!names.has(input)) names.set(input,[]);
      names.get(input).push(name);
    }
    for(const [input,markers] of names){
      const suffix=markers.length===1 && markers[0]===input?"":" (:"+markers.join(", :")+")";
      users.get(input).push({id:t.id,name:t.name,suffix});
    }
    const text=label+" · "+t.revision.slice(0,8)+(t.branch?" · "+truth(t.branch.outcome)+" from "+job.tasks.find(s=>s.id===t.branch.taskId).name:"");
    const details=reviewSource(source,text);
    const independent=selection && !runIfParents(t).some(id=>selection.includes(id));
    const rule=t.branch && (t.after.length===1 || independent)?"":independent?" · Runs independently":" · "+conditions[t.condition];
    details.querySelector("summary").after(hint(path(source)+rule+(t.retries?" · "+t.retries+(t.retries===1?" retry":" retries"):"")));
    review.append(details);
  }
  if(plan && inputs.length) review.append(hint("Enter the original values to verify the repair. To change them, cancel and choose Run now."));
  const parameters=inputs.map((input,index)=>runInput(input,users.get(input.name),plan,index));
  for(const parameter of parameters) review.append(parameter.field);
  return {review,parameters};
}

export function reviewWorkflow(job,sources,plan,start,edit,chooseTasks){
  if(plan && !plan.eligible){
    modal("Repair unavailable",node("p",plan.reason));
    action("Close",dismiss);
    return;
  }
  const review=node("div");
  let selection,parameters;
  if(chooseTasks){
    const fields=node("div"),draft=new Map();
    review.append(node("h3",job.name));
    modal("Run now with different settings",review);
    const jump=action("",()=>{
      parameters[0].el.focus();
      parameters[0].field.scrollIntoView({block:"nearest"});
    },"wfInputJump");
    const picker=taskPicker(job,ids=>{
      // Keep edits for unchanged parameter names and types in this dialog only.
      for(const p of parameters || []) draft.set(p.name,{type:p.type,value:p.el.value,end:p.end?.value});
      $("actions").before($("error"));
      $("error").hidden=true;
      selection=ids;
      parameters=null;
      try{
        if(!ids.length) throw Error("Choose at least one task to run.");
        const next=runFields(job,sources,null,ids);
        parameters=next.parameters;
        for(const p of parameters){
          const prior=draft.get(p.name);
          if(prior?.type!==p.type) continue;
          p.el.value=prior.value;
          if(p.end) p.end.value=prior.end;
        }
        fields.replaceChildren(next.review);
      }catch(error){
        fields.replaceChildren(node("p",error.message,ids.length?"jobFailure":"jobHint"));
      }
      jump.hidden=!parameters?.length;
      jump.textContent=parameters?.length===1?"1 input ↓":(parameters?.length || 0)+" inputs ↓";
      const run=$("actions").querySelector(".accent");
      if(run) run.disabled=!parameters;
    });
    review.append(picker,fields);
  }else{
    try{
      const next=runFields(job,sources,plan);
      parameters=next.parameters;
      review.append(next.review);
    }catch(error){
      const off=disabledTasks(job);
      const enabled=job.tasks.filter(t=>!off.has(t.id));
      const changed=enabled.find(t=>needsReview(sources,t));
      const target=enabled.length?changed??enabled.find(t=>t.id===error.taskId):job.tasks.find(t=>t.disabled);
      modal("Review job tasks",node("p",error.message));
      action("Cancel",dismiss);
      action("Review tasks",()=>{dismiss();edit(target?.id);},"accent");
      return;
    }
    modal(plan?"Repair run":"Run job",review);
  }
  action("Cancel",dismiss);
  const submit=action(plan?"Start repair":chooseTasks?"Run":"Run job",async()=>{
    if(!parameters) return;
    const values=[];
    for(const {name,type,el,end,field} of parameters){
      const value=end?{min:el.value,max:end.value}:el.value;
      try{validateValue(type,value);}
      catch(error){
        const invalid=end && el.value && el.validity.valid?end:el;
        const message=$("error");
        review.querySelector("[aria-invalid=true]")?.removeAttribute("aria-invalid");
        field.after(message);
        problem(error);
        invalid.setAttribute("aria-invalid","true");
        if(!end) invalid.oninput=()=>{
          if(!invalid.hasAttribute("aria-invalid")) return;
          invalid.removeAttribute("aria-invalid");
          message.hidden=true;
        };
        invalid.focus();
        message.scrollIntoView({block:"nearest"});
        return;
      }
      values.push({name,type,value});
    }
    dismiss();
    await start(values,selection);
  },"accent");
  submit.disabled=!parameters;
  if(!chooseTasks && parameters.length){
    parameters[0].el.focus();
    parameters[0].field.scrollIntoView({block:"nearest"});
  }
}
