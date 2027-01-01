import { $, button, dialogSignal, node } from "./ui.js";
import { rowLabel, rowRule } from "./folder-rows.js";
import { catalogImpact } from "./catalog-impact.js";
import { inputOptions } from "./input-options.js";
import { scanFiles } from "./folder-files.js";
import { sourceKey } from "./schemas.js";

export async function snapshotFolder(project,plan,signal) {
  const rules=project.sources.filter(s=>s.pattern);
  const scanned=await scanFiles(plan.files,rules,plan.previous,signal);
  const sources=project.sources.map(s=>{
    if (!s.pattern) return s;
    const source=scanned.find(t=>sourceKey(t)===sourceKey(s));
    return {...source,columns:s.columns,csv:s.csv,ignoredColumns:s.ignoredColumns};
  });
  return {...project,sources};
}

const number=n=>n.toLocaleString();
const count=(n,label)=>number(n)+" "+label+(n===1?"":"s");
function changes(source,old) {
  const files=source.manifest;
  const removed=old?.manifest?.filter(f=>!files.some(item=>item.name===f.name)) || [];
  const summary=["added","changed","unchanged"].map(change=>{
    const n=files.filter(f=>f.change===change).length;
    return n?n+" "+change:null;
  }).filter(Boolean);
  if (removed.length) summary.push(removed.length+" removed");
  const copies=files.filter(f=>f.duplicateOf).length;
  if (copies) summary.push(copies+(copies===1?" copy skipped":" copies skipped"));
  const details=node("details",null,"projectReview");
  details.append(node("summary","Files · "+summary.join(" · ")));
  const list=node("ul");
  let index=0;
  function entry(name,reason,stats) {
    const line=node("li");
    line.append(node("span",name),node("span",reason,reason==="removed"?"loss":""));
    if (stats) line.append(node("span",number(stats.raw)+" read · "+number(stats.raw-stats.kept)+
      " excluded · "+number(stats.kept)+" kept"));
    list.append(line);
  }
  for (const file of files) {
    if (file.duplicateOf) entry(file.name,"Copy of "+file.duplicateOf+" · skipped");
    else entry(file.name,file.change,source.stats.contributions[index++]);
  }
  for (const file of removed) entry(file.name,"removed");
  details.append(list);
  if (index>1 && source.rowMode!=="append")
    details.append(node("p",source.recordKey?"The first file with each ID gets credit for it.":
      "Each row counts toward the file with the most copies. The first file breaks ties.","folderTip"));
  if (removed.length) details.open=true;
  return details;
}

function counts(source,old) {
  const {raw,kept}=source.stats;
  const totals=node("div",null,"folderTotals");
  const prior=old?.stats?.kept;
  totals.append(node("span",number(raw)+" read"),
    node("span",number(raw-kept)+(raw-kept===1?" repeat excluded":" repeats excluded")),
    node("strong",(prior==null?"":number(prior)+" → ")+number(kept)+" kept",prior>kept?"loss":""));
  return totals;
}

