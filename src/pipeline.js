import {formulaErrors} from "./pipeline-formula-controls.js";
import {relationKind,schemaNames} from "./schemas.js";
import {committed,copyParent,siblings,pipelineGraph,stepPreview,inputChoices} from "./pipeline-branches.js";
import { action, modal, dismiss, $, button, field, node, paint, problem, select, textbox } from "./ui.js";
import { keyOf, suggest, validateName } from "./project.js";
import { describeStep, generate, prepareStep, renderControls, sourceStep, summaryStep } from "./pipeline-controls.js";
import { snapshotPipeline, maxOtherPipelines, maxDrafts } from "./workspace.js";
import { rebind } from "./resume.js";
import { checkJoin, inputHint, renderInputs, showImpact, stepLabels } from "./pipeline-flow.js";

const titles = ["Source","Prepare","Summarize"];
const headings = ["Choose data","Prepare rows","Summarize data"];
const actions = ["Prepare data","Save Silver & continue","Save Gold"];
const explanations = [
  "Choose a file table or combine several. Expand an input to inspect its columns.",
  "Keep the original rows or apply rules below. Save the result as a Silver view.",
  "Add calculations and group rows to create a Gold view."
];
const labels = {accepted:"accepted",repeat:"repeat",conflict:"conflict",missing_key:"missing key",
  invalid_measure:"invalid number",other:"other"};

