import { dashboardSQL } from "./dashboard-sql.js";
import { makeSnapshot, projectWidget } from "./share-model.js";

export function scopeFor(board,selected,values) {
  const sources=new Set(selected.map(item=>board.widgets[item.index].source));
  return values.filter(f=>sources.has(f.source));
}

export function sameScope(a,b) {
  return a.length===b.length && a.every(f=>b.some(g=>
    f.source===g.source && f.column===g.column && f.value===g.value));
}

// Persist labels, never offsets in a ranked or clipped chart. A duplicate
// display label cannot safely identify which group the author meant.
export function groupPositions(rows,groups) {
  return groups.map(label=>{
    const index=rows.findIndex(row=>row[0]===label);
    return index!==-1 && rows.findLastIndex(row=>row[0]===label)===index ? index : -1;
  });
}

function query(table,widget,filters) {
  return dashboardSQL(table(widget.source),widget,filters.filter(f=>f.source===widget.source));
}

// Only regenerate the selected widgets. Editing the selection also needs
// the other available charts, under the same restrictions.
export async function savedAnswers({board,table},settings,editing,run) {
  const selected=new Set(settings.widgets.map(item=>item.index));
  const plans=board.widgets.map((widget,i)=>{
    if (widget.kind==="table" || (!editing && !selected.has(i))) return null;
    try { return query(table,widget,settings.filters); }
    catch (error) {
      if (selected.has(i)) throw error;
      return null;
    }
  });
  const answers=await run(plans.filter(Boolean));
  return plans.map(sql=>sql?{...answers.get(sql),sql}:null);
}

export function projected({board,table},index,answer,title,filters) {
  const widget=board.widgets[index];
  if (query(table,widget,filters)!==answer?.sql) throw Error("Reload the dashboard before sharing it.");
  return projectWidget(widget,answer,title);
}

// DuckDB groups typed values before forming text labels. A second group
// with the same text (e.g. a UNION of 42 and "42") can be beyond the
// chart's display limit. Require exactly one native match for each key.
function groupCheck(table,{source,column,value},scope=[]) {
  return query(table,{source,kind:"bar",op:"count",measure:null,group:column,sort:"value",limit:1},
    scope.concat({source,column,value}));
}

export async function buildSnapshot(context,settings,answers,run) {
  const {board,table}=context;
  const {title,widgets,groups,filters}=settings;
  const base=widgets.map(({index,title})=>projected(context,index,answers[index],title,filters));
  const views=[base];
  const driver=settings.driver===null?null:widgets.findIndex(item=>item.index===settings.driver);
  const choices=driver===null?[]:groupPositions(base[driver].rows,groups);
  if (choices.includes(-1))
    throw Error("A linked group is missing, ambiguous, or outside the chart limit. Edit settings to review the groups.");
  const checks=filters.map(f=>groupCheck(table,f));
  const plans=[];
  if (driver!==null) {
    const {source,group}=board.widgets[settings.driver];
    for (const value of groups) {
      const restriction={source,column:group,value};
      checks.push(groupCheck(table,restriction,filters));
      const restricted=filters.concat(restriction);
      plans.push(widgets.map(({index},i)=>{
        const widget=board.widgets[index];
        return i===driver || widget.source!==source ? null : query(table,widget,restricted);
      }));
    }
  }
  if (checks.length) {
    const results=await run([...checks,...plans.flat().filter(Boolean)]);
    for (const sql of checks) {
      const result=results.get(sql);
      if (result?.error || result?.more!==false || result.rows?.length!==1)
        throw Error("A filter or linked group no longer has one exact match. Check the filters and groups before sharing.");
    }
    for (const plan of plans) {
      views.push(plan.map((sql,i)=>sql===null?base[i]:
        projectWidget(board.widgets[widgets[i].index],results.get(sql),base[i].title)));
    }
  }
  return makeSnapshot({title,created:new Date().toISOString(),filtered:filters.length>0,driver,choices,views});
}
