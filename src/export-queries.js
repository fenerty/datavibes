import { dashboardSQL } from "./dashboard-sql.js";
import {shareable} from "./dashboard-model.js";
import {contains,valueMode} from "./dashboard-choices.js";
import {bindings,dashboardRead,datasetFor} from "./dashboard-data.js";
import { makeSnapshot, projectWidget } from "./share-model.js";

export function scopeFor(board,selected,values) {
  const sources=new Set(selected.map(item=>board.widgets[item.index].source));
  const included=new Set(selected.map(item=>item.index));
  return values.filter(f=>sources.has(f.source)).flatMap(f=>{
    if (!f.targets) return [f];
    const targets=f.targets.filter(index=>included.has(index));
    return targets.length ? [{...f,targets}] : [];
  });
}

function sameTargets(a,b) {
  return a===b || !!(a && b && a.length===b.length && a.every(i=>b.includes(i)));
}

export function sameScope(a,b) {
  return a.length===b.length && a.every(f=>b.some(g=>
    f.source===g.source && f.column===g.column && JSON.stringify(f.value)===JSON.stringify(g.value) && sameTargets(f.targets,g.targets)));
}

// Keep a saved link independent of later edits to the private dashboard.
// Use the design's scope for new links, including a click without a selection.
export function driverTargets(board,index,selected,saved) {
  const {source,group}=board.widgets[index];
  const targets=index===saved?.driver ? saved.driverTargets :
    board.filters.find(f=>bindings(f).some(b=>b.source===source && b.column===group))?.targets;
  return targets?.filter(i=>i!==index && board.widgets[i].source===source && selected.some(item=>item.index===i));
}

export function differentLinks(board,selected,settings) {
  const {driver}=settings;
  return selected.some(item=>item.index===driver) &&
    !sameTargets(driverTargets(board,driver,selected,settings),driverTargets(board,driver,selected));
}

// Persist labels, never offsets in a ranked or clipped chart. A duplicate
// display label cannot safely identify which group the author meant.
export function groupPositions(rows,groups) {
  return groups.map(label=>{
    const index=rows.findIndex(row=>row[0]===label);
    return index!==-1 && rows.findLastIndex(row=>row[0]===label)===index ? index : -1;
  });
}

function applies(f,widget,index) {
  return f.source===widget.source && (!f.targets || f.targets.includes(index));
}

// For private review and consistency checks only. The widget owns its
// predicate, so dashboardSQL applies it even with no interactive filters.
export function fixedFilters(board,widgets) {
  return widgets.flatMap(({index})=>{
    const {source,fixedFilter}=board.widgets[index];
    return fixedFilter ? [{source,column:fixedFilter.column,value:fixedFilter.value,targets:[index]}] : [];
  });
}

export function parameterizedWidgets(board,widgets) {
  return widgets.map(w=>w.index).filter(i=>datasetFor(board,board.widgets[i].source)?.parameters?.length);
}

// A fixed driver can still display values outside the current selection.
// Intersecting two different exact values on one field would falsely show
// zero for every affected metric. Never silently replace the saved value.
export function conflicts(board,driver,targets,widgets,filters,value) {
  const {source,group}=board.widgets[driver];
  return filters.concat(fixedFilters(board,widgets)).some(f=>f.source===source && f.column===group && !contains(f.value,value) &&
    widgets.some(({index})=>index!==driver && (!targets || targets.includes(index)) &&
      applies(f,board.widgets[index],index)));
}

function query(table,widget,filters,index) {
  const source=table(widget.source);
  return dashboardRead(source,dashboardSQL(source,widget,filters.filter(f=>applies(f,widget,index))));
}

const requestFields=plan=>typeof plan==="string"?{sql:plan}:plan;

// Only regenerate the selected widgets. Editing the selection also needs
// the other available charts, under the same restrictions.
export async function savedAnswers({board,table},settings,editing,run) {
  const selected=new Set(settings.widgets.map(item=>item.index));
  const plans=board.widgets.map((widget,i)=>{
    if (!shareable(widget) || (!editing && !selected.has(i))) return null;
    try { return query(table,widget,settings.filters,i); }
    catch (error) {
      if (selected.has(i)) throw error;
      return null;
    }
  });
  const answers=await run(plans.filter(Boolean));
  return plans.map(plan=>plan?{...answers.get(plan),...requestFields(plan)}:null);
}

