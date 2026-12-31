import {workflowSources} from "./workflow-model.js";
import {versionItems} from "./version-source.js";

// Never pass the working query, parameter values, or Python to the parser.
// Read cells from inactive notebooks too. Their numeric position is local
// to the current source, separate from any revision in the execution log.
export function impactSources(workspace,identity,jobs) {
  const items=versionItems(workspace,identity);
  const documents=[];
  let native=0;
  for(const {type,id:target,name,folder,source} of items){
    const title=folder?folder+" / "+name:name;
    if(type==="Query" && source.original.trim())
      documents.push({kind:"query",target,title,sql:source.original,parameters:source.originalParameters,
        querySchema:source.originalQuerySchema});
    if(type==="Dashboard") for(const dataset of source.datasets ?? []){
      documents.push({kind:"dataset",target,title:title+" / "+dataset.name,sql:dataset.sql,depends:dataset.depends,
        parameters:dataset.parameters?.map(({name,type})=>({name,type}))});
    }
    if(type==="Notebook") source.cells.forEach((cell,i)=>{
      if(!cell.source.trim()) return;
      if(cell.type==="python") native++;
      if(cell.type==="sql") documents.push({kind:"notebook",target,title:title+" · Cell "+(i+1),sql:cell.source,parameters:source.parameters});
    });
  }
  for(const {name,sql} of jobs?.checks ?? []) documents.push({kind:"check",target:name,title:name,sql});
  const order=new Intl.Collator(undefined,{numeric:true});
  documents.sort((a,b)=>order.compare(a.title,b.title));
  return {items,documents,native};
}

const fieldKey=({table,column})=>table+"\0"+column;

function paths({table,column,trace,catalog}){
  const related=new Set([table,...trace.downstream.map(d=>d.table),...trace.related.map(d=>d.table)]);
  const fields=new Set([{table,column},...trace.downstream].map(fieldKey));
  const uses=f=>fields.has(fieldKey(f));
  const predicates=new Map();
  for(const t of catalog){
    const key=t.layer+"."+t.name;
    const ref=t.rowInputs?.find(uses);
    if(ref) predicates.set(key,ref.role);
    else if(t.depends.some(d=>predicates.has(d))) predicates.set(key,"Row effect");
  }
  function match({depends,fields:refs=[],partial=false}){
    const via=depends.find(d=>related.has(d));
    if(!via) return;
    if(column===undefined) return {via,role:"Table reference"};
    const field=refs.find(f=>uses(f) && f.role==="Value") ?? refs.find(uses);
    if(field) return {via:field.table+"."+field.column,role:field.role};
    const row=depends.find(d=>predicates.has(d));
    if(row) return {via:row,role:predicates.get(row)};
    // A direct, fully traced reference to a different column isn't a
    // match. Related views may still affect membership, order or counts.
    const view=depends.find(d=>d!==table && related.has(d));
    if(view || partial) return {via:view ?? via,role:"Possible row impact",possible:true};
  }
  return match;
}

const byTarget=({kind,target})=>kind+"\0"+target;
const best=items=>items.find(x=>x?.role==="Value") ?? items.find(x=>x && !x.possible) ?? items.find(Boolean);

// Only keep the nearest evidence for each document and task. Do not retain
// the potentially large AST or a copy of every source's field graph.
export async function workspaceUses({workspace,identity,project,catalog,trace,table,column},request) {
  const {items,documents,native}=impactSources(workspace,identity,project.jobs);
  const match=paths({table,column,trace,catalog});
  const found=[],unresolved=[];
  const targets=new Map();
  for(let i=0;i<documents.length;i+=24){
    const batch=documents.slice(i,i+24);
    const {sources}=await request({op:"impact",items:batch.map(({sql,querySchema})=>querySchema?{sql,querySchema}:sql)});
    batch.forEach((doc,index)=>{
      const {matches,incomplete}=sources[index];
      // If the worker cannot resolve a dataset, its declared inputs can
      // suggest impact but cannot establish a column read.
      const hit=best(matches.map(match)) ?? (incomplete && doc.kind==="dataset"
        ? match({depends:doc.depends,partial:true}) : undefined);
      if(incomplete || matches.some(m=>m.partial)) unresolved.push(doc);
      if(!hit) return;
      found.push({...doc,...hit});
      // Every dataset is validated by its parent dashboard task, even
      // without a widget. Several matches still identify just one task.
      const key=byTarget(doc.kind==="dataset"?{kind:"dashboard",target:doc.target}:doc);
      const evidence=doc.kind==="dataset" && !hit.possible ? {...hit,role:"Dataset reference"} : hit;
      targets.set(key,best([targets.get(key),evidence]));
    });
  }

  const jobs=project.jobs?.workflows ?? [];
  const tasks=[];
  if(jobs.length){
    const links=await workflowSources({project,catalog,items});
    const byId=new Map(links.map(s=>[byTarget(s),s]));
    const boardIds=workspace.boards?.items.map(board=>identity.id(board)) ?? [];
    for(const job of jobs) for(const task of job.tasks){
      // Conditions read a decision from the query task already tracked here.
      if(task.kind==="condition") continue;
      const key=byTarget(task);
      const source=byId.get(key);
      const entry={title:job.name+" / "+task.name,job,task,kind:"task"};
      if(!source || source.revision!==task.revision){
        unresolved.push(entry);
        continue;
      }
      let hit=targets.get(key);
      if(task.kind==="sql"){
        const scan=task.target;
        if(scan===table) hit={via:table,role:"Table scan"};
        else {
          const projected=trace.downstream.find(f=>f.table===scan);
          hit=projected?{via:scan,role:column===undefined?"Table scan":"Value"}:match({depends:[scan]});
        }
      }
      if(task.kind==="quality" || task.kind==="dashboard"){
        const impact=task.kind==="quality" ?
          trace.checks.filter(c=>c.table===task.target) :
          trace.charts.filter(c=>boardIds[c.board]===task.target && c.kind!=="exportFilter");
        const row=impact.find(i=>i.scope!=="possible") ?? impact[0];
        if(row && (!hit || hit.possible)) hit={via:row.via,role:row.scope==="possible"?"Possible row impact":"Source",possible:row.scope==="possible"};
      }
      if(hit) tasks.push({...entry,...hit});
    }
  }
  return {found,tasks,unresolved,native};
}

// History is descriptive. Use the recorded table names as-is without
// following today's view graph or inferring field use from past names.
export function runUses(runs,table) {
  const events=[];
  let partial=false;
  for(const run of runs){
    if(run.omitted) partial=true;
    run.tasks.forEach((task,index)=>{
      if(task.status==="skipped") return;
      const native=["dbt","python","test","nativeTest"].includes(task.kind);
      if(task.moreReads || (native && task.moreDependencies)) partial=true;
      let role;
      if(native){
        if(task.output===table) role="Declared output";
        else if(task.dependsOn?.includes(table)) role="Declared input";
      } else if(task.reads?.includes(table)) role=task.kind==="sql"?"Table scan":"SQL reference";
      if(role) events.push({role,run,task,index});
    });
  }
  return {events,partial};
}
