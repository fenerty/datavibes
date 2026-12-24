import {bindPipelineDashboard} from "./agent-pipeline-model.js";
import {previewResults} from "./agent-preview.js";
import {generate, prepareStep, summaryStep} from "./pipeline-controls.js";
import {keyOf, parseRecipe, recipe, validateName} from "./project.js";
import {quote, relation} from "./transforms.js";
import {snapshotPipeline} from "./workspace.js";

// The Gold generator needs Silver column types before the new views exist.
// Rebind both steps to the actual worker catalog and verify the regenerated
// queries before letting the user accept this tentative schema.
function projectedColumns(prepare) {
  const types={trim:"VARCHAR",text:"VARCHAR",number:"DECIMAL(24,6)",integer:"BIGINT",date:"DATE",timestamp:"TIMESTAMP"};
  const columns=prepare.columns.filter(c=>c.keep).map(c=>[c.as,types[c.type] || c.originalType]);
  if (prepare.checking) columns.push(["dv_source","VARCHAR"],["dv_row","BIGINT"],
    ["dv_value","DECIMAL(24,6)"],["dv_status","VARCHAR"]);
  return columns;
}

function stepsFor(source,meta,plan,names) {
  const prepare=prepareStep(source,meta,false);
  for (const column of prepare.columns) {
    column.keep=plan.conversions.has(column.name);
    if (column.keep) column.type=plan.conversions.get(column.name);
  }
  prepare.selected=prepare.columns.findIndex(c=>c.keep);
  prepare.checking=!!plan.dedup;
  if (plan.dedup) prepare.dedup=plan.dedup;
  if (plan.filter) {
    prepare.filtering=true;
    prepare.filter=plan.filter;
  }
  prepare.name=names.silver;
  prepare.saved={layer:"silver",name:prepare.name,sql:generate(1,prepare)};
  const table={...prepare.saved,columns:projectedColumns(prepare)};
  const summary=summaryStep(table,{},plan.dedup?.measure);
  const {operation,measure,group,period}=plan.gold;
  Object.assign(summary,{name:names.gold,operation,group,period});
  if (measure && !prepare.checking) summary.measure=measure;
  summary.saved={layer:"gold",name:summary.name,sql:generate(2,summary)};
  if ([prepare,summary].some(step=>step.saved.sql.length>16000))
    throw Error("The generated SQL exceeds 16,000 characters. Try fewer fields.");
  return {pipeline:snapshotPipeline({steps:[source,prepare,summary],index:2,expanded:true}),
    views:[prepare.saved,summary.saved]};
}

export function checkNames(project,names) {
  for (const layer of ["silver","gold"]) {
    validateName(names[layer]);
    if (project.views.some(v=>v.layer===layer && v.name===names[layer]))
      throw Error(layer+"."+names[layer]+" already exists. Choose another local view name.");
  }
}

export function stagePipeline({source,meta,state,snapshot,current},plan,names) {
  const prior=state.project;
  if (!current()) throw Error("Your inputs changed. Start a new request.");
  checkNames(prior,names);
  const saved=snapshot();
  const items=saved.boards?.items || [];
  if (items.length>=12) throw Error("Remove a dashboard before adding another. Each project holds up to 12.");
  const {pipeline,views}=stepsFor(source,meta,plan,names);
  const project={...prior,views:[...prior.views,...views]};
  // A partially edited downstream workflow still belongs to the user.
  const others=saved.others.slice();
  if (saved.pipeline.steps.length>1) others.push(saved.pipeline);
  if (others.length>100) throw Error("This project has too many pipelines. Save it and start a new project.");
  const selected=keyOf(views[1]);
  function workspace(catalog) {
    const table=catalog.find(t=>keyOf(t)===selected);
    const board=bindPipelineDashboard(plan,table);
    const base=board.name;
    for (let i=2;items.some(b=>b.name===board.name);i++) board.name=base.slice(0,75)+" ("+i+")";
    const boards={items:[...items,board],active:items.length};
    const next={...saved,pipeline,others,boards,panel:"dashboard",selected,chart:null,status:null};
    // Honor every save/reopen constraint, including the project byte limit.
    // File handles and the live folder binding stay on project, outside JSON.
    return parseRecipe(JSON.stringify(recipe(project,catalog,next),null,2)).workspace;
  }
  return {project,workspace,inspect:inspectCandidate,current:()=>state.project===prior && current()};
}

async function inspectCandidate(restored,session) {
  const [source,prepare,summary]=restored.pipeline.steps;
  if (!source.sql || prepare.sql!==prepare.saved.sql || summary.sql!==summary.saved.sql)
    throw Error("The new views no longer match the pipeline controls. Check your inputs.");
  const board=restored.boards.items[restored.boards.active];
  const run=(sql,options)=>session.request({op:"run",sql,...options});
  const input=await run("SELECT count(*) FROM (\n"+source.sql+"\n) AS inputs");
  const silver=await run("SELECT * FROM "+relation(prepare.saved),{guided:true,inspectChecks:prepare.checking});
  const gold=await run("SELECT * FROM "+relation(summary.saved),{guided:true});
  const table={...summary.saved,columns:gold.allColumns};
  const invalid=summary.operation==="count"?"0":"coalesce(sum(invalid_count), 0)";
  const missing=summary.group?"count(*) FILTER (WHERE "+quote(table.columns[0][0])+" IS NULL)":"0";
  const counts=await run("SELECT "+invalid+", "+missing+" FROM "+relation(table));
  const results=await previewResults(board,table,async queries=>{
    const answers=new Map();
    for (const sql of new Set(queries)) answers.set(sql,await run(sql));
    return answers;
  });
  return {source,prepare,summary,board,results,inputRows:Number(input.rows[0][0]),
    silver,gold,invalid:Number(counts.rows[0][0]),missingGroup:!!Number(counts.rows[0][1])};
}
