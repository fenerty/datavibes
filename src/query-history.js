import {parameterLabel} from "./parameters.js";
import {$,action,button,dismiss,modal,node} from "./ui.js";
import {parameterBar} from "./parameter-bar.js";

const limit=100;
const states=["Finished","Failed","Stopped"];
const timestamp=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",second:"2-digit"});
const count=entry=>entry.rows==null?"—":entry.rows+(entry.more?"+":"");
const label=entry=>entry.sourceType==="notebook"?"Notebook":"SQL editor";
const sourceLabel=e=>label(e)+" · "+e.source;
const duration=entry=>entry.ms.toLocaleString()+" ms";

// Keep only the submitted text and small diagnostics. Don't retain a result,
// prepared values, source files or any reference to the originating document.
export function queryHistory({open,profile,editor}) {
  const list=$("historyList"), detail=$("historyDetail"), search=$("historyFind");
  const filter=$("historyFilter"), clear=$("clearHistory"), entries=[];
  const same=$("historySame");
  const sourceType=$("historyOrigin"),elapsed=$("historyDuration"),millis=$("historyMillis");
  const resetFilters=$("resetHistoryFilters");
  const narrowed=()=>filter.value || search.value || sourceType.value || elapsed.value;
  let origin,statement;
  function clearFilters() {
    statement=undefined;
    same.hidden=true;
    filter.value=search.value=sourceType.value=elapsed.value="";
    millis.value=millis.defaultValue;
    $("historyLimit").hidden=resetFilters.hidden=true;
    millis.removeAttribute("aria-invalid");
  }
  function reset() {
    entries.length=0;
    origin=null;
    clearFilters();
    detail.hidden=true;
    list.replaceChildren();
    detail.replaceChildren();
    $("historyCount").textContent="";
  }
  function start(sql,source,parameters,{selection=false,scope,querySchema,sourceType="editor"}) {
    const time=Date.now(),clock=performance.now();
    const types=parameters?.map(({name,type})=>({name,type}));
    return (data,error)=>{
      const ms=data?.ms??Math.round(performance.now()-clock);
      const status=error?(error.message==="Stopped."?"Stopped":"Failed"):"Finished";
      // Conversion errors can quote the supplied value or part of it.
      const message=types?.length && status==="Failed" ?
        "Open the statement in the editor and re-enter the parameters to inspect the error. Error details may contain values." :
        error?.message.slice(0,2000);
      entries.unshift({sql,source,sourceType,time,ms,types,selection,scope,querySchema,status,rows:data?.rows.length,more:data?.more,error:message});
      if (entries.length>limit) entries.pop();
      if (statement!==undefined && !entries.some(e=>e.sql===statement)) clearFilters();
    };
  }
  function close() {
    detail.hidden=true;
    detail.replaceChildren();
    if (origin?.isConnected) {
      origin.closest("tr").removeAttribute("aria-selected");
      origin.focus();
    }
    origin=null;
  }
  function measure(sql,{parameterTypes,parameters,querySchema}) {
    const review=[
      node("p","Rerun this statement on current data. Output is limited to 201 rows. The query may still scan every input row."),
      node("pre",sql,"readout")
    ];
    if(querySchema)review.splice(1,0,node("p","Query schema · "+querySchema));
    let inputs;
    if (parameterTypes?.length) {
      const bar=node("div",null,"parameter-bar");
      inputs=parameterBar(bar,()=>{});
      inputs.show({sql,parameters:parameterTypes});
      review.push(node("p","Enter fresh values. History keeps parameter types only."),bar);
    } else if (parameters?.length) {
      review.push(node("p","This rerun uses the parameter values from this result."));
    }
    modal("Measure query plan",...review);
    action("Cancel",dismiss);
    action("Rerun and measure",()=>{
      const values=inputs?inputs.bind(sql):parameters;
      dismiss();
      profile(sql,values,querySchema);
    },"accent");
    // Keep the scope visible on short screens. Tab reaches offscreen inputs.
    const first=$("content").querySelector("input");
    if (first && first.getBoundingClientRect().bottom<=$("dialog").getBoundingClientRect().bottom)
      first.focus({preventScroll:true});
  }
  function inspect(entry,link) {
    origin?.closest("tr")?.removeAttribute("aria-selected");
    origin=link;
    link.closest("tr").setAttribute("aria-selected","true");
    const head=node("div",null,"history-line");
    const exit=button("×",close);
    exit.setAttribute("aria-label","Close query details");
    head.append(node("h3","Query details"),exit);
    const info=node("dl");
    const pair=(k,v)=>{
      const value=node("dd",v);
      info.append(node("dt",k),value);
      return value;
    };
    pair("Status",entry.status);
    pair("Source",sourceLabel(entry));
    if(entry.querySchema)pair("Schema",entry.querySchema);
    pair("Start time",new Date(entry.time).toLocaleString());
    pair("Duration",duration(entry));
    pair("Rows returned",entry.more?"First "+entry.rows+" shown":count(entry));
    if (entry.types?.length) {
      pair("Parameters",entry.types.map(p=>":"+p.name+" · "+parameterLabel(p.type)).join(", "))
        .append(node("small","Values omitted from history."));
    }
    const repeats=entries.filter(e=>e.sql===entry.sql);
    if (repeats.length>1) {
      const position=pair("Same SQL","Run "+(repeats.length-repeats.indexOf(entry))+" of "+repeats.length);
      if (statement===undefined || narrowed()) {
        position.append(button("Show all "+repeats.length+" runs",()=>{
          clearFilters();
          statement=entry.sql;
          show();
          list.querySelector(".history-link").focus();
        },"linkAction"));
      }
    }
    const actions=node("div",null,"history-line");
    actions.append(button("Open in editor",()=>open(entry),"accent"));
    if (entry.status==="Finished") actions.append(button("Measure plan",()=>measure(entry.sql,{parameterTypes:entry.types,querySchema:entry.querySchema})));
    detail.hidden=false;
    detail.replaceChildren(head,info);
    if (entry.error) detail.append(node("pre",entry.error,"history-error"));
    detail.append(node("h4",entry.scope || (entry.selection?"Selected SQL":"SQL text")),node("pre",entry.sql,"history-sql"),actions);
    if (entry.status==="Finished") detail.append(node("p","Measure plan reruns this query on the current data with a 201-row limit. Estimates and measured rows appear separately."));
    detail.scrollTop=0;
    exit.focus({preventScroll:true});
    detail.scrollIntoView({block:"nearest"});
  }
  function show() {
    const value=search.value.trim().toLowerCase();
    same.hidden=statement===undefined;
    resetFilters.hidden=same.hidden && !narrowed();
    const custom=elapsed.value==="over" || elapsed.value==="atMost";
    $("historyLimit").hidden=!custom;
    const threshold=custom?millis.valueAsNumber:Number(elapsed.value);
    const invalid=custom && (!millis.validity.valid || !Number.isSafeInteger(threshold));
    millis.setAttribute("aria-invalid",String(invalid));
    const matches=invalid?[]:entries.filter(e=>(statement===undefined || e.sql===statement) &&
      (!filter.value || e.status===filter.value) &&
      (!sourceType.value || e.sourceType===sourceType.value) &&
      (!elapsed.value || (elapsed.value==="atMost"?e.ms<=threshold:e.ms>threshold)) &&
      (!value || e.sql.toLowerCase().includes(value) || sourceLabel(e).toLowerCase().includes(value) || e.querySchema?.includes(value)));
    clear.disabled=!entries.length;
    list.replaceChildren();
    detail.hidden=true;
    detail.replaceChildren();
    origin=null;
    if (invalid) {
      $("historyCount").textContent="Enter whole milliseconds, 0 or more.";
      return;
    }
    $("historyCount").textContent=matches.length+(matches.length===1?" query":" queries");
    if (!matches.length) {
      const empty=node("div",null,"history-empty");
      if (entries.length) {
        empty.append(node("h3","No matching queries"),node("p","Change or clear the filters to see more runs."));
      } else empty.append(node("h3","No queries yet"),node("p","Run a query in the SQL editor or a notebook to see its SQL, timing and status here."),
        button("Open SQL editor",editor,"accent"));
      list.append(empty);
      return;
    }
    const table=node("table"), head=table.createTHead().insertRow(), body=table.createTBody();
    table.setAttribute("aria-label","Query history");
    for (const k of ["Statement","Status","Start time","Duration","Rows"]) head.append(node("th",k));
    for (const entry of matches) {
      const row=body.insertRow(),sql=row.insertCell();
      const link=button(entry.sql,()=>inspect(entry,link),"history-link");
      link.setAttribute("aria-controls","historyDetail");
      sql.append(link,node("small",sourceLabel(entry)+(entry.scope?" · "+entry.scope:entry.selection?" · Selection":"")));
      if(entry.querySchema)sql.append(node("small","Schema "+entry.querySchema,"historySchema"));
      const status=node("span",entry.status,"query-state");
      status.dataset.status=entry.status;
      row.insertCell().append(status);
      const time=row.insertCell();
      time.textContent=timestamp.format(entry.time);
      time.title=new Date(entry.time).toLocaleString();
      row.insertCell().textContent=duration(entry);
      row.insertCell().textContent=count(entry);
      row.onclick=e=>{if (e.target!==link) link.click();};
    }
    list.append(table);
  }
  filter.replaceChildren(new Option("All statuses",""),...states.map(name=>new Option(name,name)));
  search.oninput=filter.onchange=sourceType.onchange=millis.oninput=show;
  elapsed.onchange=show;
  millis.onfocus=()=>millis.select();
  resetFilters.onclick=()=>{
    clearFilters();
    show();
    search.focus();
  };
  same.onclick=()=>{
    statement=undefined;
    show();
    search.focus();
  };
  clear.onclick=()=>{
    modal("Clear query history?",node("p","Remove all "+entries.length+" runs from this session. Your queries, notebooks and open edits stay in place."));
    action("Cancel",dismiss);
    action("Clear history",()=>{reset();dismiss();show();search.focus();},"remove");
  };
  detail.onkeydown=e=>{if (e.key==="Escape") close();};
  return {start,show,reset,measure};
}
