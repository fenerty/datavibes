import {relationKind} from "./schemas.js";
import { lineageFor } from "./catalog-model.js";
import { keyOf } from "./project.js";
import {bindings,dashboardTables,datasetFor} from "./dashboard-data.js";
import {calculationInputs} from "./dashboard-calculations.js";
import {catalogKey} from "./dashboard-source.js";

// A referenced table can affect row membership even when none of its values
// are projected. Keep this walk separate from the worker's value lineage.
function walk(start, edges) {
  const seen = new Set([start]), queue = [{table:start, depth:0}];
  for (const {table,depth} of queue) {
    for (const next of edges.get(table) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push({table:next, depth:depth+1, complete:true});
    }
  }
  return queue.slice(1);
}

function operands(entry, rule) {
  const local = [entry.column];
  const references = [];
  if (rule.type === "balance") local.push(rule.totalColumn, rule.subtract);
  if (rule.type === "relationship") references.push([rule.source, [rule.sourceColumn]]);
  if (rule.type === "reconcile") {
    local.push(rule.key);
    references.push([rule.source, [rule.sourceKey, rule.measure]]);
  }
  return [[entry.table, local], ...references];
}

// Use the same table edges and rule operands as the catalog. In particular,
// a non-projected join key can change a count. Never infer a pass from Jobs.
export function qualityScope({catalog,project,quality,lastFullSQL,qualityRun}, widgets) {
  const edges=new Map(catalog.map(t=>[keyOf(t),t.depends]));
  const reachable=new Set(widgets.map(w=>catalogKey(w.source)));
  for (const key of reachable) for (const parent of edges.get(key) || []) reachable.add(parent);
  const groups=new Map();
  let count=0,passed=0;
  for (const entry of project.annotations || []) {
    const {table,column}=entry;
    for (const rule of entry.expectations || []) {
      if (!operands(entry,rule).some(([key])=>reachable.has(key))) continue;
      count++;
      const type=rule.type;
      const result=quality.find(r=>r.table===table && r.column===column && r.type===type);
      if (result?.passed) { passed++; continue; }
      if (!groups.has(table)) groups.set(table,{table,failed:0,pending:0,blocked:false});
      const issue=groups.get(table);
      const priority=(rule.blockExport?2:0)+(result?1:0);
      if (!issue.target || priority>issue.priority) {
        issue.target={column,type};
        issue.priority=priority;
      }
      issue[result?"failed":"pending"]++;
      if (rule.blockExport) issue.blocked=true;
    }
  }
  const issues=[...groups.values()];
  for (const issue of issues) {
    const {failed,pending,blocked}=issue;
    issue.label=[failed && failed+" failed check"+(failed===1?"":"s"),
      pending && (failed?pending+" not run":"Checks not run"),blocked && "Export blocked"].filter(Boolean).join(" · ");
  }
  const summary=count?["Checks passed "+passed+" / "+count,qualityRun && "Latest activity: "+qualityRun,
    lastFullSQL?"Last full SQL success in this tab: "+new Date(lastFullSQL).toLocaleString():"No full SQL success in this tab"].filter(Boolean).join(" · "):"";
  return {issues,summary};
}

function widgetFields(widget, source) {
  // Match dashboardSQL's projection limit and table sort key. Counting rows
  // consumes no measure, even if the editor retained a previous selection.
  const fields = widget.kind === "counter" ? [] : [widget.group];
  if (widget.fixedFilter) fields.push(widget.fixedFilter.column);
  if (widget.kind === "table")
    return fields.concat(source.columns.slice(0,150).map(([field]) => field));
  if (widget.op !== "count") fields.push(widget.measure);
  if(widget.kind==="scatter") fields.push(widget.measure);
  if(widget.split) fields.push(widget.split);
  if(widget.secondMeasure) fields.push(widget.secondMeasure);
  return fields;
}