export function projected({board,table},index,answer,title,filters) {
  const widget=board.widgets[index];
  const {sql,parameters}=requestFields(query(table,widget,filters,index));
  if (sql!==answer?.sql || JSON.stringify(parameters)!==JSON.stringify(answer.parameters))
    throw Error("Reload the dashboard before sharing it.");
  return projectWidget(widget,answer,title);
}

// DuckDB groups typed values before forming text labels. A second group
// with the same text (e.g. a UNION of 42 and "42") can be beyond the
// chart's display limit. Require exactly one native match for each key.
function groupCheck(table,{source,column,value},scope=[]) {
  const t=table(source);
  const widget={source,kind:"bar",op:"count",measure:null,group:column,sort:"value",limit:1};
  return dashboardRead(t,dashboardSQL(t,widget,scope.concat({source,column,value})));
}

export async function buildSnapshot(context,settings,answers,run) {
  const {board,table}=context;
  const {title,widgets,groups,filters,driverTargets}=settings;
  const base=widgets.map(({index,title})=>projected(context,index,answers[index],title,filters));
  const restrictions=filters.concat(fixedFilters(board,widgets));
  const parameterized=parameterizedWidgets(board,widgets);
  // Only disclose display hints about scope, never the targets, field names,
  // private page names or query predicates.
  if (parameterized.length || restrictions.some(f=>f.targets)) widgets.forEach(({index},i)=>{
    base[i].filtered=parameterized.includes(index) || restrictions.some(f=>applies(f,board.widgets[index],index));
  });
  if (driverTargets) widgets.forEach(({index},i)=>{
    base[i].linked=driverTargets.includes(index);
  });
  const views=[base];
  const driver=settings.driver===null?null:widgets.findIndex(item=>item.index===settings.driver);
  const choices=driver===null?[]:groupPositions(base[driver].rows,groups);
  if (choices.includes(-1))
    throw Error("A linked group is missing, ambiguous, or outside the chart limit. Edit settings to review the groups.");
  // Calendar bounds need not coincide with records. Exact labels, including
  // every private multi-selection, must still resolve unambiguously.
  const checks=restrictions.flatMap(f=>valueMode(f.value)==="range"?[]:
    [f.value].flat().map(value=>groupCheck(table,{...f,value})));
  const plans=[];
  if (driver!==null) {
    const {source,group}=board.widgets[settings.driver];
    const recipients=widgets.filter(({index})=>index!==settings.driver &&
      board.widgets[index].source===source && (!driverTargets || driverTargets.includes(index)));
    if (!recipients.length) throw Error("Include a visualization that uses this filter.");
    // A label must identify the same native group for the driver and all
    // recipients, even when one chart ignores another filter.
    const shared=filters.filter(f=>f.source===source && (!f.targets ||
      (f.targets.includes(settings.driver) && recipients.every(t=>f.targets.includes(t.index)))));
    for (const value of groups) {
      if (conflicts(board,settings.driver,driverTargets,widgets,filters,value))
        throw Error("This linked group conflicts with a filter. Check the dashboard and widget filters or choose another group.");
      const restriction={source,column:group,value};
      checks.push(groupCheck(table,restriction,shared));
      const restricted=filters.concat(restriction);
      plans.push(widgets.map(item=>recipients.includes(item)
        ? query(table,board.widgets[item.index],restricted,item.index) : null));
    }
  }
  if (checks.length) {
    const results=await run([...checks,...plans.flat().filter(Boolean)]);
    for (const check of checks) {
      const result=results.get(check);
      if (result?.error || result?.more!==false || result.rows?.length!==1)
        throw Error("A filter or linked group no longer has one exact match. Check the filters and groups before sharing.");
    }
    for (const plan of plans) {
      views.push(plan.map((request,i)=>request===null?base[i]:
        {...base[i],...projectWidget(board.widgets[widgets[i].index],results.get(request),base[i].title)}));
    }
  }
  const filtered=restrictions.length>0 || parameterized.length>0;
  return makeSnapshot({title,created:new Date().toISOString(),filtered,driver,choices,views});
}
