import {workflowRevision} from "./workflow-model.js";
import {validateBoards} from "./dashboard-model.js";
import {dashboardSQL, optionsSQL} from "./dashboard-sql.js";
import {runQuality} from "./catalog-model.js";
import {checkInputs,failedBaseline,prepareExecution,reusedDetail} from "./job-repair.js";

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
export async function executeTasks({project,catalog,request,report,stopped=()=>false,tasks,repair}) {
  const records=prepareExecution({project,catalog,tasks,repair});
  const blocked=new Set(), quality=[],checks=[], outcomes=[];
  const reuse=new Set(repair?.reuse);
  let ok=true;
  let reads;
  async function activeRequest(message) {
    if (stopped()) throw Error("Job stopped.");
    const response=await request(message);
    if (message.op==="scan") reads.add(message.key);
    if (message.op==="run") for(const key of response?.depends || []) reads.add(key);
    return response;
  }
  async function run(item,definition) {
    if (item.kind==="sql") {
      await activeRequest({op:"scan",key:item.output});
    } else if (item.kind==="quality") {
      const results=await runQuality([definition],catalog,activeRequest);
      quality.push(...results);
      const count=results.filter(r=>!r.passed).length;
      if (count) return count+" of "+results.length+" expectations failed. Review Quality in the catalog.";
    } else if (item.kind==="check") {
      const result=await validateCheck(definition,activeRequest);
      checks.push(result);
      if (!result.passed) return "The check returned false or NULL. Review its SQL and inputs.";
    } else {
      validateBoards({items:[definition],active:0},catalog);
      await validateDashboard(definition,catalog,activeRequest);
    }
  }
  for (const [i,{definition,...item}] of records.entries()) {
    if (stopped()) throw Error("Job stopped.");
    reads=new Set();
    if (tasks?.[i].signature) item.revision=await workflowRevision(tasks[i].signature);
    if (reuse.has(tasks?.[i].id)) {
      report({...item,status:"skipped",durationMs:0,detail:reusedDetail});
      continue;
    }
    if (item.kind==="check" && !item.dependsOn)
      item.dependsOn=await checkInputs(definition,request) || [];
    if (stopped()) throw Error("Job stopped.");
    const start=Date.now();
    let status="succeeded",detail;
    if (item.dependsOn?.some(key=>blocked.has(key))) {
      status="skipped";
      detail="An upstream table failed its scan.";
    } else {
      try {
        detail=await run(item,definition);
        if (detail) status="failed";
      } catch {
        status="failed";
        detail=item.kind==="check"?"Check the SQL and return exactly one Boolean value.":
          item.kind==="dashboard"?"Review dashboard sources, fields and calculations.":
          item.kind==="quality"?"Check the expectation and input columns.":
          "Could not scan all rows. Check the source data and SQL expressions.";
      }
    }
    if (stopped()) {
      status="failed";
      detail="Execution stopped before completion.";
    }
    if (status!=="succeeded") {
      ok=false;
      if (item.output) blocked.add(item.output);
    }
    if (tasks && !repair) outcomes.push(status);
    if(tasks && reads.size) item.reads=[...reads];
    report({...item,status,durationMs:Math.max(0,Date.now()-start),...(detail?{detail}:{})});
    if (stopped()) throw Error("Job stopped.");
  }
  const result={ok,quality,checks};
  if (tasks) result.baseline=repair || stopped() ? null : failedBaseline(tasks,outcomes);
  return result;
}
