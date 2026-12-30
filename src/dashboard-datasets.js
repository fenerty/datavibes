import {catalogKey} from "./dashboard-source.js";
import {action,button,dismiss,field,grid,modal,node,select,textbox} from "./ui.js";
import {datasetInputs,savedParameters} from "./dashboard-parameters.js";
import {markers} from "./parameters.js";
import {datasetKey,readDatasets,bindings,datasetBindings} from "./dashboard-data.js";
import {validateBoards} from "./dashboard-model.js";
import {keyOf,queryOf} from "./project.js";

// Only the applied definition is part of the dashboard. A draft remains
// in this tab across trips to the canvas, never in a saved project.
const drafts=new WeakMap();
export const hasDatasetDraft=board=>drafts.has(board);
export function editDatasets(container,board,tables,{runBatch,stop,apply,preferred,draftChanged,calculations}){
  const items=board.datasets || [];
  const nav=node("nav"),body=node("div",null,"dvQuery");
  container.replaceChildren(nav,body);
  nav.setAttribute("aria-label","Dashboard datasets");
  nav.addEventListener("focusin",({target})=>{
    if(nav.scrollWidth>nav.clientWidth && target.matches("button:focus-visible"))
      target.scrollIntoView({block:"nearest",inline:"nearest"});
  });
  const blank=()=>{
    const starter=tables.find(t=>keyOf(t)===catalogKey(board.source));
    let name="dataset_1";
    for(let n=2;items.some(d=>d.name===name);n++) name="dataset_"+n;
    return {name,sql:queryOf(starter),key:keyOf(starter)};
  };
  const existing=d=>({item:d,name:d.name,sql:d.sql,key:d.depends[0],
    parameters:d.parameters?.map(({name,type})=>({name,type})),defaults:datasetBindings(d),
    bind:!!d.parameters || !markers(d.sql).length});
  const first=items.find(d=>datasetKey(d)===preferred) || items[0];
  let current=drafts.get(board) || (first?existing(first):blank());
  function keepDraft(keep){
    const before=drafts.has(board);
    if(keep) drafts.set(board,current);
    else drafts.delete(board);
    if(before!==keep) draftChanged();
  }
  function choose(next){
    if(current.item===next.item) return;
    const change=()=>{keepDraft(false);current=next;render();};
    if(!drafts.has(board)) return change();
    modal("Discard dataset edits?",node("p","The draft for "+current.name+" has not been applied."));
    action("Keep editing",dismiss);
    action("Discard",()=>{dismiss();change();},"remove");
  }
  function render(){
    const old=current.item;
    const add=button("Add dataset",()=>choose(blank()),"dashAdd");
    add.disabled=items.length>=8;
    add.setAttribute("aria-pressed",String(!old));
    nav.replaceChildren(node("strong","Datasets"),add);
    for(const item of items){
      const b=button(item.name,()=>choose(existing(item)));
      b.title=item.name;
      b.setAttribute("aria-pressed",String(item===old));
      nav.append(b);
    }
    const manage=button("Calculations",()=>calculations(applied,old && datasetKey(old)),"dvCalculations");
    const statusNote=node("div",null,"dvCalculationStatus");
    statusNote.setAttribute("role","status");
    nav.append(manage);
    let syncUsage;
    function applied(previous,item){
      syncUsage?.();
      manage.focus();
      const action=!item?"removed":previous?"updated":"added";
      const tip=!item?"":item.kind==="measure"?"On Canvas, choose Calculation → Custom measure.":"On Canvas, group or filter by this field.";
      statusNote.textContent=(item || previous).name+" "+action+". "+tip;
    }
    const name=textbox(current.name);
    name.readOnly=!!old;
    const source=select(tables.map(t=>[keyOf(t),keyOf(t)]),current.key);
    const sql=node("textarea");
    sql.setAttribute("aria-label","Dataset SQL");
    sql.maxLength=12000;sql.spellcheck=false;sql.value=current.sql;
    const top=node("div",null,"dashRow");
    top.append(field("Dataset name",name));
    const hint=node("small","Start with a table or view or edit the SELECT. Type :name for a parameter. Preview with Ctrl + Enter or ⌘ + Enter.");
    const controls=node("div",null,"dashRow");
    const status=node("small",null,"dvStatus"),preview=node("div",null,"dvResult");
    status.setAttribute("role","status");
    const inputs=datasetInputs(current,sql,edited);
    const toolbar=node("div",null,"dashRow dvDatasetTools");
    toolbar.append(hint,inputs.insert);
    let checked;
    function edited(){
      checked=undefined;
      save.disabled=true;
      current.name=name.value;current.sql=sql.value;
      inputs.sync();
      keepDraft(true);
      preview.replaceChildren();
      status.textContent="Only in this tab · Run preview to check your edits";
      status.classList.remove("warning");
    }
    function error(e){
      status.classList.add("warning");
      status.textContent=e.message;
    }
    const run=button("Run preview",async()=>{
      if(controls.dataset.running) return;
      let parameters;
      try{parameters=inputs.bind();}
      catch(e){error(e);return;}
      controls.dataset.running="true";
      const fromEditor=document.activeElement===sql;
      nav.inert=toolbar.inert=top.inert=sql.inert=inputs.box.inert=true;
      run.disabled=save.disabled=true;halt.hidden=false;
      checked=undefined;
      status.classList.remove("warning");
      status.textContent="Running preview…";
      preview.replaceChildren();
      try{
        const result=await runBatch(async(read,closed,worker)=>{
          const parsed=await worker.request({op:"dashboardDataset",sql:sql.value,parameters});
          const [item]=readDatasets([{name:name.value.trim(),...parsed,
            ...(parameters?{parameters:savedParameters(parameters)}:{})}]);
          if(items.some(d=>d!==old && d.name===item.name)) throw Error("Choose a different dataset name.");
          const datasets=old?items.map(d=>d===old?item:d):[...items,item];
          validateBoards({active:0,items:[{...board,datasets}]},tables);
          const answer=await read(item.sql,parameters);
          return {datasets,answer};
        },"Previewing dataset…");
        if(!container.contains(body) || !body.contains(run)) return;
        const {fields,types,rows,more}=result.answer;
        preview.append(grid(fields,rows,types));
        status.textContent=(more?"First ":"")+rows.length+(rows.length===1?" row":" rows")+" · "+fields.length+(fields.length===1?" column":" columns");
        const item=result.datasets.find(d=>d.name===name.value.trim());
        if(old && old.sql===item.sql && JSON.stringify(old.parameters)===JSON.stringify(item.parameters) &&
            JSON.stringify(old.columns)===JSON.stringify(item.columns) &&
            JSON.stringify(old.depends)===JSON.stringify(item.depends)){
          keepDraft(false);
          status.textContent+=" · No changes";
        }else{
          keepDraft(true);
          status.textContent+=" · Only in this tab until you "+(old?"apply changes":"create the dataset");
          checked=result.datasets;
          save.disabled=false;
        }
      }catch(e){error(e);}
      finally{
        nav.inert=toolbar.inert=top.inert=sql.inert=inputs.box.inert=false;
        run.disabled=false;halt.hidden=true;delete controls.dataset.running;
        if(document.activeElement===document.body || document.activeElement===halt)
          (fromEditor || !checked?sql:save).focus({preventScroll:true});
        if(status.isConnected) status.scrollIntoView({block:"nearest"});
      }
    },"dashPrimary");
    const halt=button("Stop",stop);halt.hidden=true;
    const save=button(old?"Apply changes":"Create dataset",()=>{
      if(!checked) return;
      const commit=reset=>{
        try{apply(checked,reset);keepDraft(false);}
        catch(e){error(e);}
      };
      if(old && board.exportSettings?.widgets.some(({index})=>board.widgets[index].source===datasetKey(old))){
        modal("Review export change",node("p","This dataset is used in a saved export. Applying changes to its SQL or defaults clears the export settings so you can review the new results."));
        action("Cancel",dismiss);
        action("Apply and clear settings",()=>{dismiss();commit(true);},"accent");
      }else commit(false);
    });
    save.disabled=true;
    sql.onkeydown=e=>{
      if(e.key==="Enter" && (e.ctrlKey || e.metaKey)){e.preventDefault();run.click();}
    };
    sql.oninput=name.oninput=edited;
    if(!old){
      top.append(field("Start from",source));
      source.onchange=()=>{
        const set=()=>{current.key=source.value;sql.value=queryOf(tables.find(t=>keyOf(t)===current.key));edited();};
        if(sql.value===queryOf(tables.find(t=>keyOf(t)===current.key))) return set();
        const key=source.value;
        source.value=current.key;
        modal("Replace the query?",node("p","Use the starter SQL for "+key+" in this draft."));
        action("Cancel",dismiss);
        action("Replace SQL",()=>{dismiss();source.value=key;set();},"accent");
      };
    }
    const reset=button("Discard edits",()=>{
      if(controls.dataset.running) return;
      keepDraft(false);current=old?existing(old):blank();render();
    },"linkAction");
    controls.append(run,halt,save,reset);
    if(old){
      const key=datasetKey(old);
      const used=()=>board.widgets.some(w=>w.source===key) || board.filters.some(f=>bindings(f).some(m=>m.source===key)) ||
        board.calculations?.some(c=>c.source===key);
      const remove=button("Delete dataset",()=>{
        if(controls.dataset.running) return;
        modal("Delete "+old.name+"?",node("p","This removes the dataset from this dashboard. Source tables and views are unchanged."));
        action("Cancel",dismiss);
        action("Delete dataset",()=>{apply(items.filter(d=>d!==old),false);keepDraft(false);dismiss();},"remove");
      },"linkAction");
      syncUsage=()=>{
        remove.disabled=!!used();
        remove.title=remove.disabled?"Move or remove connected visualizations, filters and calculations first.":"";
      };
      syncUsage();
      controls.append(remove);
    }
    if(drafts.has(board)) edited();
    body.replaceChildren(statusNote,top,toolbar,sql,inputs.box,controls,status,preview);
    (old?sql:name).focus({preventScroll:true});
  }
  render();
}