// Keep the old controls (including file inputs) intact until the staged
// snapshot is accepted. Back releases the candidate and returns to the form.
export function reviewFolder(project,{previous=[],confirm,editRules},quality=[],catalog,boards,issue) {
  const content=$("content"),actions=$("actions"),title=$("title");
  const saved={content:[...content.childNodes],actions:[...actions.childNodes],title:title.textContent};
  const view=node("div",null,"folderReview");
  const rules=[],approvals=[];
  // Both the selector and the review action reflect the same staged settings.
  let update;
  const tables=project.sources.filter(s=>s.pattern);
  const n=project.views.length;
  const checks=node("div");
  view.append(checks);
  checks.append(node("p",project.folder.name+" · "+count(tables.length,"table")+
    (n?" · "+count(n,"saved view")+" checked":"")));
  if (issue) checks.append(issue);
  else if (quality.length) {
    const failed=quality.filter(q=>!q.passed);
    checks.append(node("p",(quality.length-failed.length)+" of "+count(quality.length,"expectation")+" passed.",
      failed.length?"loss":""));
    for (const result of failed) {
      const target=result.table+(result.column?" · "+result.column:"");
      checks.append(node("p",target+" · "+result.type.replaceAll("_"," ")+" · "+
        (result.total?count(result.failed,"failed row"):"Empty table"),"loss"));
    }
  }
  for (const source of tables) {
    const target=sourceKey(source);
    const old=previous.find(s=>sourceKey(s)===target);
    const section=node("section");
    section.setAttribute("aria-label",target);
    section.append(node("h3",target),node("code",source.pattern));
    if (old?.file) section.append(node("p","Replaces the single file "+old.file.name+".","loss"));
    if (old?.fileCount) section.append(node("p","Replaces the "+old.fileCount+" files previously combined in this table.","loss"));
    const preview=node("div");
    preview.append(counts(source,old),changes(source,old));
    if (editRules) {
      const rule=rowRule(source,()=>update());
      rules.push({source,rule,preview});
      section.append(rule.box);
    } else section.append(node("small",rowLabel(source),"appliedRule"));
    section.append(preview);
    const additions=source.stats.additions;
    if(source.ignoredColumns?.length)
      section.append(node("p","Already excluded · "+source.ignoredColumns.map(([key])=>key).join(", ")));
    if(additions?.length){
      const {ignoredColumns}=inputOptions({...source,ignoredColumns:[...(source.ignoredColumns||[]),...additions]});
      const impact=catalogImpact({catalog,annotations:project.annotations,boards},target);
      const downstream=impact.downstream.map(t=>t.table);
      const dashboards=[...new Map(impact.charts.map(c=>[c.board,c.name])).values()];
      const refs=[...downstream,...dashboards];
      const review=node("div",null,"schemaImpact");
      const input=node("input");
      input.type="checkbox";
      const label=node("label",null,"check");
      label.append(input,"Exclude "+(additions.length===1?"this field":"these fields")+" from "+target);
      review.append(node("strong",count(additions.length,"new field")),
        node("p",additions.map(([key,type])=>key+" · "+type).join(", ")),
        node("p","Downstream · "+[count(downstream.length,"view"),count(impact.checks.length,"check"),
          count(dashboards.length,"dashboard")].join(" · ")));
      if(refs.length) review.append(node("code",refs.slice(0,6).join(", ")+(refs.length>6?" and "+(refs.length-6)+" more":"")));
      review.append(node("p","These totals use only the saved columns. "+
        (source.rowMode==="append"?"":"Rows that differ only in excluded fields may count as repeats. ")+
        "The rule carries forward on refresh and save."),label);
      section.append(review);
      approvals.push({review,input,source,ignoredColumns});
    }
    view.append(section);
  }
  const note=node("p",null,"folderTip");
  note.setAttribute("role","status");
  view.append(note);
  return new Promise(resolve=>{
    const signal=dialogSignal();
    const cancelled=()=>resolve(false);
    function finish(accept) {
      signal.removeEventListener("abort",cancelled);
      content.replaceChildren(...saved.content);
      actions.replaceChildren(...saved.actions);
      title.textContent=saved.title;
      $("dialog").scrollTop=0;
      $("close").disabled=true;
      resolve(accept);
    }
    const changed=()=>rules.some(({rule})=>rule.changed());
    const apply=button(confirm,()=>{
      if (!changed()) {
        if (issue || approvals.some(a=>!a.input.checked)) return;
        for(const {source,ignoredColumns} of approvals) source.ignoredColumns=ignoredColumns;
        return finish(true);
      }
      editRules(rules.map(({source,rule})=>({layer:source.layer,name:source.name,...rule.read(),
        columns:source.columns,csv:source.csv})));
      finish(false);
    },"accent");
    update=()=>{
      const pending=changed(),invalid=rules.some(({rule})=>!rule.valid());
      title.textContent=issue && !pending?"Refresh blocked":"Review folder changes";
      checks.hidden=pending;
      for (const {review} of approvals) review.hidden=pending;
      for (const {rule,preview} of rules) preview.hidden=rule.changed();
      apply.disabled=invalid || (!pending && (!!issue || approvals.some(a=>!a.input.checked)));
      apply.textContent=pending?"Recheck rows":confirm;
      note.textContent=invalid?"Choose an ID column for each table that matches by ID.":
        pending?"Recheck rows to update the file counts and quality checks.":
        "Refresh rebuilds each table from the current files. Identical files count once per table. "+
        (previous.length?"Removed files stop contributing rows.":"");
    };
    for (const {input} of approvals) input.onchange=update;
    update();
    signal.addEventListener("abort",cancelled,{once:true});
    content.inert=false;
    content.replaceChildren(view);
    actions.replaceChildren(button("Back",()=>finish(false)),apply);
    $("close").disabled=false;
    $("dialog").scrollTop=0;
    title.tabIndex=-1;
    title.focus({preventScroll:true});
  });
}
