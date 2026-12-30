import {$,node,action,button,select,field,textbox,modal,dismiss,dialogSignal,download,picker,problem} from "./ui.js";
import {listHistories,getHistory,saveVersion,deleteHistory,removeVersion} from "./version-store.js";
import {changedSpan,describeSource,dependencies,maxArchiveBytes,readArchive,sourceFor,versionItems} from "./version-source.js";
import {reviewGit} from "./git-review.js";
import {bindDatasets} from "./dashboard-data.js";

const note=text=>node("p",text,"versionNote");
const time=at=>new Date(at).toLocaleString();
const date=v=>(v.label?v.label+" · ":"")+time(v.at);
const size=n=>Math.ceil(n/1024).toLocaleString()+" KiB";
const count=n=>n===1?"1 version":n+" versions";
const byId=items=>new Map(items.map(x=>[x.id,x]));
const retention="Up to 25 versions or 10 MiB per history. Older unpinned versions, including deleted items, expire first.";
const privacy="Includes saved queries, notebooks and dashboard designs. SQL, names, notes and dashboard defaults may contain private values. No query drafts, results, source files or export settings.";

export function versionHistory({state,snapshot,identity,objects,changed,runBatch}){
  let connection;
  const current=()=>versionItems(snapshot(),identity);
  const label=()=>state.project.name || (state.project.demo?"Cycling":"Workspace");
  const title=()=>connection?.record.name || label();
  $("gitChanges").onclick=async()=>{
    try {
      const active=connection;
      if(active) await active.tail;
      if(active!==connection) return;
      reviewGit(current(),active?.record.versions || [],date,()=>{
        if(identity.key) return;
        identity.enable();
        try {objects.validateCurrent();}
        catch(error){identity.reset();throw error;}
        changed();
      });
    } catch(error){problem(error);}
  };
  function reset(){connection=undefined;}

  // Sequence document events in this tab. The store separately checks
  // the revision in its write transaction against every other writer.
  function queue(description,pinned=false){
    const session=connection;
    const items=current();
    const pending=session.tail.then(async()=>{
      if(session!==connection) throw Error("The workspace changed. Open version history again.");
      const {key,name,revision}=session.record;
      session.record=await saveVersion({key,name,revision},{label:description,pinned,items});
      session.issue=undefined;
    });
    session.tail=pending.catch(()=>{});
    return pending;
  }
  function checkpoint(description){
    if(!connection) return;
    const active=connection;
    function failed(error){
      if(connection!==active) return;
      active.issue=error.message;
      problem(Error("Version history paused. "+error.message));
    }
    if(!active.issue) {
      try {queue(description).catch(failed);} catch(e){failed(e);}
    }
  }
  async function beforeDelete(type,item){
    if(!connection || type==="Folder") return true;
    if(connection.issue) throw Error("History paused. Reconnect or turn it off before deleting.");
    const signal=dialogSignal();
    // Trash is derived from the retained definitions and the live workspace.
    // A second write after removal could immediately evict the only copy.
    await queue("Before deleting "+(item.title??item.name));
    return !signal.aborted;
  }
  function start(scope){
    const name=textbox(label());
    name.maxLength=80;
    modal("Turn on version history",field("History name",name),note(privacy),
      note("Keep versions in this browser on this device when you save a query, finish a dashboard edit, download the full project or delete a document. Use Save version for notebook edits."),
      note(retention),note("Save the full project to keep its identity. After reopening, choose Open history to reconnect. Clearing site data removes browser copies."));
    const signal=dialogSignal();
    action("Cancel",()=>show(scope));
    const confirm=action("Turn on",async()=>{
      if(!name.value.trim()) throw Error("Enter a history name.");
      confirm.disabled=true;
      const first=!identity.key;
      try{
        const workspaceId=identity.enable();
        objects.validateCurrent();
        const record=await saveVersion({key:null,name:name.value.trim(),workspaceId},{label:"First version",pinned:false,items:current()});
        if(signal.aborted) return;
        connection={record,tail:Promise.resolve()};
        changed();
        show(scope);
      } catch(error){
        if(first && !signal.aborted && !connection) identity.reset();
        throw error;
      } finally {confirm.disabled=false;}
    },"accent");
  }
  async function browse(){
    modal("Open history",note("Looking for versions on this device…"));
    const signal=dialogSignal();
    const rows=await listHistories();
    if(signal.aborted) return;
    const list=node("div",null,"versionList");
    modal("Open history",note("Choose a history to review. Only a matching workspace can reconnect for saving."),list);
    if(!rows.length) list.append(note("No versions saved in this browser."));
    for(const row of rows) {
      const entry=button("",async()=>{
        const currentDialog=dialogSignal();
        try{
          const record=await getHistory(row.key);
          if(currentDialog.aborted) return;
          if(!record) throw Error("This history was removed.");
          const items=new Set(record.versions.flatMap(v=>v.items));
          for(const item of items) item.source=sourceFor(item.type,item.source);
          show(null,record);
        } catch(e){
          if(currentDialog.aborted) return;
          modal("Cannot open history",node("h3",row.name),note("This copy could not be read. Try again or remove it from this browser."));
          action("Back",browse);
          removeHistory(row,browse);
        }
      });
      entry.append(node("strong",row.name),node("small",time(row.updated)+" · "+count(row.count)+" · "+size(row.bytes)));
      list.append(entry);
    }
    action("Back",()=>show());
  }
  function manage(record,attached){
    modal("Manage history",node("h3",record.name),note(count(record.versions.length)+" · "+size(record.bytes)+" · This browser"),
      note(retention),note("Disconnect stops new versions. Deleting history removes all its versions from this browser. Your project, recovery copies, downloads and synced files stay separate."));
    action("Back",()=>show(null,attached?null:record));
    if(attached) action("Disconnect",()=>{reset();show();});
    removeHistory(record,()=>manage(record,attached));
  }
  function removeHistory(record,back){
    action("Delete history",()=>{
      modal("Delete history?",note("Permanently remove all versions and Trash in “"+record.name+"” from this browser?"));
      action("Cancel",back);
      const confirm=action("Delete history",async()=>{
        const signal=dialogSignal();
        confirm.disabled=true;
        try {await deleteHistory(record.key,record.revision);}
        finally {confirm.disabled=false;}
        if(connection?.record.key===record.key) reset();
        if(!signal.aborted) show();
      },"remove");
    },"remove");
  }
  function saveNamed(scope){
    const name=textbox("");
    name.maxLength=100;
    modal("Save version",field("Version name",name),note("Pins a version of all saved objects in "+title()+". Pinned versions stay until removed. "+privacy));
    const signal=dialogSignal();
    action("Cancel",()=>show(scope));
    const confirm=action("Save version",async()=>{
      if(!name.value.trim()) throw Error("Name this version.");
      confirm.disabled=true;
      try{await queue(name.value.trim(),true);if(!signal.aborted) show(scope);}
      finally {confirm.disabled=false;}
    },"accent");
    name.focus();
  }
  function archive(items,back){
    modal("Download source version",note(privacy),note("Review the included definitions. This file can be opened in another workspace using Import version."),
      ...items.map(item=>{
        const block=node("details");
        block.append(node("summary",item.type+" · "+item.name),node("pre",describeSource(item),"readout"));
        return block;
      }));
    action("Back",back);
    action("Download version",()=>{
      const text=JSON.stringify({format:"datavibes-source-v1",items});
      readArchive(text);
      download(new Blob([text],{type:"application/json"}),"workspace.version.json");
      dismiss();
    },"accent");
  }
  function openArchive(){
    const file=picker(".json",true);
    modal("Import version",field("Source version",file),note("Choose one .version.json file to review or two to compare. Each can be up to 10 MiB. Nothing is saved until you choose a copy or download."));
    const signal=dialogSignal();
    action("Cancel",()=>show());
    action("Review version",async()=>{
      const files=[...file.files];
      if(!files.length || files.length>2 || files.some(f=>f.size>maxArchiveBytes))
        throw Error("Choose one or two source versions up to 10 MiB each.");
      const versions=[];
      for(const input of files){
        const items=readArchive(await input.text());
        if(signal.aborted) return;
        versions.push({label:input.name,items,at:input.lastModified});
      }
      show(null,{name:files.length===2?"Compare files":files[0].name,versions});
    },"accent");
  }

  function restore(item,back){
    const source=sourceFor(item.type,item.source);
    const name=textbox(objects.copyName(item.type,source));
    name.maxLength=80;
    const review=note("");
    modal("Restore as copy",field("New name",name),note("Destination · "+objects.folderPath()),review,
      note("Only the selected definition will be copied. Check it against current inputs. Earlier files, successful runs and permissions are not restored."),
      node("pre",describeSource(item),"readout"));
    action("Back",back);
    try{
      const tables=dependencies(item,state.catalog);
      review.textContent=tables.length?"Uses current tables · "+tables.join(", "):"SQL stays idle. Review table references before running.";
    } catch(e){problem(e);return;}
    const signal=dialogSignal();
    action("Restore as copy",async()=>{
      if(item.type==="Dashboard" && source.datasets?.length){
        await runBatch((_,closed,worker)=>bindDatasets({items:[source]},msg=>worker.request(msg)),"Checking dataset columns…");
        if(signal.aborted) return;
      }
      objects.importObject(item.type,source,name.value.trim());
    },"accent");
    name.select();
  }

  function show(scope,external,view){
    const record=external || connection?.record;
    const archiveOnly=external && !external.key;
    const attached=record && !external;
    const versions=record?.versions || [];
    const single=archiveOnly && versions.length===1;
    const now=current();
    if(!record) {
      modal("Version history",node("h3","Keep versions on this device"),
        note("History and Trash are off. Already saved versions on this device? Choose Open history to reconnect. Autosave and crash recovery are separate."),
        note(privacy),note("You can also move selected definitions between projects without enabling history."));
      action("Open history",browse);
      action("Import version",openArchive);
      if(now.length) action("Export source",()=>show(scope,{name:"Current workspace",versions:[{label:"Current",at:Date.now(),items:now}],local:true}));
      if(!(window.localJobs || window.localNotebook)) action("Turn on history",()=>start(scope),"accent");
      return;
    }
    const root=node("div",null,"versionPanel");
    const header=node("div",null,"versionHeader");
    const side=node("div",null,"versionList"),content=node("div",null,"versionCompare");
    const body=node("div",null,"versionBody");
    const controls=node("div",null,"versionControls");
    const tabs=node("div",null,"versionTabs");
    const ordered=versions.map((v,i)=>[String(i),(v.pinned?"★ ":"")+date(v)]);
    const left=select(ordered),right=select(archiveOnly?ordered:[["now","Current saved objects"],...ordered]);
    if(archiveOnly && !single) right.value="1";
    left.setAttribute("aria-label","Source version");
    right.setAttribute("aria-label","Compare with");
    const intro=node("div");
    intro.append(node("strong",record.name),node("small",archiveOnly?"Local file preview":(attached?"Saving in this browser":"Read only")+" · "+count(versions.length)+" · "+size(record.bytes)));
    header.append(intro);
    if(attached){
      header.append(button("Save version",()=>saveNamed(scope),"accent"));
      if(connection.issue) root.append(node("p","Saving paused · "+connection.issue,"warning"));
      else if(versions.length>=24 || record.bytes>9*1024*1024) root.append(note(retention));
    }else if(!archiveOnly && record.workspaceId && record.workspaceId===identity.key && !(window.localJobs || window.localNotebook)){
      header.append(button("Reconnect",()=>{
        modal("Reconnect history?",note("New saves in this workspace will add versions to “"+record.name+"” in this browser. "+retention));
        action("Cancel",()=>show(null,external));
        action("Reconnect",()=>{connection={record,tail:Promise.resolve()};show();},"accent");
      }));
    }
    if(!archiveOnly) header.append(button("Manage",()=>manage(record,attached)));
    controls.append(field("Source version",left),field("Compare with",right));
    root.append(header,controls,tabs,body);
    if(archiveOnly && !single) header.append(note("Files match objects by ID. Unrelated copies appear separately."));
    body.append(side,content);
    modal("Version history",root);
    if(!attached) action("Back",()=>show());
    if(!archiveOnly) action("Import version",openArchive);
    if(!versions.length) {
      controls.hidden=true;
      body.replaceChildren(note("No saved versions yet."));
      return;
    }
    let selected=view?.selected ?? scope, mode=view?.mode ?? "All objects";
    if(view){
      left.value=view.left;
      right.value=view.right;
    }else if(!archiveOnly && scope){
      const index=versions.findIndex(v=>v.items.some(x=>x.id===scope));
      if(index>=0) left.value=String(index);
    }
    const again=()=>show(scope,external,{selected,mode,left:left.value,right:right.value});
    const exportOne=button("Download object",()=>archive([selectedItem],again));
    const copy=button("Restore as copy",()=>restore(selectedItem,again),"accent");
    let selectedItem;
    const actions=$("actions");
    const downloadVersion=button("Download version",()=>archive(versions[Number(left.value)].items,again));
    let remove;
    if(attached){
      remove=button("Remove version",()=>{
        const i=Number(left.value);
        modal("Remove version?",note(date(versions[i])+" will be removed from this device, including objects only available in that version."));
        const signal=dialogSignal();
        action("Cancel",again);
        const confirm=action("Remove version",async()=>{
          confirm.disabled=true;
          try {
            const updated=await removeVersion(record.key,record.revision,i);
            if(connection?.record===record) {connection.record=updated;connection.issue=undefined;}
            if(!signal.aborted) show(scope,attached?null:updated);
          } finally {confirm.disabled=false;}
        },"remove");
      },"remove");
      actions.append(remove);
    }
    if(!archiveOnly || external.local) actions.append(downloadVersion);
    actions.append(exportOne,copy);
    if(external?.local) copy.hidden=true;
    function compare(){
      const index=Number(left.value),a=versions[index];
      const b=mode==="Trash" || right.value==="now"?now:versions[Number(right.value)].items;
      const before=byId(a.items),after=byId(b);
      const trash=mode==="Trash";
      if(trash){
        before.clear();
        for(const v of versions) for(const item of v.items) if(!before.has(item.id)) before.set(item.id,item);
      }
      const keys=single?[...before.keys()]:[...new Set([...before.keys(),...after.keys()])];
      const choices=keys.map(key=>({key,item:before.get(key) || after.get(key),
        status:!before.has(key)?"Added":!after.has(key)?"Removed":JSON.stringify(before.get(key))!==JSON.stringify(after.get(key))?"Changed":"Unchanged"}))
        .filter(({status})=>trash?status==="Removed":mode==="Changes"?status!=="Unchanged":true)
        .sort((x,y)=>x.item.name.localeCompare(y.item.name));
      if(!choices.some(c=>c.key===selected)) selected=choices[0]?.key;
      const prior=before.get(selected),later=after.get(selected);
      selectedItem=prior;
      copy.disabled=exportOne.disabled=!prior;
      controls.hidden=trash || !!single;
      downloadVersion.hidden=trash;
      if(remove) remove.hidden=trash;
      side.replaceChildren();
      for(const {key,item,status} of choices){
        const b=button("",()=>{selected=key;compare();side.querySelector('[aria-pressed="true"]').focus();});
        b.setAttribute("aria-pressed",String(key===selected));
        b.append(node("span",item.name),node("small",item.type+(single?"":" · "+status)));
        side.append(b);
      }
      content.replaceChildren();
      if(!selected){
        content.append(note(trash?"Deleted objects appear here while a version still contains them.":"No matching objects."));
        return;
      }
      const pair=node("div",null,"versionPair");
      const spans=changedSpan(describeSource(prior),describeSource(single?prior:later));
      if(single) {pair.classList.add("single");spans.pop();}
      const names=[trash?date(versions.find(v=>v.items.includes(prior))):date(a),right.selectedOptions[0].textContent];
      for(const [i,span] of spans.entries()){
        const part=node("section"),pre=node("pre");
        part.append(node("strong",names[i]));
        if(i?later:prior){
          for(const [j,lines] of span.entries()) if(lines.length){
            pre.append(node(j===1?"mark":"span",(j===1?(i?"+ ":"− "):"")+lines.join("\n")+"\n"));
          }
          part.append(pre);
        } else part.append(note("Absent from this version."));
        pair.append(part);
      }
      const hint=external?.local?"Choose Download object to save just this definition.":
        !prior?"To restore this object, choose a Source version that contains it.":
        "Restore copies the source version. Working SQL stays in the editor.";
      content.append(pair,note(hint));
    }
    const modes=single?["All objects"]:["All objects","Changes"];
    if(attached || (record.workspaceId && record.workspaceId===identity.key)) modes.push("Trash");
    for(const value of modes){
      const b=button(value,()=>{
        mode=value;
        if(value==="Trash") right.value="now";
        for(const tab of tabs.children) tab.setAttribute("aria-pressed",String(tab===b));
        compare();
      });
      b.setAttribute("aria-pressed",String(value===mode));
      tabs.append(b);
    }
    left.onchange=right.onchange=compare;
    compare();
  }
  async function open(type,item){
    const active=connection;
    if(active) await active.tail;
    if(active===connection) show(item?identity.id(item):null);
  }
  return {open,reset,checkpoint,beforeDelete,get enabled(){return !!connection;}};
}
