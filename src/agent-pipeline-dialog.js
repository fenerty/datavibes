import {$, action, button, dialogSignal, dismiss, field, grid, modal, node, textbox} from "./ui.js";
import {fieldPicker, fieldReview, handoff, input, note, report, showStep} from "./agent-dialog.js";
import {createPipelineRequest, compilePipelineProposal} from "./agent-pipeline-model.js";
import {checkNames, stagePipeline} from "./agent-pipeline.js";
import {previewGrid} from "./agent-preview.js";
import {keyOf, suggest} from "./project.js";
import {describeStep} from "./pipeline-controls.js";

const title="Design pipeline with agent";
const rows=n=>n.toLocaleString()+(n===1?" row":" rows");

function sourceLabel(s) {
  if (s.mode==="single") return keyOf(s.first);
  const tables=s.mode==="append"?[s.first,...s.others]:[s.first,s.right];
  return describeStep(0,s)+" · "+tables.map(keyOf).join(", ");
}

function example(fields,goal,oneRow) {
  goal.value="Count overlapping rides once by their unique ID. Show total miles, number of accepted rides, and miles by weekday with a weekday filter.";
  oneRow.value="One ride from two overlapping cycling exports";
  const descriptions={ride_id:"Unique ride identifier, stored as text",weekday:"Day of the week",miles:"Distance as decimal text"};
  for (const item of fields.items) {
    item.check.checked=Object.hasOwn(descriptions,item.name);
    item.check.onchange();
    if (item.check.checked) {
      item.description.value=descriptions[item.name];
      item.unit.value=item.name==="miles"?"mi":"";
    }
  }
  $("error").hidden=true;
}

// A separate agent saw just the cycling descriptions. Replay its layout
// locally for a first run. The generic request never contains this reply.
function cyclingReply(request) {
  return {version:1,request,createPipeline:{
    source:"B1",
    silver:{conversions:[{field:"F1",type:"text"},{field:"F3",type:"number"}],dedup:{key:"F1",measure:"F3"}},
    gold:{operation:"sum",measure:"F3",group:"F2"},
    dashboard:{title:"Cycling mileage",filters:["group"],widgets:[
      {title:"Total miles",kind:"counter",op:"sum",measure:"metric",width:"half",color:"blue"},
      {title:"Accepted rides",kind:"counter",op:"sum",measure:"valid",width:"half",color:"teal"},
      {title:"Miles by weekday",kind:"bar",op:"sum",measure:"metric",group:"group",width:"full",color:"blue"}
    ]}
  }};
}

function localNames(project,first) {
  const root=node("details",null,"agentSQL pipelineNames");
  const boxes=node("div",null,"pipelineNameFields");
  const controls={};
  for (const layer of ["silver","gold"]) {
    const taken=new Set(project.views.filter(v=>v.layer===layer).map(v=>v.name));
    const name=suggest(first.slice(0,45)+(layer==="silver"?"_clean":"_summary"),taken);
    controls[layer]=textbox(name);
    boxes.append(field(layer==="silver"?"Silver view name":"Gold view name",controls[layer]));
  }
  root.append(node("summary","Local view names"),boxes);
  return {root,read(){
    const names={silver:controls.silver.value.trim(),gold:controls.gold.value.trim()};
    try {checkNames(project,names);}
    catch (error) {root.open=true;throw error;}
    return names;
  }};
}

export function designPipeline(context) {
  const {source,meta,state}=context;
  if (state.boards?.items.length>=12) {
    modal("Dashboard limit",node("p","Remove a dashboard before adding a new pipeline with a dashboard."));
    return;
  }
  const {mode}=source;
  const columns=meta.allColumns.filter(([name])=>mode!=="append" || name!=="dv_input");
  const local={columns,mode,count:mode==="append"?source.others.size+1:mode==="single"?1:2};
  const fields=fieldPicker(local);
  const body=node("div");
  const goal=node("textarea",null,"pipelineGoal");
  goal.placeholder="For example, compare grocery spending by month";
  goal.maxLength=500;
  goal.autocomplete="off";
  goal.spellcheck=false;
  const oneRow=input("For example, one purchase from monthly exports",180);
  const header=node("div",null,"agentLine");
  header.append(node("code",sourceLabel(source)),button("Change inputs",dismiss,"linkAction"));
  let sample=false;
  const cycling=state.project.demo && mode==="append" && fields.items.map(f=>f.name).join(",")==="ride_id,weekday,miles";
  if (cycling) header.append(button("Use cycling example",()=>{
    example(fields,goal,oneRow);
    sample=true;
  },"linkAction agentExample"));
  const names=localNames(state.project,cycling?"rides":source.first.name);
  body.append(header,field("What do you want to learn?",goal),field("One row represents",oneRow),
    note("Describe the files and any overlap. Select fields to keep in Silver. Include a unique record ID if you want repeats checked."),
    fields.root,names.root);
  body.oninput=e=>{
    if (!names.root.contains(e.target)) sample=false;
    $("error").hidden=true;
  };

  function describe() {
    showStep(0,body,title);
    action("Cancel",dismiss);
    action("Review request",()=>{
      try {
        const chosen=fields.selected();
        const empty=[goal,oneRow,...chosen.map(f=>f.description)].find(box=>!box.value.trim());
        if (empty) {
          empty.focus();
          throw Error("Describe your goal, one row, and each selected field.");
        }
        const outputs=names.read();
        const packet=createPipelineRequest(local,{goal:goal.value.replace(/[\r\n]+/g," "),oneRow:oneRow.value,
          fields:chosen.map(({name,description,unit})=>({name,description:description.value,unit:unit.value}))});
        const mapping=fieldReview(packet,chosen);
        handoff(packet,{title,filename:"pipeline-request.json",previewLabel:"Preview pipeline",back:describe,
          sample:sample?cyclingReply(packet.request):null,
          async run(text,back) {
            const plan=compilePipelineProposal(text,packet,local);
            const design=stagePipeline(context,plan,outputs);
            design.review=result=>review(result,mapping,back);
            await context.install(design.project,{replace:true,design});
          }
        });
      } catch (error) {report(error);}
    },"accent");
  }
  describe();
}

