import {conditions} from "./workflow-model.js";
import {workflowOutcome} from "./workflow-outcome.js";
import {button,node} from "./dom.js";
import {reusedDetail} from "./job-repair.js";

// A saved log can omit tasks or contain multiple tasks with the same output
// (e.g. a Python step and the later Bronze scan). Never infer edges from the
// order, task name or status. The inspector still lists the recorded inputs.
export function taskLayers(tasks) {
  if (tasks.length>200) return {layers:[],note:"Open List to inspect more than 200 tasks."};
  const producers=new Map(),byId=new Map();
  const items=tasks.map(task=>({task,inputs:[]}));
  for (const item of items) {
    if(item.task.taskId) byId.set(item.task.taskId,item);
    const key=item.task.output;
    if (key) producers.set(key,producers.has(key)?null:item);
  }
  let partial=false;
  for (const item of items) {
    const {dependsOn,moreDependencies,after}=item.task;
    if(after){
      for(const id of new Set(after)){
        if(byId.has(id)) item.inputs.push(byId.get(id));
        else partial=true;
      }
      continue;
    }
    if (moreDependencies) partial=true;
    for (const input of new Set(dependsOn)) {
      const source=producers.get(input);
      if (source) item.inputs.push(source);
      else partial=true;
    }
  }
  const layers=[];
  let pending=items;
  while (pending.length) {
    const ready=pending.filter(item=>item.inputs.every(source=>source.placed));
    if (!ready.length) {
      // Cycles and their dependents cannot be placed in dependency order.
      for (const item of pending) item.inputs=[];
      layers.push(pending);
      return {layers,note:"Circular dependencies. Links for affected tasks are hidden."};
    }
    layers.push(ready);
    for (const item of ready) item.placed=true;
    pending=pending.filter(item=>!item.placed);
  }
  return {layers,note:partial?"Some inputs are missing or have multiple matching tasks. Only unambiguous links are shown.":""};
}

const width=148,height=98,gapX=30,gapY=16,pad=18;
const svgNode=tag=>document.createElementNS("http://www.w3.org/2000/svg",tag);

export const types={
  condition:"If/else condition", query:"SQL query", notebook:"SQL notebook", python:"Python", dbt:"dbt", sql:"SQL", test:"dbt test", nativeTest:"Fresh dbt test",
  check:"SQL check", quality:"Quality", dashboard:"Dashboard"
};
export function taskType(t){
  if(t.kind==="test" && t.output) return "SQL replay";
  if(t.kind==="dbt" && t.output) return "Model SQL";
  if(t.kind==="sql" && t.taskId && !t.stage) return "Table scan";
  return types[t.kind];
}
export function duration(ms) {
  if (ms<1000) return ms+" ms";
  if (ms<60000) return +(ms/1000).toFixed(2)+" s";
  return Math.floor(ms/60000)+" min "+Math.floor(ms/1000%60)+" s";
}
export function icon(path) {
  const svg=svgNode("svg"),line=svgNode("path");
  svg.setAttribute("viewBox","0 0 20 20");
  svg.setAttribute("aria-hidden","true");
  line.setAttribute("d",path);
  svg.append(line);
  return svg;
}
const statuses={succeeded:"Succeeded",failed:"Failed",skipped:"Skipped",partial:"Partial",
  notSelected:"Not selected",disabled:"Disabled",canceled:"Canceled",excluded:"Excluded",upstreamFailed:"Upstream failed"};