export function pipeline(state,{returnToPanel,execute,install,runBatch,dropResult,keepPreview,createSchema,showSQL,enterEditor,openProject,showLineage,importFiles,createDashboard}) {
  const bench = document.querySelector(".workbench");
  const editor = $("sql");
  const tabs = [...$("steps").querySelectorAll("button")].slice(0,3);
  const steps = [], others = [];
  const full=()=>others.length>=maxOtherPipelines;
  const limit="This workspace has "+maxOtherPipelines+" other pipelines. Use Project → Remove path to make room.";
  let graph=false,afterRun;
  function restoreFocus(selector){
    if(busy) afterRun=selector;
    else document.querySelector(selector)?.focus({preventScroll:true});
  }
  const comparison=stepPreview(runBatch,()=>{
    drawGraph();
    if(comparison.selected===undefined && active && !preview && !step().custom && editor.value && !busy) execute();
  });
  let index = 0, active = false, busy = false, preview, downstream;
  const step = () => steps[index];
  const layer = () => step().layer || (index===1?"silver":"gold");
  const catalog = key => state.catalog.find(t=>keyOf(t)===key);
  const saved = () => committed(step()) && step().sql===editor.value;
  const unused = name => suggest(name,new Set([...state.catalog.filter(t=>t.layer===layer()).map(t=>t.name),
    ...others.map(item=>item.steps[index]?.name).filter(Boolean)]));

  // A step is a one-way generator. Preserve hand-written SQL as a regular
  // draft before returning to generated SQL or rebuilding dependent steps.
  function archive(s,i,{keepSaved=false}={}) {
    if (!s.sql?.trim() || (!keepSaved && s.sql===s.saved?.sql) || state.drafts.some(d=>d.sql===s.sql)) return;
    if(state.drafts.length>=maxDrafts) return;
    const title = (s.custom?"Custom ":"Pipeline ")+titles[i];
    const hint=s.layer || (i===2?"gold":"silver");
    state.drafts.push({title,name:s.name,sql:s.sql,original:s.sql,
      layer:(hint!=="bronze" || state.project.schemas) && schemaNames(state.project).includes(hint)?hint:undefined});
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
    $("flowView").hidden=!on;
    if(!on){$("flowGraph").hidden=true;comparison.reset();}
    bench.classList.toggle("building",on);
    $("run").textContent="Run";
    $("run").setAttribute("aria-label","Run");
    $("steps").hidden = $("builder").hidden = $("mode").hidden = !on;
    $("pipeline").setAttribute("aria-pressed",String(on));
    editor.setAttribute("aria-describedby",on?"mode":"context");
    if (on) document.querySelector('[data-panel="editor"]').setAttribute("aria-pressed","false");
    else {
      editor.readOnly=busy;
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
    graph=false;
    index=0;
    preview=null;
    for (const id of ["settings","outputName","mode","controlNote","instruction","statuses","finish","toggleSettings","answer","pipelineInputs"])
      $(id).replaceChildren();
  }

  function bundle() {
    return {steps:steps.slice(),index,graph,expanded:$("toggleSettings").getAttribute("aria-expanded")==="true"};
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
    graph=!!current.graph;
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
  function removePath(position) {
    if(busy || !others[position]) throw Error("Select an existing pipeline.");
    others.splice(position,1);
    update();
    drawGraph();
  }
  function list() {
    return others.map(({steps,index},i)=>{
      const last=steps.at(-1);
      const label=last.layer && (steps.length>1 || last.saved)?keyOf(last):last.name && steps.length>1?last.name:keyOf(steps[0].first);
      const source=steps.length>1?" · "+keyOf(steps[0].first):"";
      return (i+1)+". "+label+source+" · "+titles[index]+(steps[index].custom?" · Custom SQL":"");
    });
  }
  function extend(catalog,imported,guided=false) {
    // Adding a view or file leaves existing bindings valid. Keep the same
    // object identities for the selected sources and append membership.
    for (const item of [...others,bundle()]) {
      const source=item.steps[0];
      if (!source) continue;
      const additions=catalog.filter(t=>(source.layer || relationKind(t)==="table") && !source.tables.some(x=>keyOf(x)===keyOf(t)));
      source.tables=source.tables.concat(additions);
      source.right ??= source.tables.find(t=>t!==source.first);
    }
    if (imported) park();
    else if (active && !guided) visible(false);
  }

  // Stage catalog edits before retiring the old session. An editor revision
  // becomes the linked step's custom SQL, keeping its controls available.
  async function reconcile(project,catalog,session,edit) {
    const removed=project.views.length<state.project.views.length || project.sources.length<state.project.sources.length;
    const drafts=[];
    async function adapt(item) {
      const raw=snapshotPipeline(item);
      if (!raw) return null;
      for (const [i,s] of item.steps.entries()) {
        if (!s.saved || project.views.includes(s.saved)) continue;
        const revised=project.views.find(v=>keyOf(v)===keyOf(s.saved));
        if(edit && edit.view===revised && (s===step() || i===1 && committed(s))){
          // Propagate the validated controls, not just SQL, to every linked
          // summary. Never replace a sibling's unfinished customization.
          const replacement=snapshotPipeline(bundle()).steps;
          if(i===1) raw.steps[0]=replacement[0];
          raw.steps[i]={...replacement[i],name:revised.name,saved:keyOf(revised)};
        }
        else if (!revised) raw.steps[i].saved=null;
        else if (committed(s) && s.sql!==revised.sql)
          raw.steps[i].customSql=revised.sql;
      }
      const source=raw.steps[0];
      if (removed && source.mode!=="append") {
        source.others=source.others.filter(k=>catalog.some(t=>keyOf(t)===k));
      }
      if (removed && !["left","inner"].includes(source.mode) && !catalog.some(t=>keyOf(t)===source.right)) {
        const other=catalog.find(t=>(source.layer || relationKind(t)==="table") && keyOf(t)!==source.first);
        source.right=other?keyOf(other):null;
        source.rightKey="";
        delete source.rightSum;
        delete source.leftKey2;
        delete source.rightKey2;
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

  function begin(key,flexible){
    const files=state.catalog.filter(t=>relationKind(t)==="table");
    const demo=!!state.tutorial && files.length===2 && flexible!==true;
    // Retain the starter for Cycling and projects with the original implicit schemas.
    const custom=flexible ?? (!files.length || !demo && (!!state.project.schemas || catalog(key)?.kind==="view"));
    const source=sourceStep(custom?state.catalog.slice():files,demo?"":key,demo && !custom);
    steps.push(source);
    if(custom) {
      source.layer=source.first.layer;
      source.name=unused("source_rows");
    }
  }
  function startFrom(key,flexible=true){
    if(busy) return;
    if(steps.length && full()) return problem(Error(limit));
    if(steps.length) park();
    begin(key,flexible);
    start();
    restoreFocus("#settings select");
  }
  function start(afterEdit=false) {
    if (!steps.length) {
      if (!state.catalog.length) return importFiles();
      begin(state.selected);
    }
    if (active) return;
    enterEditor();
    visible(true);
    const expanded=$("toggleSettings").getAttribute("aria-expanded")==="true";
    const resumed=steps[index].sql!==undefined;
    display(index);
    if (resumed) expand(expanded);
    if(afterEdit===true) restoreFocus(graph?"#flowGraph [aria-current]":"#sql");
  }

  function drawGraph(){
    const host=$("flowGraph");
    $("flowSql").setAttribute("aria-pressed",String(!graph));
    $("flowMap").setAttribute("aria-pressed",String(graph));
    host.hidden=!active || !graph;
    if(host.hidden){host.replaceChildren();return;}
    const focused=host.contains(document.activeElement);
    host.replaceChildren(pipelineGraph(steps,index,others,state.catalog,pick,comparison.selected));
    if(focused) host.querySelector("[aria-current]")?.focus({preventScroll:true});
  }
  function pick(target){
    if(busy) return;
    if(target.path){
      const i=others.indexOf(target.path);
      if(i<0) return;
      others.splice(i,1);
      if(steps[2]) others.push({...bundle(),index:2});
      steps.length=0;
      load(target.path);
      graph=true;
    }
    if(target.input!==undefined){
      if(index!==0) display(0,false);
      comparison.select(target.input);
    }else if(target.path || target.index!==index) display(target.index);
    else comparison.select(-1);
    if($("toggleSettings").offsetWidth) expand(false);
    restoreFocus("#flowGraph [aria-current]");
  }
  function branch(){
    if(busy || !preview || !committed(steps[1])) return;
    if(steps[2]){
      if(full()) return problem(Error(limit));
      const copy=copyParent(steps);
      others.push({...bundle(),index:2});
      steps.splice(0,steps.length,...copy);
    }
    const p=steps[1];
    steps.push(summaryStep(catalog(keyOf(p.saved)),{},p.checking && !p.custom?p.dedup.measure:null,p.custom?undefined:p.formulas));
    if(p.layer) steps[2].layer=p.layer;
    graph=true;
    display(2);
    expand(true);
    if(busy) afterRun="#outputName input";
    else $("outputName").querySelector("input").select();
  }
  function reviewUpdate(){
    const s=step(),focus=keyOf(s.saved);
    const view={...s.saved,sql:s.sql};
    const views=state.project.views.map(v=>keyOf(v)===focus?view:v);
    const consumers=state.catalog.filter(t=>t.depends?.includes(focus));
    modal("Update "+focus+"?",node("p","Replace the saved SQL for "+focus+". This updates the existing view and refreshes its dependents."),
      node("p",consumers.length?"Dependent views · "+consumers.map(keyOf).join(", "):
        "Dashboards and queries that use this view will read its new results."),
      node("pre",view.sql,"readout"));
    action("Cancel",dismiss);
    action("Update view",()=>install({...state.project,views},{focus,validate:true,pipelineEdit:{view}}),"accent");
  }
  function actionsForStep(){
    const host=$("flowActions");
    host.replaceChildren();
    if(step().custom) host.append(node("p","Custom SQL sets the inputs and output. Visual controls are paused.","explain"));
    if(index>0 && committed(steps[1]) && (steps[2] || siblings(steps,others).length)) {
      const fork=button("+ Branch",branch);
      fork.disabled=!preview;
      host.append(fork);
    }
    if(step().saved && layer()===step().saved.layer && step().saved.sql!==step().sql){
      const change=button("Update "+keyOf(step().saved),reviewUpdate);
      change.disabled=!preview;
      host.append(change);
    }
    if(index===2 && committed(step()) && layer()==="gold"){
      const view=state.project.views.find(v=>keyOf(v)===keyOf(step().saved));
      const line=node("label",null,"check"),toggle=node("input");
      toggle.type="checkbox";
      toggle.checked=!!view?.reuse;
      toggle.onchange=async()=>{
        try{
          await runBatch(async(_request,_closed,worker)=>{
            await worker.request({op:"reuse",key:keyOf(view),enabled:toggle.checked});
            if(toggle.checked) view.reuse=true;
            else delete view.reuse;
            step().saved=view;
          },"Updating reuse…");
          await execute();
        }catch(e){problem(e);}
        if(active && document.activeElement===document.body) host.querySelector("input")?.focus({preventScroll:true});
      };
      line.append(toggle,"Reuse result in memory");
      host.append(line,node("p","For eligible small results in pipeline previews, catalog samples and dashboards. Refresh or Stop clears the copy.","explain"));
    }
    host.inert=busy;
    host.hidden=!host.childElementCount;
  }
  $("flowSql").onclick=()=>{graph=false;drawGraph();paint();};
  $("flowMap").onclick=()=>{graph=true;drawGraph();};

  function update() {
    if (!active) return;
    const s = step(), done = (index===2 || s.layer) && saved() && !!preview;
    $("flowGraph").inert=$("flowPreview").inert=$("flowView").inert=busy;
    actionsForStep();
    $("toggleSettings").replaceChildren(titles[index]+" settings",node("span",describeStep(index,s)));
    // An edit upstream parks the old path before replacing its steps.
    const locked=full() && index+1<steps.length;
    editor.readOnly=busy || locked;
    $("settings").disabled = s.custom || busy || locked;
    $("pipelineInputs").inert=busy || locked;
    for(const field of $("outputName").querySelectorAll("select,input")) field.disabled=busy || locked;
    if($("saveSource")) $("saveSource").disabled=busy || locked || !preview || !!done;
    $("useControls").hidden = !s.custom;
    $("useControls").disabled = busy || locked;
    $("mode").textContent = s.custom?"Custom SQL":"Generated SQL";
    $("mode").append(node("span",s.custom?"Controls paused · Returning saves a draft in SQL editor":"Editable"));
    $("next").textContent = index===0?actions[0]:done?(index===1?"Summarize":"Save project"):s.layer?"Save view":actions[index];
    $("next").disabled = busy || !preview;
    $("run").classList.toggle("primary",busy || !preview);
    $("run").disabled = $("copy").disabled = !busy && !editor.value.trim();
    $("finish").hidden = !done;
    if (done) {
      const b = button("View lineage",()=>showLineage(keyOf(s.saved)));
      const dashboard = button("Create dashboard",()=>createDashboard(keyOf(s.saved)));
      const again = button("New pipeline",()=>{if(full()) return problem(Error(limit));park();start();});
      const more=s.layer?button("Transform further",()=>startFrom(keyOf(s.saved))):button("Add summary branch",branch);
      b.disabled = again.disabled = dashboard.disabled = more.disabled = busy;
      $("finish").replaceChildren(node("strong",keyOf(s.saved)+" saved in this tab"),
          node("span",index===0?"Transform further starts from this view. Prepare data uses the source SQL.":"Save the project to keep your work."),dashboard,more,b,again);
    }
    stepLabels(tabs,steps,index);
    for (const [i,b] of tabs.entries()) {
      b.disabled = busy || i===index || !steps[i];
      b.classList.toggle("complete",i+1<steps.length || committed(steps[i]));
    }
    for (const b of $("statuses").querySelectorAll("button")) b.disabled = busy;
    $("controlNote").textContent = locked?limit:!index && !s.custom && inputHint(s) ||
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
  function invalidateOutput(message) {
    preview=null;
    comparison.reset();
    showImpact(null,null);
    $("notice").hidden=true;
    $("statuses").hidden=true;
    $("answer").hidden=true;
    $("statuses").replaceChildren();
    if(message && keepPreview(message)) return;
    $("download").hidden=false;
    dropResult("Run to preview these rows.");
  }
  function changed() {
    truncate(index+1);
    const s = step();
    if (s.autoFork && s.sql!==editor.value && s.saved?.sql===editor.value) {
      s.name=s.saved.name;
      delete s.autoFork;
      $("outputName").querySelector("input").value=s.name;
    } else if (s.saved && layer()===s.saved.layer && s.name===s.saved.name && s.saved.sql!==editor.value) {
      s.autoFork=true;
      s.name=unused(s.name);
      $("outputName").querySelector("input").value=s.name;
    }
    invalidateOutput(s.custom || index>0?"Previous run · Step edited":null);
    s.sql=editor.value;
    delete s.observed;
    comparison.show(inputChoices(steps,index,state.catalog));
    drawGraph();
    paint();
    update();
    inputs();
  }
  function markAggregateError(error) {
    const rows=$("settings").querySelectorAll(".aggregateRow");
    const invalid=error?.aggregateIndex;
    const name=step().aggregates[invalid]?.as.trim().toLowerCase();
    for (const [i,row] of rows.entries()) {
      const alias=row.querySelector("input");
      const failed=i===invalid || name && alias.value.trim().toLowerCase()===name;
      row.querySelector(".warning")?.remove();
      if (failed) {
        const message=node("div",error.message,"warning");
        message.id="aggregate-error-"+i;
        row.append(message);
        alias.setAttribute("aria-invalid","true");
        alias.setAttribute("aria-describedby",message.id);
      } else {
        alias.removeAttribute("aria-invalid");
        alias.removeAttribute("aria-describedby");
      }
    }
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
    if (editor.value!==s.sql || error) changed();
    else {update();inputs();}
    if (s.aggregates) markAggregateError(error);
    if (s.formulas) {
      // A newly added row prompts for inputs before showing validation errors.
      const f=s.formulas[error?.formulaIndex];
      const waiting=f && ((error.formulaField==="left" && !f.left) ||
        (error.formulaField==="right" && !f.right.column) ||
        (error.formulaField==="number" && !f.right.number.trim()));
      formulaErrors($("settings"),waiting?null:error);
      if(waiting) return;
    }
    if (error) {
      expand(true);
      if($("previousRun").hidden) dropResult("Complete the settings or write SQL to preview these rows.");
      if (index!==0 || !inputHint(s)) problem(error);
    }
  }
  function edit() {
    if (step().aggregates) markAggregateError();
    if (step().formulas) formulaErrors($("settings"));
    step().custom=true;
    changed();
  }

  function display(i,auto=true) {
    index=i;
    downstream=i+1<steps.length ? {graph,steps:structuredClone(steps),index:steps.length-1,expanded:false}:null;
    const s = step();
    invalidateOutput();
    $("setupTitle").textContent=headings[i];
    expand(!s.demo && (i===0 || (i===1 && s.provenance && !s.sql)));
    $("instruction").textContent = s.layer?[
      "Start from a table or view. Prepare rows or save the source directly.",
      "Save a detail view, then choose whether to summarize it.",
      "Choose fields and calculations for the summary view."
    ][i]:i===0 && s.demo?
      "The two cycling exports overlap. Stack the rows, then check which rides appear twice.":
      i===1 && s.provenance?"Appended rows can overlap. Use Check repeats to count each record once in Gold.":explanations[i];
    const output=$("outputName");
    output.replaceChildren();
    if (!i && state.catalog.some(t=>relationKind(t)==="table")) {
      const style=select([["views","Flexible views"],["layers","Medallion starter"]],s.layer?"views":"layers");
      style.onchange=()=>{
        const flexible=style.value==="views";
        style.value=s.layer?"views":"layers";
        // Keep any existing work as a separate, editable path.
        if (!s.saved && !s.custom && steps.length===1 && !s.demo && s.mode==="single") {
          steps.length=0;
          visible(false);
        }
        startFrom(keyOf(s.first),flexible);
      };
      output.append(field("Pipeline type",style));
    }
    if (i>0 || s.layer) {
      s.name ??= unused(i===1?(s.demo?"rides_clean":"prepared"):"summary");
      const name=textbox(s.name);
      name.maxLength=63;
      name.oninput=()=>{
        delete s.autoFork;
        s.name=name.value.trim();
        truncate(i+1);
        drawGraph();
        $("notice").hidden=true;
        update();
      };
      if(s.layer){
        const destination=select([...schemaNames(state.project).map(n=>[n,n]),["+","+ Create schema"]],s.layer);
        destination.onchange=()=>{
          if(destination.value==="+"){
            destination.value=s.layer;
            return createSchema(schema=>{
              destination.add(new Option(schema,schema),destination.options.length-1);
              destination.value=schema;
              destination.onchange();
              destination.focus();
            });
          }
          s.layer=destination.value;
          truncate(i+1);
          drawGraph();
          update();
        };
        const row=node("div",null,"flowDestination");
        row.append(field("Schema",destination),field("View name",name));
        if(!i){
          const details=node("details");
          const save=button("Save view",()=>saveOutput().catch(problem));
          save.id="saveSource";
          details.append(node("summary","Save source as view"),row,save);
          output.append(details);
        }else output.append(row);
      }else output.append(field(i===1?"Silver view name":"Gold view name",name));
    }
    renderControls(i,s,generateSQL);
    if (s.sql===undefined || (s.formulas && !s.sql && !s.custom)) generateSQL();
    else {
      showSQL(s,s.sql);
      editor.scrollTop=editor.scrollLeft=0;
      paint();
      update();
      inputs();
    }
    drawGraph();
    comparison.show(inputChoices(steps,i,state.catalog));
    window.scrollTo(0,0);
    $("builder").scrollTop=0;
    $("setup").scrollTop=0;
    if (auto && editor.value && !s.custom && !(i===1 && steps[0].custom && s.restored)) execute();
    else if (s.custom && !graph) editor.focus({preventScroll:true});
  }

  function show(data,status) {
    preview=data;
    if(step().custom) step().observed=data.depends;
    comparison.show(inputChoices(steps,index,state.catalog),data);
    drawGraph();
    showImpact(steps[0],data.join);
    if (steps.slice(0,index+1).some(s=>s.custom)) inputs();
    const {total,statuses} = data.stats;
    const s = step();
    if (index===2 && !s.custom && s.aggregates && !s.group && data.rows.length===1) {
      const answer=$("answer");
      answer.replaceChildren();
      for (const [i,a] of s.aggregates.entries()) {
        if (i) answer.append(" · ");
        const value=data.rows[0][i];
        answer.append(a.as.trim()+" ",node("strong",value===null?"No valid numbers":String(value).replace(/(\.\d*?)0+$/,"$1").replace(/\.$/,"")));
      }
      if (s.checked) answer.append(" · Accepted rows only");
      answer.hidden=false;
    } else if (index===2 && !s.custom && !s.group && data.rows.length===1) {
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

  async function saveOutput(){
    if (busy || !preview || saved()) return;
    const s=step();
    validateName(s.name);
    const view={layer:layer(),name:s.name,sql:editor.value};
    if (catalog(keyOf(view))) throw Error("That name is already in use. Choose a new view name.");
    const project={...state.project,views:[...state.project.views,view]};
    if(s.layer==="bronze" && !project.schemas) project.schemas=[...schemaNames(project)];
    if(!s.layer && project.schemas) project.schemas=[...new Set([...project.schemas,"bronze","silver","gold"])];
    const installed=await install(project,{focus:keyOf(view),validate:true,guidedSave:true});
    if (!installed || !active || step()!==s) return;
    s.saved=view;
    delete s.autoFork;
    if(s.layer || index===2){
      comparison.select(-1);
      if(index===0){renderControls(index,s,generateSQL);inputs();}
      update();
      drawGraph();
      if(graph && $("toggleSettings").offsetWidth) expand(false);
      $("finish").querySelector("button")?.focus({preventScroll:true});
      $("finish").scrollIntoView({block:"nearest"});
    }
  }
  async function advance() {
    if (busy || !preview) return;
    const s=step();
    if (index===0) {
      const demo=s.demo && s.mode==="append" && !s.custom;
      if(!steps[1]){
        steps[1]=prepareStep(s,preview,demo);
        if(s.layer) steps[1].layer=s.layer;
      }
      display(1);
      restoreFocus("#outputName input");
      return;
    }
    if (index===2 && saved()) return openProject();
    if (!saved()) {
      await saveOutput();
      if(s.layer || !active || step()!==s || !saved()) return;
    }
    if (index===1) {
      if(!steps[2]){
        steps[2]=summaryStep(catalog(keyOf(s.saved)),preview.stats,s.checking && !s.custom?s.dedup.measure:null,s.custom?undefined:s.formulas);
        if(s.layer) steps[2].layer=s.layer;
      }
      display(2);
      restoreFocus("#outputName input");
    }
  }
  function expand(open) {
    $("toggleSettings").setAttribute("aria-expanded",String(open));
  }
  $("toggleSettings").onclick=()=>expand($("toggleSettings").getAttribute("aria-expanded")!=="true");
  $("pipeline").onclick=()=>{
    if (active) return returnToPanel();
    start();
  };
  $("buildExample").onclick=()=>{
    if (steps.length && full()) return problem(Error(limit));
    if (steps.length) park();
    start();
  };
  $("next").onclick=()=>advance().catch(e=>{expand(true);problem(e);});
  $("useControls").onclick=()=>{
    // The user can now replace the saved view with the generated SQL.
    if(state.drafts.length>=maxDrafts && !state.drafts.some(d=>d.sql===step().sql))
      return problem(Error("Close an unused SQL draft before returning to controls."));
    archive(step(),index,{keepSaved:true});
    truncate(index+1);
    step().custom=false;
    $("notice").hidden=true;
    generateSQL();
    if (editor.value && !(index===1 && steps[0].custom && step().restored)) execute();
  };
  tabs.forEach((b,i)=>b.onclick=()=>display(i));
  return {get active(){return active;},
    get inspectChecks(){return active && index===1 && step().checking && !step().custom;},
    start,startFrom,edit,show,clear,snapshot,restore,extend,list,reopen,reconcile,removePath,
    checkImport(){if(steps.length && full()) throw Error(limit);},
    invalidate(){
      invalidateOutput("Previous run · Running…");
      // The output may fail or be stopped. Keep valid inputs inspectable.
      comparison.show(inputChoices(steps,index,state.catalog));
      drawGraph();
    },
    measure:session=>checkJoin(steps,index,session),
    get reuseKey(){return active && index===2 && layer()==="gold" && saved() && catalog("gold."+step().name) &&
      state.project.views.find(v=>keyOf(v)==="gold."+step().name)?.reuse ? "gold."+step().name:null;},
    get summary(){return active && index===2 ? step():null;},
    refreshSummary(){renderControls(index,step(),generateSQL);},
    leave(){visible(false);preview=null;},busy(on){
      busy=on;
      update();
      if(!on && afterRun){
        if(active && document.activeElement===document.body){
          const el=document.querySelector(afterRun);
          el?.focus({preventScroll:true});
          if(afterRun==="#outputName input") el?.select();
        }
        afterRun=null;
      }
    }};
}
