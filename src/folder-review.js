import { $, button, dialogSignal, field, node, select } from "./ui.js";
import { scanFiles } from "./folder-files.js";

export async function snapshotFolder(project,plan,signal) {
  const rules=project.sources.filter(s=>s.pattern);
  const scanned=await scanFiles(plan.files,rules,plan.previous,signal);
  const sources=project.sources.map(s=>{
    if (!s.pattern) return s;
    const source=scanned.find(t=>t.name===s.name);
    return {...source,columns:s.columns};
  });
  return {...project,sources};
}

const number=n=>n.toLocaleString();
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
  details.append(node("summary",summary.join(" · ")));
  const list=node("ul");
  for (const file of files) {
    const reason=file.change+(file.duplicateOf?" · same contents as "+file.duplicateOf:"");
    list.append(node("li",file.name+" · "+reason));
  }
  for (const file of removed) list.append(node("li",file.name+" · removed","loss"));
  details.append(list);
  if (removed.length) details.open=true;
  return details;
}

const allColumns="All columns";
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
export function reviewFolder(project,{previous=[],confirm,editKeys},quality=[]) {
  const content=$("content"),actions=$("actions"),title=$("title");
  const saved={content:[...content.childNodes],actions:[...actions.childNodes],title:title.textContent};
  const view=node("div",null,"folderReview");
  const keys=[];
  const tables=project.sources.filter(s=>s.pattern);
  const n=project.views.length;
  view.append(node("p",project.folder.name+" · "+tables.length+" Bronze "+(tables.length===1?"table":"tables")+
    (n?" · "+n+" saved "+(n===1?"view":"views")+" checked":"")));
  if (quality.length) {
    const failed=quality.filter(q=>!q.passed);
    view.append(node("p",(quality.length-failed.length)+" of "+quality.length+" expectations passed.",
      failed.length?"loss":""));
    for (const result of failed) {
      const target=result.table+(result.column?" · "+result.column:"");
      view.append(node("p",target+" · "+result.type.replaceAll("_"," ")+" · "+
        (result.total?result.failed.toLocaleString()+" failed rows":"Empty table"),"loss"));
    }
  }
  for (const source of tables) {
    const old=previous.find(s=>s.name===source.name);
    const section=node("section");
    section.append(node("h3","bronze."+source.name),node("code",source.pattern));
    if (old?.file) section.append(node("p","Replaces the single file "+old.file.name+".","loss"));
    section.append(counts(source,old),changes(source,old));
    if (editKeys) {
      const key=select([["",allColumns],...source.columns.map(([name])=>[name,name])],source.recordKey??"");
      keys.push({source,key});
      section.append(field("Match records by",key));
    } else section.append(node("small",source.recordKey===null?"Match all columns":"Unique ID · "+source.recordKey));
    view.append(section);
  }
  const note=node("p",null,"folderTip");
  view.append(note);
  if (previous.length) view.append(node("p","This replaces the current tables. Files removed from the folder stop contributing rows."));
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
    const changed=()=>keys.some(({source,key})=>key.value!==(source.recordKey??""));
    const apply=button(confirm,()=>{
      if (!changed()) return finish(true);
      editKeys(keys.map(({source,key})=>({name:source.name,recordKey:key.value||null,columns:source.columns})));
      finish(false);
    },"accent");
    function update() {
      apply.textContent=changed()?"Recheck rows":confirm;
      note.textContent=changed()?"Recheck totals with the new matching rule before applying.":
        (tables.some(t=>!t.recordKey)?"When all columns match, we keep the highest count of that row in any one file. ":"")+
        (editKeys || tables.some(t=>t.recordKey)?"A unique ID keeps one row per exact ID, including spaces. Blank IDs and conflicts stop the refresh.":"");
    }
    for (const {key} of keys) key.onchange=update;
    update();
    signal.addEventListener("abort",cancelled,{once:true});
    title.textContent="Review folder changes";
    content.inert=false;
    content.replaceChildren(view);
    actions.replaceChildren(button("Back",()=>finish(false)),apply);
    $("close").disabled=false;
    $("dialog").scrollTop=0;
    title.tabIndex=-1;
    title.focus({preventScroll:true});
  });
}
