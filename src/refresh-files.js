import {combinedFiles, inputFormat, inputExtensions, formatLabel} from "./input-options.js";
import {$,action,dialogSignal,dismiss,field,modal,node,picker,select} from "./ui.js";
import {Session} from "./engine.js";
import {readWorkspace} from "./workspace.js";
import {readRenames} from "./field-map.js";
import {relation} from "./transforms.js";
import {sourceKey} from "./schemas.js";

const count=(n,label)=>n.toLocaleString()+" "+label+(n===1?"":"s");

// Never apply a positional match, even for a single missing field. Only an
// extra column of exactly the original type can supply a missing column.
function fieldMapping(section,source,columns) {
  // Verify and map the physical text fields first. The staged install
  // then checks the original conversions against every replacement row.
  if (source.csv?.types) {
    source={...source,columns:source.columns.map(([name])=>[name,"VARCHAR"])};
    section.append(node("p","Saved "+formatLabel(source.format)+" types will be checked before replacing this table."));
  }
  const expected=new Map(source.columns), found=new Map(columns);
  const extra=columns.filter(([k])=>!expected.has(k));
  const missing=source.columns.filter(([k])=>!found.has(k));
  const changed=source.columns.find(([k,type])=>found.has(k) && found.get(k)!==type);
  const previous=new Map(source.renames);
  if (changed || extra.length!==missing.length) {
    const detail=changed?changed[0]+" expects "+changed[1]+", found "+found.get(changed[0]):
      "Expected "+count(expected.size,"column")+", found "+found.size;
    section.append(node("p",detail+". Go back and choose a file with matching columns and types.","loss"));
    return;
  }
  if (!missing.length) {
    section.append(node("p",source.renames?"Original headers restored. Applying removes the previous mapping.":"All columns and types match."));
    return ()=>undefined;
  }
  // A wrong export may replace every header. Bound the field pickers
  // before allocating a quadratic number of options for a wide table.
  if (missing.length>64) {
    section.append(node("p","More than 64 headers changed. Restore the original headers or choose another file.","loss"));
    return;
  }
  const byType=new Map();
  for (const [key,type] of extra) {
    if (!byType.has(type)) byType.set(type,[]);
    byType.get(type).push([key,key]);
  }
  for (const [type,options] of byType) {
    if (options.length!==missing.filter(([,t])=>t===type).length) {
      section.append(node("p","The new fields do not match the saved types. Choose a file with the same number of "+type+" columns.","loss"));
      return;
    }
  }
  section.append(node("p","Choose a file field for each missing column. Saved SQL keeps its original names."));
  const fields=[];
  for (const [key,type] of missing) {
    const choices=byType.get(type);
    const prior=previous.get(key);
    const input=select([["","Choose a field"],...choices],choices.some(([k])=>k===prior)?prior:"");
    fields.push({key,input});
    section.append(field("File field for "+key+" · "+type,input));
  }
  return ()=>{
    const seen=new Set();
    return readRenames(fields.map(({key,input})=>{
      if (!input.value || seen.has(input.value)) {
        input.focus();
        throw Error("Choose a "+(input.value?"distinct ":"")+"field for "+key+".");
      }
      seen.add(input.value);
      return [key,input.value];
    }),source.columns);
  };
}

// Reuse replacement rules on open. Keep the reader attached to this
// selection only, even when another input needs a second round of review.
export function reviewHeaders(source,columns) {
  const fields=node("div",null,"reconnectFields");
  fields.setAttribute("role","group");
  fields.setAttribute("aria-label",sourceKey(source));
  const read=fieldMapping(fields,source,columns);
  if (read) fields.append(node("p","Open again to apply these changes and check the project."));
  return {fields,read,message:read?"Review the changed headers for "+sourceKey(source)+" and open again.":fields.textContent};
}

