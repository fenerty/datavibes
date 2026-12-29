import {action,button,dismiss,modal,node} from "./ui.js";
import {runUses,workspaceUses} from "./impact-sources.js";
import {markerNames} from "./parameters.js";

const names={query:"Saved query",dataset:"Dashboard dataset",notebook:"SQL cell",check:"SQL check",task:"Job task"};
const count=(n,what)=>n+" "+(n===1?what:what==="query"?"queries":what+"s");
const hint=text=>node("p",text,"catalogHint");

export function showImpact(context,{trace,counts,areas,entry,table,column}){
  const {inspect,state,t,snapshot,identity,runBatch,inspectQuery,inspectTask,follow,stop}=context;
  const {project,catalog}=state;
  const jobs=project.jobs;

  function details(title,note,items,link){
    const block=node("details",null,"projectReview impactDetail");
    const list=node("div",null,"impactList");
    block.append(node("summary",title+" · "+items.length),hint(note),list);
    // Historical results and unresolved SQL can span hundreds of cells.
    // Avoid retaining extra markup unless the author opens this section.
    block.ontoggle=()=>{
      if(block.open && !list.childElementCount) for(const item of items) list.append(link(item));
    };
    inspect.append(block);
    return block;
  }

  const rows=t.rowInputs ?? [];
  if(rows.length) details("Row dependencies",
    "Join keys, filters, grouping and ordering in this view can affect the result independently of its projected columns."+
      (t.partialRows?" Some references are unresolved.":""),rows,
    ref=>entry(ref.table+"."+ref.column,ref.role,()=>follow(ref.table,ref.column)));
  else if(t.partialRows) inspect.append(hint("Row dependencies could not be resolved. Review the view definition."));

  function viewSource(doc){
    if(doc.task) return inspectTask(doc);
    modal(names[doc.kind],node("h3",doc.title,"impactSource"),
      hint(doc.kind==="query"?"Saved SQL only. Working edits stay in the original tab.":"Current source. Opening a copy leaves the original unchanged."),
      ...(doc.querySchema?[hint("Query schema · "+doc.querySchema)]:[]),
      node("pre",doc.sql,"readout"));
    action("Close",dismiss);
    action("Open copy in editor",()=>{
      const markers=new Set(markerNames(doc.sql));
      const parameters=doc.parameters?.filter(p=>markers.has(p.name));
      dismiss();
      inspectQuery({title:doc.title.slice(-160),sql:doc.sql,querySchema:doc.querySchema,originalQuerySchema:doc.querySchema,
        ...(parameters?.length?{parameters,originalParameters:parameters}:{})},false);
    },"accent");
  }

  const {events,partial}=runUses(jobs?.runs ?? [],table);
  if(events.length){
    const history=details("Run history",
      "Table-level references in completed SQL and declared native inputs or outputs. History can be imported. It cannot confirm which fields or rows were read."+
        (partial?" Some records are truncated.":""),events,item=>{
        const {run,task,role}=item;
        const label=[new Date(run.startedAt).toLocaleString(),role,task.status,
          task.revision && "Revision "+task.revision.slice(0,10)].filter(Boolean).join(" · ");
        const row=entry(run.name+" / "+task.name,label,()=>inspectTask(item));
        if(task.revision) row.title=task.revision;
        return row;
      });
    counts.append(button(count(events.length,"run reference"),()=>{
      history.open=true;
      history.querySelector("summary").focus();
      history.scrollIntoView({block:"nearest"});
    }));
  }

  const workspace=snapshot();
  if(!workspace.notebook && !workspace.drafts.some(d=>d.folder!==undefined) &&
    !workspace.boards?.items.some(board=>board.datasets?.length) &&
    !jobs?.checks?.length && !jobs?.workflows?.length) return;
  const status=node("div");
  status.setAttribute("role","status");
  inspect.append(status);

  let firstCount;
  function section(title,kind,items){
    if(!items.length) return;
    const box=node("section"),head=node("h3",title),list=node("div",null,"impactList");
    head.append(node("span",items.length,"catalogCount"));
    for(const item of items)
      list.append(entry(item.title,item.role+" · "+item.via,()=>viewSource(item)));
    box.append(head,list);
    areas.append(box);
    areas.hidden=false;
    const link=button(count(items.length,kind),()=>{
      list.firstElementChild.focus();
      box.scrollIntoView({block:"nearest"});
    });
    firstCount??=link;
    counts.append(link);
  }

  const find=button("Find workspace uses",async()=>{
    find.textContent="Checking SQL…";
    try {
      const pending=runBatch((_query,_closed,engine)=>
        workspaceUses({workspace,identity,project,catalog,trace,table,column},message=>engine.request(message)),
        "Checking workspace references…");
      status.replaceChildren(button("Stop",stop));
      const {found,tasks,native,unresolved}=await pending;
      if(!status.isConnected) return;
      find.remove();
      const matches=found.length+tasks.length;
      status.replaceChildren(hint((matches?"":"No matching references found. ")+
        "Workspace uses are based on current definitions and saved SQL. Draft query edits are excluded."+
        (native?" "+count(native,"Python cell")+" cannot be traced.":"")));
      if(unresolved.length) details("Needs review",
        "These documents contain unresolved references or the job needs a new revision. Check them for further use.",
        unresolved,item=>entry(item.title,item.task?"Review the task source":names[item.kind],()=>viewSource(item)));
      for(const kind of ["query","notebook","check"])
        section(kind==="query"?"Saved queries":names[kind]+"s",kind==="query"?"query":names[kind],found.filter(d=>d.kind===kind));
      section("Dashboard datasets","dataset",found.filter(d=>d.kind==="dataset"));
      section("Job tasks","job task",tasks);
      status.tabIndex=-1;
      (firstCount ?? status).focus();
    }catch(error){
      if(!status.isConnected) return;
      status.replaceChildren(hint(error.message==="Stopped."?"Check stopped.":"Workspace references unavailable. Check the definitions and try again."));
      find.textContent="Find workspace uses";
      find.focus();
    }
  });
  counts.append(find);
}
