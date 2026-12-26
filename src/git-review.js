import {$,node,select,field,button,picker,modal,dialogSignal,problem,action,download,dismiss} from "./ui.js";
import {readArchive,maxArchiveBytes,changedSpan} from "./version-source.js";
import {gitFiles,gitChanges,gitPatch} from "./git-files.js";

const note=text=>node("p",text,"versionNote");
const archive=items=>JSON.stringify({format:"datavibes-source-v1",items});
const byId=items=>new Map(items.map(x=>[x.id,x]));
const count=n=>n+" file"+(n===1?"":"s");

// Document selection keeps cell files, names and ordering together.
function groups(base,current){
  const old=byId(base),now=byId(current);
  const files=item=>item?gitFiles([item]):new Map();
  const rows=[];
  for(const id of new Set([...now.keys(),...old.keys()])){
    const a=old.get(id),b=now.get(id);
    const changes=gitChanges(files(a),files(b));
    if(changes.length) rows.push({item:b || a,changes,status:!a?"Added":!b?"Deleted":"Modified"});
  }
  return rows.sort((a,b)=>a.item.name.localeCompare(b.item.name));
}

function diff({path,before,after,status}){
  const panel=node("section",null,"gitDiff");
  const details=node("details");
  details.append(node("summary",status+" · "+path));
  const pair=node("div",null,"versionPair");
  const spans=changedSpan(before??"",after??"");
  for(const [i,value] of [before,after].entries()){
    const side=node("section"),code=node("pre");
    side.append(node("strong",i?"Saved workspace":"Base"));
    if(value===undefined) side.append(note(i?"Deleted":"New file"));
    else {
      for(const [j,lines] of spans[i].entries()) if(lines.length)
        code.append(node(j===1?"mark":"span",lines.join("\n")+"\n"));
      side.append(code);
    }
    pair.append(side);
  }
  details.append(pair);
  panel.append(details);
  return panel;
}