export function refreshFiles(project,install,snapshot) {
  const form=node("div",null,"replacement-list");
  const review=node("div",null,"replacement-list");
  review.hidden=true;
  const pickers=[];
  form.append(node("p","Choose replacements for one or more tables. Leave a file blank to keep its current rows."));
  if (project.sources.some(s=>s.fileCount))
    form.append(node("p","For a combined table, select the entire new set of 2–10 files together. Include any older files you still need."));
  for (const source of project.sources.filter(s=>!s.pattern)) {
    const input=picker(inputExtensions(source.format),!!source.fileCount);
    const row=field(sourceKey(source),input);
    row.prepend(node("small",source.fileCount?source.fileCount+" "+formatLabel(source.format)+" files":source.file.name));
    form.append(row);
    if (source.fileCount) {
      const details=node("details",null,"projectReview");
      details.append(node("summary","Current files"),node("pre",source.files.map(f=>f.name).join("\n"),"readout"));
      form.append(details);
    }
    pickers.push({source,input});
  }
  modal("Refresh files",form,review);
  form.onchange=review.onchange=()=>{$("error").hidden=true;};
  const signal=dialogSignal();
  const cancel=action("Cancel",dismiss);
  const back=action("Back",()=>display(false));
  let updates=[];
  const inspect=action("Review files",async()=>{
    const selected=pickers.filter(p=>p.input.files.length);
    if (!selected.length) throw Error("Choose at least one replacement file.");
    const files=selected.map(({source,input})=>{
      if (source.fileCount) {
        const files=combinedFiles(input.files,source.format);
        return {...source,files,fileCount:files.length};
      }
      const file=input.files[0];
      if (!file.size || inputFormat(file.name)!==source.format)
        throw Error("Choose a nonempty "+formatLabel(source.format)+" for "+sourceKey(source)+".");
      return {layer:source.layer,name:source.name,format:source.format,file,
        ...(source.csv?.delimiter?{csv:{delimiter:source.csv.delimiter}}:{})};
    });
    const session=new Session();
    const stop=()=>session.close();
    signal.addEventListener("abort",stop,{once:true});
    form.inert=inspect.disabled=true;
    inspect.textContent="Checking files…";
    try {
      const {catalog,folderStats}=await session.start({sources:files,schemas:project.schemas,views:[]});
      review.replaceChildren();
      updates=[];
      for (const [i,file] of files.entries()) {
        const {source}=selected[i];
        const table=catalog.find(t=>sourceKey(t)===sourceKey(file));
        const section=node("section");
        section.setAttribute("aria-label",sourceKey(source));
        section.append(node("h3",sourceKey(source)));
        if (file.fileCount) {
          // Combined tables were fully read against the saved schema. Reuse
          // those counts and never offer single-file header remapping here.
          const stats=folderStats.find(t=>sourceKey(t)===sourceKey(file));
          section.append(node("p",source.fileCount+" files → "+file.fileCount+" files · Includes repeated rows"),
            ...file.files.map((f,j)=>node("div",f.name+" · "+count(stats.contributions[j].kept,"row"))),
            node("strong",count(stats.kept,"row")+" · "+count(table.columns.length,"column")));
          updates.push({source,read:()=>file});
        } else {
          const result=await session.request({op:"run",sql:"SELECT count(*) FROM "+relation(table)});
          section.append(node("p",source.file.name+" → "+file.file.name),
            node("strong",count(result.rows[0][0],"row")+" · "+count(table.columns.length,"column")));
          const mapping=fieldMapping(section,source,table.columns);
          updates.push({source,read:mapping && (()=>({...source,file:file.file,renames:mapping()}))});
        }
        review.append(section);
      }
      review.append(node("p","Apply refresh replaces these tables after checking all saved views."+
        (files.some(file=>!file.fileCount)?" Replaced files need to be linked again if you remember connections.":"")));
      if(project.annotations.some(a=>a.expectations?.some(rule=>rule.blockRefresh)))
        review.append(node("p","Required quality checks run before these files replace current data."));
      display(true);
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      signal.removeEventListener("abort",stop);
      stop();
      form.inert=inspect.disabled=false;
      inspect.textContent="Review files";
    }
  },"accent");
  const apply=action("Apply refresh",async()=>{
    const sources=project.sources.map(source=>{
      const item=updates.find(u=>u.source===source);
      return item?item.read():source;
    });
    const fileRefresh={
      targets:updates.map(u=>sourceKey(u.source)),
      blocked(issue){
        review.replaceChildren(issue);
        $("title").textContent="Refresh blocked";
        apply.hidden=true;
        cancel.hidden=false;
        cancel.textContent="Close";
        back.textContent="Choose files";
        $("dialog").scrollTop=0;
      }
    };
    await install({...project,sources},{replace:true,fileRefresh,workspace:readWorkspace(snapshot())});
    if(apply.hidden) back.focus({preventScroll:true});
  },"accent");
  function display(check) {
    cancel.textContent="Cancel";
    back.textContent="Back";
    form.hidden=cancel.hidden=inspect.hidden=check;
    review.hidden=back.hidden=apply.hidden=!check;
    apply.disabled=updates.some(u=>!u.read);
    $("title").textContent=check?"Review file changes":"Refresh files";
    $("dialog").scrollTop=0;
    const focus=check?(review.querySelector("select") || back):pickers[0]?.input;
    focus?.focus({preventScroll:true});
  }
  display(false);
}