function stage(label,layer,description,sql,data) {
  const details=node("details",null,"pipelineStage "+layer);
  const summary=node("summary");
  summary.append(node("strong",label),node("span",description),node("small","SQL"));
  details.append(summary,node("pre",sql,"readout"));
  if (data) {
    const sample=data.rows.slice(0,10);
    details.append(note("Local preview · "+sample.length+" of "+rows(data.stats.total)),grid(data.fields,sample,data.types));
  }
  return details;
}

function reviewBody({source,prepare,summary,board,inputRows,silver,gold,invalid,missingGroup},mapping) {
  const box=node("div",null,"pipelineReview");
  const {total,statuses}=silver.stats;
  const silverRules=[rows(total)];
  if (prepare.filtering) silverRules.push(prepare.filter.name+(prepare.filter.op==="present"?" present":" blank"));
  if (statuses) silverRules.push("Check "+prepare.dedup.key+" and "+prepare.dedup.measure, statuses.accepted+" accepted",
    statuses.repeat+" repeat"+(statuses.repeat===1?"":"s"));
  else silverRules.push("No repeat check");
  const changes=prepare.columns.filter(c=>c.keep && c.type!=="keep").map(c=>c.name+" → "+c.type);
  const goldInfo=describeStep(2,summary);
  box.append(stage("Bronze","bronze",sourceLabel(source)+" · "+rows(inputRows),source.sql),
    stage(keyOf(prepare.saved),"silver",silverRules.join(" · "),prepare.sql,silver),
    stage(keyOf(summary.saved),"gold",goldInfo+" · "+rows(gold.stats.total),summary.sql,gold));
  if (changes.length) box.append(note("Conversions · "+changes.join(", ")));
  if (statuses) box.append(note("Repeats must match across all original fields, including unselected ones. Gold uses only accepted rows with a number in "+prepare.dedup.measure+"."));
  const warnings=[];
  if (inputRows!==total) warnings.push(rows(inputRows-total)+" filtered out");
  if (statuses?.conflict) warnings.push(rows(statuses.conflict)+" with conflicting IDs");
  if (statuses?.missing_key) warnings.push(rows(statuses.missing_key)+" with missing IDs");
  const bad=invalid+(statuses?.invalid_measure || 0);
  if (bad) warnings.push(rows(bad)+" with invalid numbers");
  if (missingGroup) warnings.push("Missing group values appear under NULL");
  if (["left","inner"].includes(source.mode)) warnings.push("Multiple join matches can multiply rows");
  if (!total || statuses?.accepted===0) warnings.push("No records contribute to Gold");
  if (warnings.length) box.append(node("p",warnings.join(" · "),"pipelineWarnings"));
  box.append(mapping,node("h3",board.name));
  if (board.filters.length) box.append(note("Filters available after adding · "+board.filters.map(f=>f.column).join(", ")));
  return box;
}

// install() keeps the candidate and the workspace lock until this decision.
// Closing or going back resolves false and retires only the candidate.
function review(result,mapping,back) {
  const body=node("div");
  body.append(reviewBody(result,mapping));
  showStep(2,body,title);
  $("content").inert=false;
  const signal=dialogSignal();
  body.append(previewGrid(result.board,result.results,signal));
  return new Promise(resolve=>{
    signal.addEventListener("abort",()=>resolve(false),{once:true});
    action("Back",back);
    action("Add pipeline and dashboard",()=>resolve(true),"accent");
  });
}