export function catalogImpact({catalog, annotations = [], boards}, table, column) {
  const tables = new Map(catalog.map(t => [keyOf(t), t]));
  if (!tables.has(table)) throw Error("Choose a qualified table from catalog.");
  const inputs = new Map(), consumers = new Map();
  for (const t of catalog) {
    const name = keyOf(t);
    inputs.set(name, t.depends);
    for (const input of t.depends ?? []) {
      if (!consumers.has(input)) consumers.set(input, []);
      consumers.get(input).push(name);
    }
  }
  const descendants = walk(table, consumers);
  const scoped = column !== undefined;
  const trace = scoped ? lineageFor(catalog,table,column) :
    {upstream:walk(table,inputs), downstream:descendants, complete:true};
  const boundaries = [...new Set([table, ...trace.upstream.map(item => item.table)])]
    .filter(name => tables.has(name) && relationKind(tables.get(name))==="table");
  const depth = new Map([[table,0], ...descendants.map(item => [item.table,item.depth])]);
  const fields = new Map();
  if (scoped) {
    for (const item of [{table,column,depth:0},...trace.downstream]) {
      if (!fields.has(item.table)) fields.set(item.table,new Map());
      fields.get(item.table).set(item.column,item.depth);
    }
  }
  const related = scoped ? descendants.filter(item => !fields.has(item.table)).map(item => {
    const t = tables.get(item.table);
    return {...item,complete:t.columns.every((_,i) => t.lineage?.[i]?.complete)};
  }) : [];

  // Each object appears once, via its nearest known binding. Include possible
  // row effects only on downstream views, never as confirmed column links.
  function match(bindings) {
    let known, possible;
    for (const [via,names] of bindings) {
      const distance = depth.get(via);
      if (distance === undefined) continue;
      if (!scoped) {
        if (!known || distance < known.depth) known = {via,depth:distance,scope:"table"};
        continue;
      }
      for (const name of names) {
        const steps = fields.get(via)?.get(name);
        if (steps !== undefined && (!known || steps < known.depth))
          known = {via,depth:steps,scope:"column"};
      }
      if (distance > 0 && (!possible || distance < possible.depth))
        possible = {via,depth:distance,scope:"possible"};
    }
    return known ?? possible;
  }

  const checks = [], charts = [];
  for (const entry of annotations) {
    for (const [index,rule] of (entry.expectations ?? []).entries()) {
      const hit = match(operands(entry,rule));
      if (hit) checks.push({table:entry.table, ...(entry.column === undefined ? {} : {column:entry.column}),
        type:rule.type,index,...hit});
    }
  }
  for (const [board,layout] of (boards?.items ?? []).entries()) {
    const name = layout.name;
    const sources=new Map(dashboardTables(catalog,layout).map(t=>[keyOf(t),t]));
    const exported = new Set(layout.exportSettings?.widgets.map(w => w.index));
    // Private SQL can project new names or alter row membership. Do not
    // claim a particular column is read without column-level proof.
    function use(key,names){
      const d=datasetFor(layout,key);
      if(!d) return match([[catalogKey(key),calculationInputs(layout,key,names)]]);
      const via=d.depends.filter(k=>depth.has(k)).sort((a,b)=>depth.get(a)-depth.get(b))[0];
      if(via) return {via,depth:depth.get(via),scope:scoped?"possible":"table"};
    }
    for (const [index,widget] of layout.widgets.entries()) {
      const {source,title,kind} = widget;
      if (kind==="text") continue;
      const dataset=datasetFor(layout,source);
      if (!dataset && !depth.has(catalogKey(source))) continue;
      const hit = use(source,widgetFields(widget,sources.get(source)));
      const page=layout.pages?.[widget.page ?? 0];
      if (hit) charts.push({board,name,index,title,kind,...(page?{page}:{}),...hit,...(exported.has(index) ? {exported:true} : {})});
    }
    // Only the field binding belongs here. A stored choice can be sensitive.
    for (const [kind,list] of [["filter",layout.filters],["exportFilter",layout.exportSettings?.filters]]) {
      for (const [index,filter] of (list ?? []).entries()) {
        const hit = bindings(filter).map(f=>use(f.source,[f.column])).find(Boolean);
        if (hit) charts.push({board,name,index,title:filter.column,kind,...hit});
      }
    }
  }
  return {...trace,related,boundaries,checks,charts};
}
