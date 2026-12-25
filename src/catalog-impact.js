import { lineageFor } from "./catalog-model.js";
import { keyOf } from "./project.js";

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

function widgetFields(widget, source) {
  // Match dashboardSQL's projection limit and table sort key. Counting rows
  // consumes no measure, even if the editor retained a previous selection.
  if (widget.kind === "table")
    return [widget.group, ...source.columns.slice(0,150).map(([field]) => field)];
  const fields = widget.kind === "counter" ? [] : [widget.group];
  if (widget.op !== "count") fields.push(widget.measure);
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
    .filter(name => tables.get(name)?.layer === "bronze");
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
    const exported = new Set(layout.exportSettings?.widgets.map(w => w.index));
    for (const [index,widget] of layout.widgets.entries()) {
      const {source,title,kind} = widget;
      if (!depth.has(source)) continue;
      const hit = match([[source,widgetFields(widget,tables.get(source))]]);
      const page=layout.pages?.[widget.page ?? 0];
      if (hit) charts.push({board,name,index,title,kind,...(page?{page}:{}),...hit,...(exported.has(index) ? {exported:true} : {})});
    }
    // Only the field binding belongs here. A stored choice can be sensitive.
    for (const [kind,list] of [["filter",layout.filters],["exportFilter",layout.exportSettings?.filters]]) {
      for (const [index,filter] of (list ?? []).entries()) {
        const hit = match([[filter.source,[filter.column]]]);
        if (hit) charts.push({board,name,index,title:filter.column,kind,...hit});
      }
    }
  }
  return {...trace,related,boundaries,checks,charts};
}
