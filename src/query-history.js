import {$,action,button,dismiss,modal,node} from "./ui.js";
import {parameterBar} from "./parameter-bar.js";

const limit=100;
const states=["Finished","Failed","Stopped"];
const timestamp=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",second:"2-digit"});
const count=entry=>entry.rows==null?"—":entry.more?"200+":String(entry.rows);
const duration=entry=>entry.ms.toLocaleString()+" ms";

// Keep only the submitted text and small diagnostics. Don't retain a result,
// prepared values, source files or any reference to the originating document.
export function queryHistory({open,profile,editor}) {
  const list=$("historyList"), detail=$("historyDetail"), search=$("historyFind");
  const filter=$("historyFilter"), clear=$("clearHistory"), entries=[];
  let origin;
  function reset() {
    entries.length=0;
    origin=null;
    filter.value=search.value="";
    detail.hidden=true;
    list.replaceChildren();
    detail.replaceChildren();
    $("historyCount").textContent="";
  }
  function start(sql,source,parameters,selection=false) {
    const time=Date.now(),clock=performance.now();
    const types=parameters?.map(({name,type})=>({name,type}));
    return (data,error)=>{
      const ms=data?.ms??Math.round(performance.now()-clock);
      const status=error?(error.message==="Stopped."?"Stopped":"Failed"):"Finished";
      // Conversion errors can quote the supplied value or part of it.
      const message=types?.length && status==="Failed" ?
        "Open the statement in the editor and re-enter the parameters to inspect the error. Error details may contain values." :
        error?.message.slice(0,2000);
      entries.unshift({sql,source,time,ms,types,selection,status,rows:data?.rows.length,more:data?.more,error:message});
      if (entries.length>limit) entries.pop();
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
  function measure(entry) {
    if (!entry.types?.length) return profile(entry.sql);
    const bar=node("div",null,"parameter-bar");
    const inputs=parameterBar(bar,()=>{});
    inputs.show({sql:entry.sql,parameters:entry.types});
    modal("Measure query plan",node("p","Enter fresh values for this rerun. History keeps parameter types only."),bar);
    action("Cancel",dismiss);
    action("Measure plan",()=>{
      const parameters=inputs.bind(entry.sql);
      dismiss();
      profile(entry.sql,parameters);
    },"accent");
    bar.querySelector("input").focus();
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
    const pair=(k,v)=>info.append(node("dt",k),node("dd",v));
    pair("Status",entry.status);
    pair("Source",entry.source);
    pair("Start time",new Date(entry.time).toLocaleString());
    pair("Duration",duration(entry));
    pair("Rows returned",entry.more?"First 200 shown":count(entry));
    if (entry.types) pair("Parameters",entry.types.map(p=>":"+p.name+" · "+p.type).join(", "));
    const actions=node("div",null,"history-line");
    actions.append(button("Open in editor",()=>open(entry),"accent"));
    if (entry.status==="Finished") actions.append(button("Measure plan",()=>measure(entry)));
    detail.hidden=false;
    detail.replaceChildren(head,info);
    if (entry.error) detail.append(node("pre",entry.error,"history-error"));
    detail.append(node("h4",entry.selection?"Selected SQL":"SQL text"),node("pre",entry.sql,"history-sql"),actions);
    if (entry.status==="Finished") detail.append(node("p","Measure plan reruns this query on the current data with a 201-row limit. Estimates and measured rows appear separately."));
    detail.scrollTop=0;
    exit.focus({preventScroll:true});
    detail.scrollIntoView({block:"nearest"});
  }
  function show() {
    const value=search.value.trim().toLowerCase();
    const matches=entries.filter(e=>(!filter.value || e.status===filter.value) &&
      (!value || e.sql.toLowerCase().includes(value) || e.source.toLowerCase().includes(value)));
    clear.disabled=!entries.length;
    list.replaceChildren();
    detail.hidden=true;
    detail.replaceChildren();
    origin=null;
    $("historyCount").textContent=matches.length+(matches.length===1?" query":" queries");
    if (!matches.length) {
      const empty=node("div",null,"history-empty");
      if (entries.length) {
        empty.append(node("h3","No matching queries"),button("Clear filters",()=>{
          filter.value=search.value="";
          show();
          search.focus();
        }));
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
      sql.append(link,node("small",entry.source+(entry.selection?" · Selection":"")));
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
  search.oninput=filter.onchange=show;
  clear.onclick=()=>{
    modal("Clear query history?",node("p","Remove all "+entries.length+" runs from this session. Your queries, notebooks and open edits stay in place."));
    action("Cancel",dismiss);
    action("Clear history",()=>{reset();dismiss();show();search.focus();},"remove");
  };
  detail.onkeydown=e=>{if (e.key==="Escape") close();};
  return {start,show,reset};
}