export function reviewGit(current,versions,date,keepIds){
  const selectBase=select([["new","Empty folder · first patch"],["file","Choose version file…"],
    ...versions.map((v,i)=>[String(i),date(v)])]);
  const file=picker(".json"),panel=node("div",null,"versionPanel");
  const heading=node("div",null,"versionHeader");
  const body=node("div",null,"versionBody");
  const list=node("div",null,"versionList gitList"),preview=node("div",null,"gitPreview");
  const summary=node("strong");
  const all=node("input");
  all.type="checkbox";
  const include=node("label","Include all","check");
  include.prepend(all);
  const location=field("Base",selectBase);
  selectBase.setAttribute("aria-label","Base");
  const local=field("Git base (.version.json)",file);
  local.hidden=true;
  heading.append(location,local);
  const bar=node("div",null,"gitBar");
  bar.append(include,summary);
  panel.append(heading,note("Compare with saved queries, notebook source and dashboard designs. Draft query edits and results stay out. No repository access."),bar,body);
  body.append(list,preview);
  let base=[],rows=[],selected=new Set(),generation=0,review;
  function open(){
    modal("Git changes",panel);
    action("Cancel",dismiss);
    review=action("Review patch",confirm,"accent");
    update();
  }
  function update(){
    const files=rows.filter(r=>selected.has(r)).flatMap(r=>r.changes);
    const deletions=files.filter(f=>f.status==="Deleted").length;
    summary.textContent=count(files.length)+" selected"+(deletions?" · "+deletions+" deleted":"");
    all.disabled=!rows.length;
    all.checked=!!rows.length && rows.length===selected.size;
    all.indeterminate=selected.size>0 && !all.checked;
    review.disabled=!files.length;
  }
  function draw(){
    list.replaceChildren();
    preview.replaceChildren();
    const show=(row,link)=>{
      for(const b of list.querySelectorAll("button")) b.setAttribute("aria-pressed",String(b===link));
      const {item,changes}=row;
      preview.replaceChildren(node("strong",[item.folder,item.name].filter(Boolean).join(" / ")));
      const ordered=[...changes].sort((a,b)=>Number(a.path.endsWith(".json"))-Number(b.path.endsWith(".json")));
      for(const change of ordered) preview.append(diff(change));
      preview.querySelector("details").open=true;
      preview.scrollTop=0;
    };
    for(const row of rows){
      const {item,changes,status}=row;
      const label=node("div",null,"gitEntry");
      const check=node("input");
      check.type="checkbox";
      check.setAttribute("aria-label","Include "+(rows.some(r=>r!==row && r.item.name===item.name)?[item.folder,item.type,item.name].filter(Boolean).join(" / "):item.name));
      const link=button("",()=>show(row,link));
      link.title=[item.folder,item.name].filter(Boolean).join(" / ");
      link.append(node("span",item.name),node("small",status+" · "+item.type+" · "+count(changes.length)));
      check.onchange=()=>{
        if(check.checked) selected.add(row);
        else selected.delete(row);
        show(row,link);
        update();
      };
      label.append(check,link);
      list.append(label);
    }
    if(rows.length) show(rows[0],list.querySelector("button"));
    else preview.append(note(current.length || base.length?"No changes from this base.":"Save a query, notebook or dashboard first, or choose a base to review deletions."));
    update();
  }
  all.onchange=()=>{
    selected=new Set(all.checked?rows:[]);
    for(const check of list.querySelectorAll("input")) check.checked=all.checked;
    update();
  };
  async function compare(){
    const token=++generation,signal=dialogSignal(),value=selectBase.value;
    local.hidden=value!=="file";
    $("error").hidden=true;
    selected.clear();
    rows=[];
    list.replaceChildren();
    preview.replaceChildren();
    update();
    try {
      if(value==="file"){
        const input=file.files[0];
        if(!input) return preview.append(note("Choose the version that matches the files in your checkout."));
        if(input.size>maxArchiveBytes) throw Error("Choose a version up to 10 MiB.");
        const text=await input.text();
        if(signal.aborted || token!==generation) return;
        base=readArchive(text);
      } else base=value==="new"?[]:versions[Number(value)].items;
      rows=groups(base,current);
      draw();
    }catch(error){if(!signal.aborted && token===generation) problem(error);}
  }
  function confirm(){
    const next=byId(base),now=byId(current),changes=[];
    for(const row of selected){
      const id=row.item.id;
      if(now.has(id)) next.set(id,now.get(id));
      else next.delete(id);
      changes.push(...row.changes);
    }
    const patch=gitPatch(changes);
    const text=archive([...next.values()]);
    readArchive(text);
    const paths=node("div",null,"gitPaths");
    for(const {item,changes} of selected){
      paths.append(node("strong",item.type+" · "+[item.folder,item.name].filter(Boolean).join(" / ")));
      for(const f of changes) paths.append(node("div",f.status+" · "+f.path));
    }
    const raw=node("details");
    raw.append(node("summary","View exact patch"),node("pre",patch,"readout"));
    modal("Review Git patch",node("h3",count(changes.length)+" in datavibes/"),paths,raw,
      note("Check both added and removed lines for private values. Download keeps document IDs for your next full project save. No files will be staged or committed."));
    action("Back",open);
    action("Download patch",()=>{
      keepIds();
      download(new Blob([patch],{type:"text/plain;charset=utf-8"}),"datavibes.patch");
      const details=node("details");
      details.append(node("summary","Review next base · "+next.size+" object"+(next.size===1?"":"s")),node("pre",text,"readout"));
      modal("Apply Git patch",note("Use a clean, trusted local repository with no linked folders or automatic conversions. Keep the patch outside it. With Node installed, from the Datavibes checkout, replace REPO and PATCH with absolute paths. Stop if either check fails."),
        node("pre","node cli/check-patch.cjs \"REPO\" \"PATCH\"\ngit -C \"REPO\" apply --check \"PATCH\"\ngit -C \"REPO\" apply \"PATCH\"\ngit -C \"REPO\" status --short","readout"),
        note("After applying, download the next base outside the repository. It includes unchanged base objects and the changes you selected. Save the entire project to keep document IDs."),details);
      action("Done",dismiss);
      action("Download base",()=>{
        download(new Blob([text],{type:"application/json"}),"git-base.version.json");
        dismiss();
      },"accent");
    },"accent");
  }
  selectBase.onchange=file.onchange=compare;
  open();
  compare();
}
