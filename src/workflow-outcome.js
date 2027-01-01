// Stable details distinguish new outcomes in the existing history format.
// Only use these labels for display. Saved records never control execution.
export const allExcludedDetail="All upstream tasks were excluded.";
export const excludedDetail="The failure condition was not met.";
export const branchExcludedDetail="The If/else condition selected the other branch.";
export const conditionExcludedDetail="The If/else condition was excluded.";
export const upstreamFailedDetail="An upstream failure prevented the run condition from being met.";
export const disabledDetail="This task was disabled in the job.";
export const upstreamDisabledDetail="A disabled upstream task prevented the run condition from being met.";
export const notSelectedDetail="Not selected for this run.";
export const notStartedDetail="Execution stopped before this task started.";
export const canceledDetail="Execution stopped before completion.";

export const canceledRunDetail="Saved job stopped before completion.";

export function workflowOutcome(task){
  // A stop before the first task produces a run-level failure without a task ID.
  if(task.status==="failed" && task.detail===(task.taskId?canceledDetail:canceledRunDetail)) return "canceled";
  if(!task.taskId) return task.status;
  if(task.status==="skipped"){
    if(task.detail===notSelectedDetail) return "notSelected";
    if(task.detail===disabledDetail || task.detail===upstreamDisabledDetail) return "disabled";
    if([allExcludedDetail,excludedDetail,branchExcludedDetail,conditionExcludedDetail].includes(task.detail)) return "excluded";
    if(task.detail===upstreamFailedDetail) return "upstreamFailed";
  }
  return task.status;
}