export function wasReused(task) {
  return task.status==="skipped" && task.detail===reusedDetail;
}
export function status(value,label=statuses[value]) {
  const mark=node("span",label,"jobState "+value);
  const path={succeeded:"M6 10l3 3 5-6",failed:"M7 7l6 6m0-6-6 6",skipped:"M7 10h6",
    notSelected:"M6 10h8",disabled:"M4.5 4.5l11 11",canceled:"M6 10h8",excluded:"M6 10h8",upstreamFailed:"M10 6v5m0 2v1"};
  const stroke=label==="Reused" || value==="partial"?"M10 5v5l3 2":path[value];
  mark.prepend(icon("M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0"+stroke));
  return mark;
}
export function retries(task){
  return task.attempts>1?(task.attempts-1)+(task.attempts===2?" retry":" retries"):"";
}
export function retryMark(task){
  const count=node("span",task.attempts-1,"jobRetry");
  count.prepend(icon("M3 3v6h6M3 9a7 7 0 1 1 1 5"));
  count.title=retries(task);
  count.setAttribute("aria-label",count.title);
  count.setAttribute("role","img");
  return count;
}
export const truth=value=>value?"True":"False";
export const comparison=t=>"Result "+t.operator+" "+(typeof t.value==="boolean"?truth(t.value):t.value);
export function taskStatus(task,showRetries=false) {
  const state=status(workflowOutcome(task),typeof task.decision==="boolean"?truth(task.decision):wasReused(task)?"Reused":undefined);
  if(showRetries && retries(task)) state.append(retryMark(task));
  return state;
}
const glyphs={
  condition:"M10 2l8 8-8 8-8-8zM8 10h4",
  query:"M3 2h14v16H3zM6 6h8M6 10h8M6 14h4",
  notebook:"M4 2h13v16H4zM2 6h4M2 10h4M2 14h4M8 6h6",
  sql:"M2 3h16v14H2zM2 8h16M8 8v9",
  source:"M3 5a7 3 0 1 0 14 0a7 3 0 1 0-14 0v10a7 3 0 1 0 14 0V5M3 10a7 3 0 1 0 14 0",
  dashboard:"M3 3h14v14H3zM7 13v-2m3 2V7m3 6V9",
  check:"M3 3h14v14H3zM6 10l3 3 5-6",
  quality:"M10 2l7 3v5q0 5-7 8-7-3-7-8V5zM7 10l2 2 4-5",
  python:"M2 3h16v14H2zM5 7l3 3-3 3m5 0h4",
  dbt:"M2 3h5v5H2zM2 12h5v5H2zM13 8h5v5h-5zM7 5h3v10H7m3-5h3"
};

function taskCard(task,pick,inputKeys) {
  const {name,kind,dependsOn=[],output}=task;
  const card=button(null,pick,"jobNode");
  const source=kind==="sql" && inputKeys?.has(output);
  const type=node("span",task.caption || (kind==="nativeTest"?"dbt test":taskType(task)),"jobNodeType");
  type.prepend(icon(source?glyphs.source:glyphs[kind] || glyphs.check));
  if (task.status && task.status!=="skipped" && kind!=="condition") type.append(node("small",duration(task.durationMs)));
  const count=task.after?.length??dependsOn.length;
  if(task.offLabel){
    card.classList.add("wfOff");
    type.append(status("disabled").firstChild);
  }
  if(task.branch) card.append(node("span",truth(task.branch.outcome),"jobBranch"));
  const route=task.branch && count===1?truth(task.branch.outcome)+" branch":null;
  const footer=task.status?taskStatus(task):task.offLabel?node("span",task.offLabel,"jobState")
    :node("span",kind==="condition"?comparison(task):route || task.stage || (task.condition?(!count?"No dependencies":conditions[task.condition]):source?"Input table":count+(count===1?" input":" inputs")),"jobState");
  if(kind==="condition" && !task.status && !task.offLabel) footer.classList.add("jobComparison");
  if(!task.status && task.condition==="anySuccess") footer.classList.add("longCondition");
  const inputs=task.after?count+" upstream tasks":dependsOn.length?"Depends on "+dependsOn.join(", "):"";
  const description=[task.caption || taskType(task),task.branch && truth(task.branch.outcome)+" branch",footer.textContent,retries(task),inputs].filter(Boolean).join(". ");
  card.setAttribute("aria-label",name);
  card.setAttribute("aria-description",description);
  card.title=name+" · "+description;
  const title=node("strong");
  for (const [i,word] of name.split("_").entries()) {
    if (i) title.append("_",node("wbr"));
    title.append(word);
  }
  if(retries(task)) footer.append(retryMark(task));
  card.append(type,title,footer);
  return card;
}

function connector(source,target,lane) {
  const x=source.x+width, y=source.y+height/2;
  const end=target.x-3, mid=target.y+height/2;
  // Longer edges take one of three tracks in the top margin instead of
  // running through intermediate cards. Highlight the selected links last.
  const route=lane===null
    ? `C${x+gapX/2} ${y} ${end-gapX/2} ${mid} ${end-5} ${mid}`
    : `h5q7 0 7 -7V${11+lane*5}q0 -7 7 -7H${end-17}q7 0 7 7V${mid-7}q0 7 7 7`;
  const path=svgNode("path");
  path.setAttribute("d",`M${x} ${y}${route}H${end}m-4 -4l4 4 -4 4`);
  return path;
}

