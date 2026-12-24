import { $, action, button, dialogSignal, dismiss, download, field, modal, node, picker, problem, textbox } from "./ui.js";
import { createRequest, compileProposal, fieldType, maxProposalBytes } from "./agent-model.js";
import { previewGrid, previewResults } from "./agent-preview.js";
import { named } from "./dashboard-editor.js";

export const note=text=>node("p",text,"agentNote");
export function showStep(index,body,title="Design with agent") {
  const steps=node("ol",null,"agentSteps");
  for (const [i,label] of ["Describe","Ask your agent","Preview"].entries()) {
    const step=node("li");
    step.append(node("span",i+1),label);
    if (i===index) step.setAttribute("aria-current","step");
    steps.append(step);
  }
  body.className="agentForm dashForm"+(index===2?" agentPreview":"");
  body.querySelector(".agentSteps")?.remove();
  body.prepend(steps);
  modal(title,body);
}

export function report(error) {
  problem(error);
  $("error").scrollIntoView({block:"center"});
}

export function input(placeholder,limit) {
  const box=textbox("");
  box.placeholder=placeholder;
  box.maxLength=limit;
  return box;
}

export function fieldPicker(source) {
  const root=node("div",null,"agentFields");
  const header=node("div",null,"agentRow");
  header.append(node("strong","Local field"),node("strong","Description for your agent"),node("strong","Unit"));
  const rows=node("div",null,"agentRows");
  const count=node("span",null,"agentCount");
  count.setAttribute("role","status");
  const items=[];
  const selected=()=>items.filter(item=>item.check.checked);
  const update=()=>{
    const n=selected().length;
    count.textContent=n+" selected · max 32";
    for (const {check} of items) check.disabled=n>=32 && !check.checked;
  };
  for (const [name,type] of source.columns) {
    const kind=fieldType(type);
    if (!kind) continue;
    const row=node("div",null,"agentRow");
    const check=node("input");
    check.type="checkbox";
    check.setAttribute("aria-label","Include "+name);
    const local=node("label");
    const label=node("span");
    label.append(node("code",name),node("small",kind));
    local.append(check,label);
    const description=input("Describe this field",120);
    description.setAttribute("aria-label","Description for "+name);
    const unit=input("Optional",32);
    unit.setAttribute("aria-label","Unit for "+name);
    unit.disabled=description.disabled=true;
    check.onchange=()=>{
      unit.disabled=description.disabled=!check.checked;
      update();
    };
    row.append(local,description,unit);
    rows.append(row);
    items.push({name,check,description,unit,row});
  }
  update();
  const heading=node("div",null,"agentLine");
  heading.append(node("strong","Fields to describe"),count);
  root.append(heading,note("Only your descriptions, units, and broad types go into the request. Local names and records stay here."));
  if (items.length>10) {
    const search=input("Find a local field",120);
    search.setAttribute("aria-label","Find a local field");
    search.oninput=()=>{
      for (const {row,name,check} of items)
        row.hidden=!check.checked && !name.toLowerCase().includes(search.value.toLowerCase());
    };
    root.append(search);
  }
  if (items.length) root.append(header,rows);
  if (items.length<source.columns.length) root.append(note("Only number, text, boolean, date, and timestamp fields are available."));
  return {root,items,selected};
}

function panel(label) {
  const text=node("textarea");
  text.autocomplete="off";
  text.spellcheck=false;
  text.setAttribute("aria-label",label);
  return text;
}

export function fieldReview(packet,chosen) {
  const details=node("details",null,"agentSQL");
  details.append(node("summary","Check field mapping"));
  packet.fields.forEach(({id,description,unit},i)=>{
    const line=node("div",null,"agentLine");
    line.append(node("code",id+" → "+chosen[i].name),node("span",description+(unit?" ("+unit+")":"")));
    details.append(line);
  });
  return details;
}

