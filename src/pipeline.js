import { $, button, field, node, paint, problem, textbox } from "./ui.js";
import { keyOf, suggest, validateName } from "./project.js";
import { describeStep, generate, prepareStep, renderControls, sourceStep, summaryStep } from "./pipeline-controls.js";

const titles = ["Source","Prepare","Summarize"];
const headings = ["Choose data","Prepare rows","Summarize data"];
const actions = ["Prepare data","Save Silver & continue","Save Gold"];
const explanations = [
  "Start with a read-only table. Review the rows before preparing them.",
  "Keep the original rows or apply rules below. Save the result as a Silver view.",
  "Choose a calculation and, optionally, a group. Save the answer as a Gold view."
];
const labels = {accepted:"accepted",repeat:"repeat",conflict:"conflict",missing_key:"missing key",
  invalid_measure:"invalid number",other:"other"};

export function pipeline(state,{execute,install,dropResult,enterEditor,openProject,showLineage,importFiles}) {
  const bench = document.querySelector(".workbench");
  const editor = $("sql");
  const tabs = [...$("steps").querySelectorAll("button")].slice(0,3);
  const steps = [];
  let index = 0, active = false, busy = false, preview;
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
    steps.splice(from).forEach((s,i)=>archive(s,from+i));
  }
  function visible(on) {
    active = on;
    bench.classList.toggle("building",on);
    $("steps").hidden = $("builder").hidden = $("mode").hidden = !on;
    $("pipeline").setAttribute("aria-pressed",String(on));
    editor.setAttribute("aria-describedby",on?"mode":"context");
    if (on) document.querySelector('[data-panel="editor"]').setAttribute("aria-pressed","false");
    else {
      $("useControls").hidden = true;
      $("answer").hidden = $("statuses").hidden = $("finish").hidden = true;
      $("download").hidden = false;
      $("run").disabled = $("copy").disabled = false;
      $("run").classList.add("primary");
    }
  }
  function clear(preserve=false) {
    visible(false);
    if (preserve) truncate(0);
    else steps.length=0;
    index=0;
    preview=null;
    for (const id of ["settings","outputName","mode","controlNote","instruction","statuses","finish","toggleSettings","answer"])
      $(id).replaceChildren();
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
    display(index);
  }

  function update() {
    if (!active) return;
    const s = step(), done = index===2 && saved();
    $("toggleSettings").replaceChildren(titles[index]+" settings",node("span",describeStep(index,s)));
    $("settings").disabled = s.custom || busy;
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
      const again = button("New pipeline",()=>{clear(true);start();});
      b.disabled = again.disabled = busy;
      $("finish").replaceChildren(node("strong",keyOf(s.saved)+" saved in this tab"),
        node("span","Save the project to keep the SQL. Select Parquet to keep the rows."),b,again);
    }
    for (const [i,b] of tabs.entries()) {
      b.disabled = busy || i>=index;
      if (i===index) b.setAttribute("aria-current","step");
      else b.removeAttribute("aria-current");
      b.classList.toggle("complete",i<index || (i===index && done));
    }
    for (const b of $("statuses").querySelectorAll("button")) b.disabled = busy;
    $("controlNote").textContent = !preview && !busy && editor.value.trim()?"Run to preview your changes before continuing.":"";
  }
  function invalidate() {
    preview=null;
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
      editor.value=generate(index,s);
      if (editor.value.length>editor.maxLength) throw Error("Choose fewer columns or a shorter query to fit 16,000 characters.");
    } catch (e) {editor.value="";error=e;}
    editor.scrollTop=editor.scrollLeft=0;
    if (editor.value!==s.sql) changed();
    else update();
    if (error) {
      expand(true);
      dropResult("Complete the settings or write SQL to preview these rows.");
      problem(error);
    }
  }
  function edit() {
    step().custom=true;
    changed();
  }

  function display(i) {
    index=i;
    const s = step();
    invalidate();
    $("setupTitle").textContent=headings[i];
    expand(i===0 && !s.demo);
    $("instruction").textContent = i===0 && s.demo?
      "The two cycling exports overlap. Stack the rows, then check which rides appear twice.":explanations[i];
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
      editor.value=s.sql;
      editor.scrollTop=editor.scrollLeft=0;
      paint();
      update();
    }
    window.scrollTo(0,0);
    $("builder").scrollTop=0;
    $("setup").scrollTop=0;
    if (editor.value && !s.custom) execute();
    else if (s.custom) editor.focus({preventScroll:true});
  }

  function show(data,status) {
    preview=data;
    const {total,statuses} = data.stats;
    const s = step();
    if (index===2 && !s.custom && !s.group && data.rows.length===1) {
      const value = data.rows[0][0];
      const metric = s.measure==="dv_value" && s.checkedMeasure ? s.checkedMeasure : s.measure;
      const answer = $("answer");
      const formatted = String(value).replace(/(\.\d*?)0+$/,"$1").replace(/\.$/,"");
      const sample = steps[1].demo && s.checkedMeasure==="miles" && s.measure==="dv_value" && s.operation==="sum"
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
    if (steps.length) clear(true);
    start();
  };
  $("next").onclick=()=>advance().catch(e=>{expand(true);problem(e);});
  $("useControls").onclick=()=>{
    archive(step(),index);
    truncate(index+1);
    step().custom=false;
    $("notice").hidden=true;
    generateSQL();
    if (editor.value) execute();
  };
  tabs.forEach((b,i)=>b.onclick=()=>display(i));
  return {get active(){return active;},
    get inspectChecks(){return active && index===1 && step().checking && !step().custom;},
    start,edit,show,clear,invalidate,
    leave(){visible(false);preview=null;},busy(on){busy=on;update();}};
}
