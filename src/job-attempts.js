import {node} from "./dom.js";
import {status,duration} from "./job-graph.js";
import {workflowOutcome} from "./workflow-outcome.js";

const clock=new Intl.DateTimeFormat(undefined,{
  hour:"2-digit",minute:"2-digit",second:"2-digit",fractionalSecondDigits:3
});

export function attemptHistory(task){
  const section=node("div",null,"jobAttempts");
  const list=node("ol");
  list.setAttribute("aria-label","Attempts");
  const title=node("div");
  title.append(node("strong","Attempts"),node("span",duration(task.durationMs)+" total"));
  section.append(title,list);
  task.attemptLog.forEach((entry,i)=>{
    const item=node("li");
    const start=node("time",clock.format(entry.startedAt));
    const date=new Date(entry.startedAt);
    start.dateTime=date.toISOString();
    start.title=date.toLocaleString();
    const meta=node("div");
    meta.append(start);
    if(entry.position) meta.append(node("span",(task.kind==="query"?"Statement ":"Cell ")+entry.position));
    item.append(node("strong",i?"Retry "+i:"Initial"),status(entry.status),
      node("span",duration(entry.durationMs)),meta);
    list.append(item);
  });
  if(workflowOutcome(task)==="canceled" && task.attemptLog.at(-1).status==="failed")
    section.append(node("div","Canceled while waiting to retry.","jobHint"));
  else if(task.attempts>1)
    section.append(node("div","Total includes time between attempts.","jobHint"));
  return section;
}
