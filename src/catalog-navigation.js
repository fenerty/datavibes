import {$,button,node} from "./dom.js";
import {keyOf} from "./project.js";

// One result per relation. Prefer an exact column match over a substring
// and explain metadata hits without putting source values in search.
export function catalogMatches({project,catalog},text) {
  const term=text.trim().toLowerCase();
  if (!term) return catalog.map(t=>({t}));
  const includes=value=>value?.toLowerCase().includes(term);
  const notes=new Map();
  for (const entry of project.annotations || []) {
    const tag=entry.tags?.find(includes);
    if (!tag && !includes(entry.description)) continue;
    const reason=tag?"Tag · "+tag:"Description";
    if (!notes.has(entry.table) || entry.column===undefined)
      notes.set(entry.table,{column:entry.column,reason});
  }
  const matches=[];
  for (const t of catalog) {
    const table=keyOf(t);
    const fields=t.columns.filter(([name])=>includes(name) || (term.includes(".") && includes(table+"."+name)));
    const exact=fields.find(([name])=>[name,table+"."+name].some(value=>value.toLowerCase()===term));
    if (!exact && table.includes(term)) matches.push({t});
    else if (fields.length) {
      const [column,type]=exact || fields[0];
      matches.push({t,column,hint:column+" · "+type+(fields.length>1 && !exact?" +"+(fields.length-1):"")});
    } else if (notes.has(table)) {
      const {column,reason}=notes.get(table);
      matches.push({t,column,hint:column===undefined?reason:column+" · "+reason});
    }
  }
  return matches;
}

const labels={columns:"Overview",lineage:"Lineage",quality:"Quality",profile:"Profile",sample:"Sample data"};

// A short, session-only trail for following links across relations and
// returning from a specific rule, SQL draft or chart. Never restore results.
export function catalogNavigation({state,drawCatalog,showPanel,openQuery,boards,busy,
  snapshot,identity,runBatch,openRun,openWorkflow}) {
  let field,selected,trail=[];
  function reset() {
    selected=field=undefined;
    trail=[];
    $("catalogReturn")?.remove();
  }
  function visit({key,panel,column,rule}) {
    if (busy()) return;
    state.selected=key;
    if ($("find").value && !catalogMatches(state,$("find").value).some(({t})=>keyOf(t)===key))
      $("find").value="";
    $("browse").setAttribute("aria-expanded","false");
    drawCatalog();
    showPanel(panel,false,column ?? null,rule);
    const target=$("catalogContent").querySelector(".catalogSelected button") ||
      $("catalogTrace") || $("catalogTab-"+panel);
    target?.focus();
    target?.scrollIntoView({block:"nearest"});
  }
  function start(key,panel,column,rule) {
    if (busy()) return;
    reset();
    visit({key,panel,column,rule});
  }
  function context(panel,column,rule) {
    const key=state.selected;
    if (key!==selected) {
      selected=key;
      field=undefined;
    }
    if (column!==undefined) field=column ?? undefined;
    const origin=()=>({key,panel,column:field,rule});
    function follow(table,name,tab="lineage",check) {
      trail.push(origin());
      if (trail.length>24) trail.shift();
      visit({key:table,panel:tab,column:name,rule:check});
    }
    function backLink(previous,callback) {
      const back=button("← Back to "+labels[previous.panel]+" · "+previous.key,callback,"catalogText catalogBack");
      back.id="catalogReturn";
      return back;
    }
    function returnFrom(anchor,from) {
      const back=backLink(from,()=>visit(from));
      anchor.before(back);
      return back;
    }
    function inspectQuery(draft,run,check) {
      const from=check?{...origin(),column:check.column,rule:check.type}:origin();
      // Opening a saved source always makes a new draft. Even an equal
      // query in another tab can have its own input types and values.
      openQuery(draft,run,!check);
      if (state.drafts[state.active]?.sql===draft.sql && state.drafts[state.active].querySchema===draft.querySchema) {
        const back=returnFrom($("context"),from);
        if (run) back.focus();
      }
    }
    function inspectTask(item) {
      const from=origin();
      if(item.run) openRun(item.run.id,item.index);
      else openWorkflow(item.job.id,item.task.id);
      returnFrom($("jobsBody"),from);
    }
    function lineageTrail(){
      if(!trail.length) return;
      const path=node("div",null,"lineageTrail");
      path.setAttribute("aria-label","Lineage path");
      const label=item=>item.key+(item.column?"."+item.column:"");
      trail.forEach((item,i)=>{
        path.append(button(label(item),()=>{
          if(!busy()) visit(trail.splice(i)[0]);
        },"catalogText"),node("span","›"));
      });
      path.append(node("strong",label(origin())));
      return path;
    }
    async function inspectChart({board,index,kind}) {
      const from=origin();
      if (state.boards.active!==board) boards.restore({items:state.boards.items,active:board});
      if (kind!=="filter" && kind!=="exportFilter") boards.reveal(index);
      const pending=showPanel("dashboard");
      const back=returnFrom($("dashHead"),from);
      back.focus();
      await pending;
      if (!back.isConnected) return;
      const target=kind==="filter"?$("dashFilters").querySelectorAll(".dashChoice :is(select,.dvPickerButton)")[index]:
        kind==="exportFilter"?null:boards.card(index);
      if (!target) return;
      if (target.tagName==="ARTICLE") target.tabIndex=-1;
      target.classList.add("catalogDestination");
      target.focus();
      target.scrollIntoView({block:"nearest"});
    }
    return {column:field,rule,selectColumn:name=>{field=name;},follow,inspectQuery,inspectChart,
      snapshot,identity,runBatch,inspectTask,lineageTrail,
      back:trail.length?backLink(trail.at(-1),()=>{if (!busy()) visit(trail.pop());}):null};
  }
  return {reset,start,context};
}
