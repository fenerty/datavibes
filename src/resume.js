import {relationKind,schemaNames} from "./schemas.js";
import {checkJoin} from "./pipeline-flow.js";
import {committed} from "./pipeline-branches.js";
import { keyOf, queryOf, examples, demoQueries } from "./project.js";
import { sourceStep, prepareStep, summaryStep, generate } from "./pipeline-controls.js";
import { blankPattern, markers, readAggregates, relation } from "./transforms.js";
import { readFormulas } from "./pipeline-formulas.js";

function check(condition) {
  if (!condition) throw Error("The saved pipeline no longer matches its tables or columns. Check the project file.");
}

// Regenerate instead of accepting a serialized query as generated. An unfinished
// last step (e.g. a join with no keys yet) is a valid place to stop editing.
function applyEdit(step,raw,index) {
  step.custom=raw.customSql!==null;
  if (step.custom) step.sql=raw.customSql;
  else {
    try {
      const sql=generate(index,step);
      if (sql.length<=16000) step.sql=sql;
    } catch {
      // The regular controls show the generator's error when this step opens.
    }
  }
  return step;
}

export async function rebind(saved,project,catalog,session,demo) {
  const [input,clean,aggregate]=saved.steps;
  const flexible=input.layer!==undefined;
  const schemas=schemaNames(project);
  const tables=catalog.filter(t=>flexible?schemas.includes(t.layer) && ["table","view"].includes(relationKind(t)):
    relationKind(t)==="table");
  const byKey=new Map(tables.map(t=>[keyOf(t),t]));
  function lookup(key) {
    const t=byKey.get(key);
    check(t);
    return t;
  }
  function output(step,raw,legacyLayer) {
    check((raw.layer!==undefined)===flexible);
    if (flexible) {
      check(schemas.includes(raw.layer));
      step.layer=raw.layer;
    } else if (!legacyLayer) return;
    step.name=raw.name;
    if (raw.saved===null) return;
    // Keep the exact saved view while the author tries a different schema
    // or name. Neither the target nor matching SQL alone proves a commit.
    const v=project.views.find(t=>(flexible || t.layer===legacyLayer) && keyOf(t)===raw.saved);
    check(v);
    step.saved=v;
  }
  const source=sourceStep(tables,input.first,demo && !flexible);
  check(source.first===lookup(input.first));
  output(source,input);
  source.mode=input.mode;
  source.others=new Set(input.others.map(lookup));
  // Saving the first view can turn a one-table project into a two-source
  // catalog. Supply an inactive picker default, never guess a join partner.
  if (input.right!==null) source.right=lookup(input.right);
  else check(!input.rightKey && (input.mode==="single" && (flexible || tables.length===1) ||
    flexible && input.mode==="append"));
  check(source.right!==source.first);
  check(!input.leftKey || source.first.columns.some(([c])=>c===input.leftKey));
  check(!input.rightKey || source.right?.columns.some(([c])=>c===input.rightKey));
  source.leftKey=input.leftKey;
  source.rightKey=input.rightKey;
  if (input.leftKey2!==undefined) {
    check(!input.leftKey2 || source.first.columns.some(([c])=>c===input.leftKey2));
    check(!input.rightKey2 || source.right?.columns.some(([c])=>c===input.rightKey2));
    Object.assign(source,{leftKey2:input.leftKey2,rightKey2:input.rightKey2});
  }
  if (input.rightSum) {
    check(source.right?.columns.some(([c])=>c===input.rightSum));
    source.rightSum=input.rightSum;
  }
  const steps=[applyEdit(source,input,0)];
  if (clean) {
    check(source.sql);
    const meta=await session.request({op:"describe",sql:source.sql});
    const prepare=prepareStep(source,meta,source.demo && source.mode==="append" && !source.custom);
    prepare.restored=true;
    check(prepare.columns.length===clean.columns.length);
    for (const [i,column] of clean.columns.entries()) {
      check(column.name===prepare.columns[i].name);
      Object.assign(prepare.columns[i],column);
    }
    if (clean.formulas!==undefined) prepare.formulas=readFormulas(clean.formulas);
    check(prepare.columns.some(c=>c.name===clean.filter.name));
    if (clean.filter2) {
      check(prepare.columns.some(c=>c.name===clean.filter2.name));
      Object.assign(prepare,{filter2:clean.filter2,logic:clean.logic});
    }
    check(!clean.checking || prepare.originals.length>=2);
    for (const key of [clean.dedup.key,clean.dedup.measure]) check(!key || prepare.originals.includes(key));
    const {expanded,selected,filtering,filter,checking,dedup}=clean;
    Object.assign(prepare,{expanded,selected,filtering,filter,checking,dedup});
    output(prepare,clean,"silver");
    steps.push(applyEdit(prepare,clean,1));
    if (aggregate) {
      check(committed(prepare));
      const table=catalog.find(t=>keyOf(t)===clean.saved);
      check(table && relationKind(table)==="view");
      const has=name=>table.columns.some(([c])=>c===name);
      // Count rows does not reference the hidden measure selector. A parent
      // may safely remove its old default while keeping both grouping keys.
      const calculations=aggregate.aggregates ? readAggregates(aggregate.aggregates) : [aggregate];
      check(calculations.every(a=>a.operation==="count" || has(a.measure)));
      check(!aggregate.group || has(aggregate.group));
      check(!aggregate.group2 || has(aggregate.group2));
      check(aggregate.period==="none" || aggregate.group);
      check(!aggregate.checked || markers.every(has));
      const measure=checking && !prepare.custom?dedup.measure:null;
      check(!measure || aggregate.checked);
      const summary=summaryStep(table,{},measure,prepare.custom?undefined:prepare.formulas);
      if (aggregate.group2) summary.group2=aggregate.group2;
      const {operation,group,period,checked}=aggregate;
      Object.assign(summary,{group,period,checked});
      output(summary,aggregate,"gold");
      if (aggregate.aggregates) {
        delete summary.operation;
        delete summary.measure;
        summary.aggregates=calculations;
      } else {
        summary.operation=operation;
        if (has(aggregate.measure)) summary.measure=aggregate.measure;
      }
      steps.push(applyEdit(summary,aggregate,2));
    }
  }
  return {steps,index:saved.index,expanded:saved.expanded,...(saved.graph?{graph:true}:{})};
}

