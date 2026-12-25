import { $, button, field, node, paint, problem, textbox } from "./ui.js";
import { keyOf, suggest, validateName } from "./project.js";
import { describeStep, generate, prepareStep, renderControls, sourceStep, summaryStep } from "./pipeline-controls.js";
import { snapshotPipeline } from "./workspace.js";
import { rebind } from "./resume.js";
import { checkJoin, inputHint, renderInputs, showImpact, stepLabels } from "./pipeline-flow.js";

const titles = ["Source","Prepare","Summarize"];
const headings = ["Choose data","Prepare rows","Summarize data"];
const actions = ["Prepare data","Save Silver & continue","Save Gold"];
const explanations = [
  "Choose a Bronze table or combine several. Expand an input to inspect its columns.",
  "Keep the original rows or apply rules below. Save the result as a Silver view.",
  "Choose a calculation and, optionally, a group. Save the answer as a Gold view."
];
const labels = {accepted:"accepted",repeat:"repeat",conflict:"conflict",missing_key:"missing key",
  invalid_measure:"invalid number",other:"other"};

export function pipeline(state,{execute,install,dropResult,showSQL,enterEditor,openProject,showLineage,importFiles,createDashboard}) {
  const bench = document.querySelector(".workbench");
  const editor = $("sql");
  const tabs = [...$("steps").querySelectorAll("button")].slice(0,3);
  const steps = [], others = [];
  let index = 0, active = false, busy = false, preview, downstream;
  const step = () => steps[index];
  const layer = () => index===1?"silver":"gold";
  const catalog = key => state.catalog.find(t=>keyOf(t)===key);
  const saved = () => step().saved?.sql===editor.value && step().saved.name===step().name;
  const unused = name => suggest(name,new Set(state.catalog.filter(t=>t.layer===layer()).map(t=>t.name)));

  // A step is a one-way generator. Preserve hand-written SQL as a regular
  // draft before returning to generated SQL or rebuilding dependent steps.
  function archive(s,i) {
    if (!s.sql?.trim() || s.sql===s.saved?.sql || state.drafts.some(d=>d.sql===s.sql)) return;
    const title = (s.custom?"Custom ":"Pipeline ")+titles[i];
    state.drafts.push({title,name:s.name,sql:s.sql,original:s.sql,layer:i===2?"gold":"silver"});
  }
  function truncate(from) {
    // Editing an earlier step invalidates the following steps. Retain their
    // complete working pipeline as a separate entry before branching.
    if (downstream && from<steps.length) others.push(downstream);
    downstream=null;
    steps.splice(from).forEach((s,i)=>archive(s,from+i));
  }
  function visible(on) {
    active = on;
    bench.classList.toggle("building",on);
    $("run").textContent="Run";
    $("run").setAttribute("aria-label","Run");
    $("steps").hidden = $("builder").hidden = $("mode").hidden = !on;
    $("pipeline").setAttribute("aria-pressed",String(on));
    editor.setAttribute("aria-describedby",on?"mode":"context");
    if (on) document.querySelector('[data-panel="editor"]').setAttribute("aria-pressed","false");
    else {
      showImpact(null,null);
      $("useControls").hidden = true;
      $("answer").hidden = $("statuses").hidden = $("finish").hidden = true;
      $("download").hidden = false;
      $("run").disabled = $("copy").disabled = false;
      $("run").classList.add("primary");
    }
  }
  function clear() {
    visible(false);
    downstream=null;
    steps.length=0;
    others.length=0;
    index=0;
    preview=null;
    for (const id of ["settings","outputName","mode","controlNote","instruction","statuses","finish","toggleSettings","answer","pipelineInputs"])
      $(id).replaceChildren();
  }

  function bundle() {
    return {steps:steps.slice(),index,expanded:$("toggleSettings").getAttribute("aria-expanded")==="true"};
  }
  function snapshot() {
    const current=bundle();
    if (active && index===1) steps[1].expanded=$("settings").querySelector(".projection").open;
    return {pipeline:snapshotPipeline(current),others:others.map(snapshotPipeline)};
  }
  function park() {
    if (steps.length) others.push(bundle());
    downstream=null;
    steps.length=0;
    index=0;
    preview=null;
    visible(false);
  }
  function load(current) {
    if (!current) return;
    steps.push(...current.steps);
    index=current.index;
    expand(current.expanded);
  }
  function restore(workspace) {
    others.push(...workspace.others);
    load(workspace.pipeline);
    if (workspace.panel==="pipeline") {
      visible(true);
      display(index,false);
      expand(workspace.pipeline.expanded);
    }
  }
  function reopen(position) {
    const [item]=others.splice(position,1);
    park();
    load(item);
    start();
    expand(item.expanded);
  }
  function list() {
    return others.map(({steps,index},i)=>{
      const label=steps[2]?.name || steps[1]?.name || keyOf(steps[0].first);
      const source=steps.length>1?" · "+keyOf(steps[0].first):"";
      return (i+1)+". "+label+source+" · "+titles[index]+(steps[index].custom?" · Custom SQL":"");
    });
  }
  function extend(catalog,imported) {
    // Adding a view or file leaves existing bindings valid. Keep the same
    // object identities for the selected sources and append membership.
    for (const item of [...others,bundle()]) {
      const source=item.steps[0];
      if (!source) continue;
      const additions=catalog.filter(t=>t.layer==="bronze" && !source.tables.some(x=>x.name===t.name));
      source.tables=source.tables.concat(additions);
      source.right ??= source.tables.find(t=>t!==source.first);
    }
    if (imported) park();
    else if (active) visible(false);
  }

  // Stage catalog edits before retiring the old session. An editor revision
  // becomes the linked step's custom SQL, keeping its controls available.
  async function reconcile(project,catalog,session) {
    const removed=project.views.length<state.project.views.length || project.sources.length<state.project.sources.length;
    const drafts=[];
    async function adapt(item) {
      const raw=snapshotPipeline(item);
      if (!raw) return null;
      for (const [i,s] of item.steps.entries()) {
        if (!s.saved || project.views.includes(s.saved)) continue;
        const revised=project.views.find(v=>keyOf(v)===keyOf(s.saved));
        if (!revised) raw.steps[i].saved=null;
        else if (s.sql===s.saved.sql && s.name===s.saved.name && s.sql!==revised.sql)
          raw.steps[i].customSql=revised.sql;
      }
      const source=raw.steps[0];
      if (removed && source.mode!=="append") {
        source.others=source.others.filter(k=>catalog.some(t=>keyOf(t)===k));
      }
      if (removed && !["left","inner"].includes(source.mode) && !catalog.some(t=>keyOf(t)===source.right)) {
        const other=catalog.find(t=>t.layer==="bronze" && keyOf(t)!==source.first);
        source.right=other?keyOf(other):null;
        source.rightKey="";
        delete source.rightSum;
      }
      try {
        return await rebind(raw,project,catalog,session,project.demo && project.sources.length===2);
      } catch (e) {
        if (session.closed) throw e;
        if (!removed) throw Error("This replacement would break a pipeline. Save under a new view name instead.");
        drafts.push(item.steps);
        return null;
      }
    }
    const current=await adapt(bundle()), remaining=[];
    for (const item of others) {
      const updated=await adapt(item);
      if (updated) remaining.push(updated);
    }
    return ()=>{
      clear();
      for (const group of drafts) group.forEach(archive);
      load(current);
      others.push(...remaining);
    };
  }

  function start() {
    if (!steps.length) {
      const tables = state.catalog.filter(t=>t.layer==="bronze");
      if (!tables.length) return importFiles();
      const demo = !!state.tutorial && tables.length===2;
      steps.push(sourceStep(tables,demo?"":state.selected,demo));
    }
    if (active) return;
    enterEditor();
    visible(true);
    const expanded=$("toggleSettings").getAttribute("aria-expanded")==="true";
    const resumed=steps[index].sql!==undefined;
    display(index);
    if (resumed) expand(expanded);
  }

  function update() {
    if (!active) return;
    const s = step(), done = index===2 && saved();
    $("toggleSettings").replaceChildren(titles[index]+" settings",node("span",describeStep(index,s)));
    $("settings").disabled = s.custom || busy;
    $("pipelineInputs").inert=busy;
    $("outputName").querySelector("input")?.toggleAttribute("disabled",busy);
    $("useControls").hidden = !s.custom;
    $("useControls").disabled = busy;
    $("mode").textContent = s.custom?"Custom SQL":"Generated SQL";
    $("mode").append(node("span",s.custom?"Controls paused · Returning saves a draft in SQL editor":"Editable"));
    $("next").textContent = done?"Save project":actions[index];
    $("next").disabled = busy || !preview;
    $("run").classList.toggle("primary",busy || !preview);
    $("run").disabled = $("copy").disabled = !busy && !editor.value.trim();
    $("finish").hidden = !done;
    if (done) {
      const b = button("View lineage",()=>showLineage(keyOf(s.saved)));
        const dashboard = button("Create dashboard",()=>createDashboard(keyOf(s.saved)));
      const again = button("New pipeline",()=>{park();start();});
        b.disabled = again.disabled = dashboard.disabled = busy;
      $("finish").replaceChildren(node("strong",keyOf(s.saved)+" saved in this tab"),
          node("span","Save the project to keep your work."),dashboard,b,again);
    }
    stepLabels(tabs,steps,index);
    for (const [i,b] of tabs.entries()) {
      b.disabled = busy || i===index || !steps[i];
      b.classList.toggle("complete",i+1<steps.length || !!steps[i]?.saved && steps[i].saved.sql===steps[i].sql && steps[i].saved.name===steps[i].name);
    }
    for (const b of $("statuses").querySelectorAll("button")) b.disabled = busy;
    $("controlNote").textContent = !index && !s.custom && inputHint(s) ||
      (!preview && !busy && editor.value.trim()?"Run to preview your changes before continuing.":"");
  }
  function inputs() {
    renderInputs(state,steps,index,preview,async()=>{
      if (index || busy || step().custom) return;
      const s=step();
      s.mode="append";
      s.others=new Set(s.tables.filter(t=>t!==s.first));
      generateSQL(true);
      if (editor.value) await execute();
      if (document.activeElement===document.body && active && !index) {
        const target=preview?$("next"):$("settings").querySelector("select");
        target?.focus({preventScroll:true});
      }
    });
  }
  function invalidate() {
    preview=null;
    showImpact(null,null);
    $("notice").hidden=true;
    $("statuses").hidden=true;
    $("answer").hidden=true;
    $("statuses").replaceChildren();
    $("download").hidden=false;
    dropResult("Run to preview these rows.");
  }
  function changed() {
    truncate(index+1);
    const s = step();
    if (s.saved && s.name===s.saved.name && s.saved.sql!==editor.value) {
      s.name=unused(s.name);
      $("outputName").querySelector("input").value=s.name;
    }
    invalidate();
    s.sql=editor.value;
    paint();
    update();
    inputs();
  }
  function generateSQL(redraw=false) {
    const s = step();
    if (redraw) {
      const focus = document.activeElement;
      const id = [...$("settings").querySelectorAll("input,select,button")].indexOf(focus);
      renderControls(index,s,generateSQL);
      if (id>=0) $("settings").querySelectorAll("input,select,button")[id]?.focus({preventScroll:true});
    }
    let error;
    try {
      showSQL(s,generate(index,s));
      if (editor.value.length>editor.maxLength) throw Error("Choose fewer columns or a shorter query to fit 16,000 characters.");
    } catch (e) {showSQL(s,"");error=e;}
    editor.scrollTop=editor.scrollLeft=0;
    if (editor.value!==s.sql) changed();
    else {update();inputs();}
    if (error) {
      expand(true);
      dropResult("Complete the settings or write SQL to preview these rows.");
      if (index!==0 || !inputHint(s)) problem(error);
    }
  }
  function edit() {
    step().custom=true;
    changed();
  }

  function display(i,auto=true) {
    index=i;
    downstream=i+1<steps.length ? {steps:structuredClone(steps),index:steps.length-1,expanded:false}:null;
    const s = step();
    invalidate();
    $("setupTitle").textContent=headings[i];
    expand(!s.demo && (i===0 || (i===1 && s.provenance && !s.sql)));
    $("instruction").textContent = i===0 && s.demo?
      "The two cycling exports overlap. Stack the rows, then check which rides appear twice.":
      i===1 && s.provenance?"Appended rows can overlap. Use Check repeats to count each record once in Gold.":explanations[i];
    $("outputName").replaceChildren();
    if (i>0) {
      s.name ??= unused(i===1?(s.demo?"rides_clean":"prepared"):"summary");
      const name = textbox(s.name);
      name.oninput=()=>{
        s.name=name.value.trim();
        truncate(i+1);
        $("notice").hidden=true;
        update();
      };
      $("outputName").append(field(i===1?"Silver view name":"Gold view name",name));
    }
    renderControls(i,s,generateSQL);
    if (s.sql===undefined) generateSQL();
    else {
      showSQL(s,s.sql);
      editor.scrollTop=editor.scrollLeft=0;
      paint();
      update();
      inputs();
    }
    window.scrollTo(0,0);
    $("builder").scrollTop=0;
    $("setup").scrollTop=0;
    if (auto && editor.value && !s.custom && !(i===1 && steps[0].custom && s.restored)) execute();
    else if (s.custom) editor.focus({preventScroll:true});
  }

  function show(data,status) {
    preview=data;
    showImpact(steps[0],data.join);
    if (steps.slice(0,index+1).some(s=>s.custom)) inputs();
    const {total,statuses} = data.stats;
    const s = step();
    if (index===2 && !s.custom && !s.group && data.rows.length===1) {
      const value = data.rows[0][0];
      const metric = s.measure==="dv_value" && s.checkedMeasure ? s.checkedMeasure : s.measure;
      const answer = $("answer");
      const formatted = String(value).replace(/(\.\d*?)0+$/,"$1").replace(/\.$/,"");
      const sample = steps[1].demo && s.stats.statuses && s.checkedMeasure==="miles" && s.measure==="dv_value" && s.operation==="sum"
        && steps[1].dedup.key==="ride_id" && !steps[1].filtering;
      const totalText = s.operation==="count"?formatted+" rows":value===null?"No valid numbers":formatted+" "+metric;
      answer.replaceChildren(node("strong",totalText));
      if (sample) answer.append(" from "+s.stats.statuses.accepted+" rides · "+s.stats.statuses.repeat+" repeat excluded");
      else if (s.checked) answer.append(" · Accepted rows only");
      answer.hidden=false;
    }
    const count = status?statuses[status]:total;
    $("metrics").textContent = (data.more?"200 of ":"")+count.toLocaleString()+(count===1?" row":" rows")+
      (data.allColumns.length>data.fields.length?" · "+data.fields.length+" of "+data.allColumns.length+" columns":"")+" · "+data.ms+" ms";
    $("download").hidden = !!status;
    $("queryPlan").hidden = !!status;
    const bar = $("statuses");
    bar.hidden = !statuses;
    if (!statuses) return;
    bar.replaceChildren();
    function add(text,key) {
      const b = button(text,()=>execute("run",editor.value,key));
      b.setAttribute("aria-pressed",String(key===status));
      bar.append(b);
    }
    add("All rows · "+total.toLocaleString());
    for (const [key,label] of Object.entries(labels)) {
      const n = statuses[key];
      if (!n && key!=="accepted" && key!==status) continue;
      if (key==="other") bar.append(node("span",n.toLocaleString()+" other"));
      else add(n.toLocaleString()+" "+label+(n!==1 && key!=="accepted"?"s":""),key);
    }
    if (status) bar.append(node("p","Preview filter only. Saving keeps all rows."));
  }

  async function advance() {
    if (busy || !preview) return;
    const s=step();
    if (index===0) {
      const demo=s.demo && s.mode==="append" && !s.custom;
      steps[1] ??= prepareStep(s,preview,demo);
      display(1);
      return;
    }
    if (index===2 && saved()) return openProject();
    if (!saved()) {
      validateName(s.name);
      const view = {layer:layer(),name:s.name,sql:editor.value};
      if (catalog(keyOf(view))) throw Error("That view already exists. Choose a new name to keep both.");
      const views = [...state.project.views,view];
      await install({...state.project,views},{focus:keyOf(view),validate:true,guidedSave:true});
      if (!active || step()!==s) return;
      s.saved=view;
    }
    if (index===1) {
      steps[2] ??= summaryStep(catalog(keyOf(s.saved)),preview.stats,s.checking && !s.custom?s.dedup.measure:null);
      display(2);
    } else {
      update();
      $("finish").scrollIntoView({block:"nearest"});
    }
  }
  function expand(open) {
    $("toggleSettings").setAttribute("aria-expanded",String(open));
  }
  $("toggleSettings").onclick=()=>expand($("toggleSettings").getAttribute("aria-expanded")!=="true");
  $("pipeline").onclick=start;
  $("buildExample").onclick=()=>{
    if (steps.length) park();
    start();
  };
  $("next").onclick=()=>advance().catch(e=>{expand(true);problem(e);});
  $("useControls").onclick=()=>{
    archive(step(),index);
    truncate(index+1);
    step().custom=false;
    $("notice").hidden=true;
    generateSQL();
    if (editor.value && !(index===1 && steps[0].custom && step().restored)) execute();
  };
  tabs.forEach((b,i)=>b.onclick=()=>display(i));
  return {get active(){return active;},
    get inspectChecks(){return active && index===1 && step().checking && !step().custom;},
    start,edit,show,clear,invalidate,snapshot,restore,extend,list,reopen,reconcile,
    measure:session=>checkJoin(steps,index,session),
    get summary(){return active && index===2 ? step():null;},
    refreshSummary(){renderControls(index,step(),generateSQL);},
    leave(){visible(false);preview=null;},busy(on){busy=on;update();}};
}