export function jobGraph(tasks,selected,select,{title="Task dependencies",trace=false,inputs,decorate}={}) {
  const root=node("div",null,"jobGraph");
  const {layers,note}=taskLayers(tasks);
  if (note) root.append(node("p",note,"jobHint"));
  if (!layers.length) return root;

  const frame=node("div",null,"jobCanvas");
  frame.setAttribute("role","region");
  frame.setAttribute("aria-label",title);
  const stage=node("div",null,"jobStage");
  const rows=Math.max(...layers.map(layer=>layer.length));
  const spacing=tasks.some(t=>t.branch)?66:gapX;
  stage.style.width=2*pad+layers.length*(width+spacing)-spacing+"px";
  stage.style.height=2*pad+rows*(height+gapY)-gapY+"px";
  stage.style.setProperty("--nodeWidth",width+"px");
  stage.style.setProperty("--nodeHeight",height+"px");
  const links=svgNode("svg");
  links.setAttribute("aria-hidden","true");
  stage.append(links);
  frame.append(stage);
  root.append(frame);

  // Mouse users can grab the empty canvas. Leave buttons, wheel events,
  // scrollbars and native touch gestures to the browser.
  stage.onpointerdown=event=>{
    if (event.target!==stage || event.pointerType!=="mouse" || event.button!==0 || !stage.classList.contains("pan")) return;
    const x=frame.scrollLeft+event.clientX, y=frame.scrollTop+event.clientY;
    stage.setPointerCapture(event.pointerId);
    stage.onpointermove=move=>frame.scrollTo(x-move.clientX,y-move.clientY);
    stage.onlostpointercapture=()=>{stage.onpointermove=null;};
  };

  // Arrow keys can focus a card outside a narrow scrolled viewport. Keep
  // the incoming branch label in frame without moving the whole page.
  function center(item){
    const label=item.task.branch?52:0;
    frame.scrollLeft=item.x+(width-label-frame.clientWidth)/2;
    frame.scrollTop=item.y+(height-frame.clientHeight)/2;
  }
  let current,longEdges=0;
  const edges=[];
  // Use only resolved graph links. Horizontal arrows move along a path.
  // Vertical arrows visit peers without activating them or running SQL.
  stage.onkeydown=event=>{
    if(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const item=layers.flat().find(n=>n.card===event.target);
    if(!item) return;
    const layer=layers.find(a=>a.includes(item));
    const row=layer.indexOf(item);
    const next={ArrowLeft:item.inputs[0],ArrowRight:edges.find(e=>e.source===item)?.target,
      ArrowUp:layer[row-1],ArrowDown:layer[row+1],Home:layers[0][0],End:layers.at(-1).at(-1)}[event.key];
    if(next?.card){event.preventDefault();next.card.focus();}
  };
  function mark(item) {
    current?.card.removeAttribute("aria-current");
    for (const path of links.querySelectorAll(".active")) path.classList.remove("active");
    current=item;
    item.card.setAttribute("aria-current","true");
    const selected=new Set(item.links);
    if(trace){
      for (const direction of ["source","target"]){
        const seen=new Set([item]);
        for(const node of seen) for(const edge of edges) if(edge[direction]===node){
          seen.add(direction==="source"?edge.target:edge.source);
          selected.add(edge.path);
        }
      }
    }
    for (const path of selected) {
      links.append(path);
      path.classList.add("active");
    }
  }
  for (const [i,layer] of layers.entries()) {
    for (const [j,item] of layer.entries()) {
      item.x=pad+i*(width+spacing);
      item.y=pad+(j+(rows-layer.length)/2)*(height+gapY);
      item.links=[];
      for (const source of item.inputs) {
        const adjacent=item.x-source.x===width+spacing;
        const path=connector(source,item,adjacent?null:longEdges++%3);
        edges.push({source,target:item,path});
        links.append(path);
        source.links.push(path);
        item.links.push(path);
      }
      const card=taskCard(item.task,()=>{
        mark(item);
        select(item.task);
      },inputs);
      decorate?.(card,item.task);
      item.card=card;
      card.onfocus=()=>requestAnimationFrame(()=>{
        if(card!==document.activeElement) return;
        const x=item.x-frame.scrollLeft;
        if(x<(item.task.branch?52:0) || x+width>frame.clientWidth) center(item);
      });
      if(item.task.caption) card.classList.add("pipe-"+item.task.kind);
      card.style.left=item.x+"px";
      card.style.top=item.y+"px";
      stage.append(card);
      if (item.task===selected) current=item;
    }
  }
  if (current) {
    mark(current);
    // Reveal a failure deep in a large branch without scrolling Jobs itself.
    const resize=new ResizeObserver(()=>{
      if (!frame.isConnected) return resize.disconnect();
      stage.classList.toggle("pan",frame.scrollWidth>frame.clientWidth || frame.scrollHeight>frame.clientHeight);
      center(layers.flat().find(item=>item.card===document.activeElement) || current);
    });
    resize.observe(frame);
  }
  return root;
}
