import {validateBoards} from "./dashboard-model.js";
import {dashboardSQL, optionsSQL} from "./dashboard-sql.js";
import {runQuality} from "./catalog-model.js";

export async function validateDashboard(layout,catalog,request) {
  const table = item => catalog.find(t => t.layer+"."+t.name === item.source);
  for (const f of layout.filters) await request({op:"run", sql:optionsSQL(table(f), f.column)});
  for (const w of layout.widgets) await request({op:"run", sql:dashboardSQL(table(w), w)});
}

export async function validateCheck({name,sql},request) {
  let reply;
  try { reply=await request({op:"run",sql}); }
  catch (error) { throw Error("Check “" + name + "” failed to run. " + error.message); }
  const {fields,types,rows,more}=reply;
  if (fields.length!==1 || rows.length!==1 || more || types[0]!=="BOOLEAN")
    throw Error("Check “" + name + "” must return exactly one BOOLEAN.");
  return {name,passed:rows[0][0]===true};
}

// Run only saved SQL against the worker's immutable input snapshot. A broken
// branch cannot earn a pass through a downstream query that skips a bad cast.
export async function executeTasks({project,catalog,request,report,stopped=()=>false}) {
  const blocked=new Set(), quality=[],checks=[];
  let ok=true;
  async function task(item,action) {
    if (stopped()) throw Error("Job stopped.");
    const start=Date.now();
    let status="succeeded",detail;
    if (item.dependsOn?.some(key=>blocked.has(key))) {
      status="skipped";
      detail="An upstream table failed its scan.";
    } else {
      try {
        detail=await action();
        if (detail) status="failed";
      } catch {
        status="failed";
        detail=stopped()?"Execution stopped before completion.":
          item.kind==="check"?"Check the SQL and return exactly one Boolean value.":
          item.kind==="dashboard"?"Review dashboard sources, fields and calculations.":
          item.kind==="quality"?"Check the expectation and input columns.":
          "Could not scan all rows. Check the source data and SQL expressions.";
      }
    }
    if (status!=="succeeded") {
      ok=false;
      if (item.output) blocked.add(item.output);
    }
    report({...item,status,durationMs:Math.max(0,Date.now()-start),...(detail?{detail}:{})});
  }

  for (const table of catalog) {
    const key=table.layer+"."+table.name;
    await task({name:key,kind:"sql",output:key,dependsOn:table.depends},async()=>{
      await request({op:"scan",key});
    });
  }
  for (const a of project.annotations || []) {
    if (!a.expectations?.length) continue;
    const deps=[...new Set([a.table,...a.expectations.map(r=>r.source).filter(Boolean)])];
    const label=a.table+(a.column===undefined?"":"."+a.column.replace(/[\x00-\x1f]/g," "));
    await task({kind:"quality",name:label.slice(0,160),dependsOn:deps},async()=>{
      const results=await runQuality([a],catalog,request);
      quality.push(...results);
      const count=results.filter(r=>!r.passed).length;
      if (count) return count+" of "+results.length+" expectations failed. Review Quality in the catalog.";
    });
  }
  for (const check of project.checks || []) {
    let dependsOn=[];
    try { ({depends:dependsOn}=await request({op:"dependencies",sql:check.sql})); }
    catch { /* A failed parse is reported by the check itself. */ }
    await task({kind:"check",name:check.name,dependsOn},async()=>{
      const result=await validateCheck(check,request);
      checks.push(result);
      if (!result.passed) return "The check returned false or NULL. Review its SQL and inputs.";
    });
  }
  for (const board of project.boards?.items || []) {
    const dependsOn=[...new Set([board.source,...board.widgets.map(w=>w.source),...board.filters.map(f=>f.source)])];
    await task({kind:"dashboard",name:board.name,dependsOn},async()=>{
      validateBoards({items:[board],active:0},catalog);
      await validateDashboard(board,catalog,request);
    });
  }
  return {ok,quality,checks};
}