// No rows, counts, or historical preview flags come from the file. Everything
// needed for a successful reopen is bound in the disposable candidate worker.
export async function resumeProject(workspace,project,catalog,session,preview) {
  const demo=project.demo && project.sources.length===2;
  const tutorial=demo && examples().views.every(v=>{
    const saved=project.views.find(t=>keyOf(v)===keyOf(t));
    // Compare only against the known current and previous built-in text.
    return saved && (saved.sql===v.sql || (v.layer==="silver" &&
      saved.sql===v.sql.replace(blankPattern(false),blankPattern(true))));
  });
  const bind=item=>rebind(item,project,catalog,session,demo);
  const pipeline=workspace.pipeline && await bind(workspace.pipeline);
  const others=[];
  for (const item of workspace.others) others.push(await bind(item));
  const restored={...workspace,pipeline,others,tutorial};
  if (!preview) return {...restored,deferred:true};
  let sql,inspectChecks=false;
  const guided=workspace.panel==="pipeline";
  if (guided) {
    const {steps,index}=pipeline;
    const current=steps[index];
    const moved=current.saved && current.layer && current.saved.layer!==current.layer;
    if (!moved) {
      if (index===2) await refreshCounts(current,session);
      const generated=!current.custom && !(index===1 && steps[0].custom);
      if (committed(current) || generated) sql=current.sql;
      inspectChecks=index===1 && current.checking && !current.custom;
    }
  } else if (workspace.panel==="editor" && workspace.drafts[workspace.active].folder===undefined) {
    const draft=workspace.drafts[workspace.active];
    const table=catalog.find(t=>keyOf(t)===draft.target);
    // Generated previews always use qualified names. A schema choice marks
    // this as an editor document even if its text matches the starter SQL.
    if (!draft.querySchema && !draft.originalQuerySchema &&
        ((table && draft.sql===queryOf(table)) || (tutorial && demoQueries.some(d=>d.sql===draft.sql))))
      sql=draft.sql;
  }
  restored.status=inspectChecks?workspace.status??undefined:undefined;
  const summary=guided && pipeline.index===2 && pipeline.steps[2];
  if(sql && summary?.saved?.reuse && committed(summary))
    restored.preview=await session.request({op:"goldPreview",key:keyOf(summary.saved)});
  else if(sql) restored.preview=await session.request({op:"run",sql,guided,inspectChecks,status:restored.status});
  if (sql && guided) restored.preview.join=await checkJoin(pipeline.steps,pipeline.index,session);
  return restored;
}

export async function refreshCounts(summary,session) {
  if (!summary?.checkedMeasure || summary.stats.statuses) return false;
  const counts=await session.request({op:"run",sql:
    "SELECT count(*), count(*) FILTER (WHERE dv_status = 'accepted'), "+
    "count(*) FILTER (WHERE dv_status = 'repeat') FROM "+relation(summary.table)});
  const [total,accepted,repeat]=counts.rows[0];
  summary.stats={total,statuses:{accepted,repeat}};
  return true;
}