// A single manual copy/file exchange serves both designers. Each caller
// validates the response against its own dialog-scoped field mapping.
export function handoff(packet,{title,filename,previewLabel,back,run,sample}) {
  const body=node("div");
  const request=panel("Request for your agent");
  request.id="agentRequest";
  request.readOnly=true;
  const json=JSON.stringify(packet,null,2);
  request.value=json;
  const status=node("span",null,"agentNote");
  status.setAttribute("role","status");
  const copy=button("Copy request",async()=>{
    try {
      await navigator.clipboard.writeText(json);
      status.textContent="Copied";
    } catch {
      request.focus();
      request.select();
      status.textContent="Text selected. Copy it with Ctrl+C or ⌘C.";
    }
  });
  const save=button("Download JSON",()=>download(json,filename));
  const tools=node("div",null,"agentLine");
  tools.append(copy,save,status);
  const answer=panel("Agent response");
  answer.id="agentResponse";
  answer.placeholder="Paste the JSON response here";
  const file=picker(".json,application/json");
  file.hidden=true;
  const pick=button("Choose JSON file",()=>file.click(),"linkAction");
  const reply=node("div",null,"agentLine");
  reply.append(node("strong","Agent response"),pick,file);
  body.append(node("strong","Review the entire request"),
    note("Remove private details. Send only this JSON to an agent without access to your files or browser. Never attach your project or data."),
    request,tools,reply,answer,note("Keep this dialog open. Only a reply to this request will work. Nothing runs until you preview."));
  let revision=0,use;
  answer.oninput=()=>{
    revision++;
    $("error").hidden=true;
    if (use) use.hidden=!!answer.value.trim();
  };
  function loadReply(text) {
    answer.value=text;
    answer.oninput();
    answer.focus();
    answer.setSelectionRange(0,0);
    answer.scrollTop=0;
  }
  if (sample) {
    use=button("Use sample reply",()=>{
      if (answer.value.trim()) return;
      loadReply(JSON.stringify(sample,null,2));
    },"linkAction");
    reply.append(use);
  }
  file.onchange=async()=>{
    const input=file.files[0];
    if (!input) return;
    file.value="";
    answer.value="";
    answer.oninput();
    const token=revision;
    const signal=dialogSignal();
    try {
      if (!input.size || input.size>maxProposalBytes) throw Error();
      const text=await input.text();
      if (signal.aborted || token!==revision) return;
      loadReply(text);
    } catch {
      if (!signal.aborted && token===revision) report(Error("Choose a readable JSON response up to 32 KiB."));
    }
  };

  function show() {
    showStep(1,body,title);
    action("Back",back);
    action(previewLabel,async()=>{
      revision++;
      const signal=dialogSignal();
      try {
        await run(answer.value,show,signal);
      } catch (error) {
        if (!signal.aborted) report(error);
      }
    },"accent");
  }
  show();
}

function dashboardRequest(context,packet,mapping,back) {
  handoff(packet,{filename:"dashboard-request.json",previewLabel:"Preview dashboard",back,
    async run(text,show,signal) {
      const source=context.table(context.key);
      const board=compileProposal(text,packet,source);
      const progress=node("div","Checking this design locally… ","shareProgress");
      progress.append(button("Stop",context.stop));
      $("actions").before(progress);
      progress.scrollIntoView({block:"nearest"});
      try {
        const results=await previewResults(board,source,context.queryBatch);
        if (!signal.aborted) preview(context,source,packet.oneRow,mapping,board,results,show);
      } finally {progress.remove();}
    }
  });
}

function preview(context,source,oneRow,mapping,board,results,back) {
  const body=node("div");
  const title=textbox(board.name);
  title.maxLength=80;
  const base=board.name;
  for (let n=2;context.names().includes(title.value);n++) title.value=base.slice(0,75)+" ("+n+")";
  const summary=node("div",null,"agentSummary");
  summary.append(field("Dashboard name",title),note("Check the calculations and units before adding this dashboard. Your row description is “"+oneRow+"”."));
  body.append(summary,mapping);
  if (board.filters.length) body.append(note("Filters available after adding · "+board.filters.map(f=>f.column).join(", ")));
  showStep(2,body);
  body.append(previewGrid(board,results,dialogSignal()));
  action("Back",back);
  action("Add dashboard",()=>{
    try {
      if (source!==context.table(context.key)) throw Error("The Gold view changed. Start a new request.");
      const name=named(title.value,context.names());
      dismiss();
      context.append({...board,name});
    } catch (error) {report(error);}
  },"accent");
}

export function designDashboard(context) {
  const {key,table,create,demo}=context;
  const source=table(key);
  const body=node("div");
  const goal=input("What patterns do you want to see?",500);
  const oneRow=input("For example, one completed ride",180);
  const fields=fieldPicker(source);
  const local=node("div",null,"agentLine");
  local.append(node("code",key),button("Change table",()=>create(key),"linkAction"));
  if (demo && key==="gold.ride_log" && ["ride_day","miles"].every(name=>fields.items.some(f=>f.name===name))) {
    local.append(button("Use cycling example",()=>{
      goal.value="How far did I ride each day, and how many rides and miles did I log in total?";
      oneRow.value="One accepted ride";
      for (const item of fields.items) {
        const day=item.name==="ride_day";
        item.check.checked=day || item.name==="miles";
        item.check.onchange();
        if (item.check.checked) {
          item.description.value=day?"Day of week in riding order":"Ride distance";
          item.unit.value=day?"":"mi";
        }
      }
      $("error").hidden=true;
    },"linkAction agentExample"));
  }
  body.append(local,field("What do you want to learn?",goal),field("One row represents",oneRow),fields.root);
  body.oninput=()=>{$("error").hidden=true;};
  function describe() {
    showStep(0,body);
    action("Cancel",dismiss);
    action("Review request",()=>{
      const chosen=fields.selected();
      const empty=[goal,oneRow,...chosen.map(f=>f.description)].find(box=>!box.value.trim());
      if (empty) {
        empty.focus();
        return report(Error("Describe your goal, one row, and each selected field."));
      }
      try {
        const packet=createRequest(source,{goal:goal.value,oneRow:oneRow.value,fields:chosen.map(
          ({name,description,unit})=>({name,description:description.value,unit:unit.value})
        )});
        dashboardRequest(context,packet,fieldReview(packet,chosen),describe);
      } catch (error) {report(error);}
    },"accent");
  }
  describe();
}
