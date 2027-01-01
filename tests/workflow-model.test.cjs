const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {cloneName,cloneTask,disabledTasks,workflowOrder,readWorkflow,readWorkflows,workflowSources,workflowInputs,workflowRevision}=require("../src/workflow-model.js");
const {versionItems,readArchive,describeSource,dependencies}=require("../src/version-source.js");
const {widget}=require("../src/dashboard-presets.js");
const {gitFiles,gitChanges}=require("../src/git-files.js");
const {objectIdentity}=require("../src/identity.js");
const {readJobs,readHistory}=require("../src/job-model.js");
const {canceledDetail}=require("../src/workflow-outcome.js");
const {parseRecipe,projectDocument,recipe}=require("../src/project.js");

const task=(name,overrides={})=>({id:randomUUID(),name,kind:"sql",target:"bronze.rides",
  revision:"a".repeat(64),after:[],condition:"success",retries:0,delayMs:0,...overrides});
const job=(tasks,name="Daily rides")=>({id:randomUUID(),name,tasks});
const pinned=source=>task(source.name,{kind:source.kind,target:source.target,revision:source.revision});

function routing(){
  const query=task("Trip count",{kind:"query",target:randomUUID()});
  const gate={id:randomUUID(),name:"Has trips",kind:"condition",target:query.id,after:[query.id],
    condition:"success",retries:0,delayMs:0,operator:">",value:0};
  const route=task("Empty",{after:[query.id,gate.id],condition:"done",branch:{taskId:gate.id,outcome:false}});
  return {query,gate,route};
}

test("If/else accepts one query task and one typed comparison per gate",()=>{
  const {query,gate,route}=routing();
  const read=(g={},r={},q={})=>readWorkflow(job([{...route,...r},{...gate,...g},{...query,...q}]));
  for(const operator of ["==","!=",">",">=","<","<="]){
    assert.equal(read({operator,value:-15}).tasks[1].operator,operator);
    if(["==","!="].includes(operator)) assert.equal(read({operator,value:false}).tasks[1].value,false);
    else assert.throws(()=>read({operator,value:true}));
  }
  for(const invalid of [{value:"0"},{value:0.1},{value:2**53},{value:null},{value:undefined},{operator:"="},
    {operator:["=="]},{target:query.target},{after:[]},{after:[query.id,route.id]},{revision:query.revision},
    {retries:1},{delayMs:100},{condition:"done"},{branch:route.branch}]) assert.throws(()=>read(invalid));
  for(const branch of [undefined,null,{}, {...route.branch,outcome:"false"},{...route.branch,data:3},
    {...route.branch,taskId:query.id}]) assert.throws(()=>read({},{branch}));
  assert.throws(()=>read({},{after:[query.id]}));
  assert.throws(()=>read({},{},{kind:"notebook"}),/SQL query/);
  assert.throws(()=>read({},{},{after:[route.id]}),/cycle/);
  const copy=cloneTask(read(),gate,"Second decision");
  assert.deepEqual(readWorkflow(job([copy,query])).tasks[0],copy);
  assert.throws(()=>readWorkflow(job([query,gate,copy,{...route,after:[gate.id,copy.id]}])),/only one/);
  assert.throws(()=>read({},{after:[gate.id]}),/Run if/);
  assert.equal(read({},{after:[gate.id],condition:undefined}).tasks[0].condition,"success");
  const other=cloneTask(read(),route,"Another route");
  assert.notEqual(other.branch,route.branch);
  assert.deepEqual(other.branch,route.branch);
});

test("a disabled gate closes All done, while an enabled gate still evaluates missing input",()=>{
  const {query,gate,route}=routing();
  const graph=job([route,gate,query]);
  gate.disabled=true;
  const input={...query,parameters:[{name:"month",type:"date"}]};
  assert.deepEqual([...disabledTasks(graph)],[[gate.id,"direct"],[route.id,"upstream"]]);
  assert.deepEqual(workflowInputs(graph,[input]),input.parameters);
  delete gate.disabled;
  query.disabled=true;
  assert.deepEqual([...disabledTasks(graph)],[[query.id,"direct"]]);
  assert.deepEqual(workflowInputs(graph,[{...route,parameters:[]}]),[]);
  route.condition="anySuccess";
  assert.equal(disabledTasks(graph).get(route.id),"upstream");
});

test("version 39 preserves a False decision after job deletion and rejects raw or conflicting history",()=>{
  const {query,gate,route}=routing();
  const graph=job([route,gate,{...query,disabled:true}]);
  const catalog=[{layer:"bronze",name:"rides",columns:[["id","VARCHAR"]]}];
  const workspace={panel:"jobs",selected:"bronze.rides",active:0,chart:null,pipeline:null,others:[],
    drafts:[{title:"Query",sql:"",original:""}]};
  const jobs={checks:[],runs:[],workflows:[graph]};
  const project={sources:[{name:"rides",format:"csv"}],views:[],jobs};
  const save=()=>projectDocument(project,catalog,workspace);
  const {spec,json}=save();
  assert.equal(spec.version,39);
  assert.deepEqual(parseRecipe(json).jobs,jobs);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:38})),/version 39/);
  delete jobs.workflows;
  const record=({id,name,kind,target,after})=>({taskId:id,name,kind,target,after,status:"succeeded",attempts:1,durationMs:1});
  const source=record(query),decision={...record(gate),decision:false},child={...record(route),branch:route.branch};
  const run={id:randomUUID(),workflowId:graph.id,name:graph.name,kind:"sql",trigger:"Workspace",
    startedAt:1,durationMs:3,status:"succeeded",tasks:[source,decision,child]};
  jobs.runs.push(run);
  const archived=save();
  assert.equal(archived.spec.version,39);
  assert.deepEqual(parseRecipe(archived.json).jobs,jobs);
  assert.throws(()=>parseRecipe(JSON.stringify({...archived.spec,version:38})),/version 39/);
  const read=(g={},r={},row={})=>readHistory({version:1,runs:[{...run,tasks:[source,{...decision,...g},{...child,...r}],...row}]});
  for(const invalid of [{decision:undefined},{decision:0},{decision:"false"},{decision:true},{attempts:2},
    {status:"skipped",attempts:0},{value:10},{operator:">"},{revision:query.revision},{after:[]},{target:query.target}])
    assert.throws(()=>read(invalid),/Invalid local job history/);
  for(const invalid of [{branch:undefined},{branch:{...route.branch,outcome:0}},{branch:{...route.branch,value:1}},
    {decision:true},{kind:"python"}]) assert.throws(()=>read({},invalid),/Invalid local job history/);
  assert.throws(()=>read({},{},{workflowId:undefined}));
  const skipped={status:"skipped",attempts:0};
  assert.equal(read({startedAt:2})[0].tasks[1].startedAt,2);
  assert.throws(()=>read({...skipped,decision:undefined,startedAt:2},skipped),/Invalid local job history/);
  read({...skipped,decision:undefined},skipped);
  read({status:"failed",decision:undefined},skipped,{status:"failed"});
  assert.throws(()=>read({status:"failed"},skipped,{status:"failed"}));
  assert.throws(()=>read({},{},{tasks:[child]}));
  assert.equal(read({},{},{tasks:[child],omitted:2})[0].omitted,2);
});

test("saved jobs preserve display order and validate the entire dependency graph on load",()=>{
  const ingest=task("Scan"),quality=task("Quality",{kind:"quality",after:[ingest.id]});
  const report=task("Count",{after:[quality.id]}),checks=job([report,quality,ingest]);
  const daily=job([task("Scan")],"Monthly count");
  const value={checks:[],runs:[],workflows:[checks,daily]};
  assert.deepEqual(readJobs(JSON.parse(JSON.stringify(value))),value);
  assert.deepEqual(workflowOrder(checks.tasks),[ingest,quality,report]);
  assert.throws(()=>readWorkflows([checks,checks]),/distinct/);
  assert.throws(()=>readWorkflows([checks,job([ingest]," DAILY RIDES ")]),/distinct/);
  assert.throws(()=>readWorkflow(job([quality])),/missing/);
  assert.throws(()=>readWorkflow(job([report,quality,{...ingest,after:[report.id]}])),/cycle/);
  assert.throws(()=>readWorkflow(job([{...ingest,after:[ingest.id]}])),/cycle/);
  assert.throws(()=>readWorkflow(job([ingest,{...quality,after:[ingest.id,ingest.id]}])),/distinct/);
  assert.throws(()=>readWorkflow(job([ingest,{...quality,name:"scan"}])),/distinct/);
  assert.throws(()=>readWorkflow(job([ingest,{...quality,id:ingest.id}])),/distinct/);
});

test("a cloned task keeps only its configuration and its own upstream list",()=>{
  const left=task("Left"),right=task("Right");
  const source=task("Café",{kind:"query",target:randomUUID(),bindings:[{name:"month",input:"january"}],
    after:[left.id,right.id],condition:"anySuccess",retries:2,delayMs:250});
  const tail=task("Later",{after:[source.id]});
  const graph=job([left,right,source,tail,task("CAFE\u0301 COPY")]);
  assert.equal(cloneName(graph,source),"Café copy 2");
  assert.throws(()=>cloneTask(graph,source," cafe\u0301 "),/already exists/);
  assert.throws(()=>cloneTask(graph,source,"   "),/Enter a task name/);
  const copy=cloneTask(graph,source," Inspection ");
  assert.notEqual(copy.id,source.id);
  assert.deepEqual(copy,{...source,id:copy.id,name:"Inspection"});
  assert.notEqual(copy.after,source.after);
  assert.notEqual(copy.bindings[0],source.bindings[0]);
  const saved=readWorkflow({...graph,tasks:[...graph.tasks,copy]});
  assert.deepEqual(saved.tasks.slice(0,-1),graph.tasks);
  assert.deepEqual(saved.tasks.at(-1),copy);
  const long=task("a".repeat(74)+"🚲trip");
  assert.equal(cloneName(graph,long),"a".repeat(74)+" copy");
  const full=job(Array.from({length:32},(_,i)=>task("Step "+i)));
  assert.throws(()=>readWorkflow({...full,tasks:[...full.tasks,copy]}),/32 tasks/);
});

test("Run if preserves existing root tasks and only accepts supported condition names",()=>{
  const root=task("Source"),next=task("Report",{after:[root.id]});
  for(const condition of ["success","done"])
    assert.equal(readWorkflow(job([{...root,condition}])).tasks[0].condition,condition);
  for(const condition of ["failed","anySuccess","noneFailed","allFailed"])
    assert.throws(()=>readWorkflow(job([{...root,condition}])),/upstream/);
  for(const condition of ["manual","constructor","toString","__proto__",["success"],null,{}])
    assert.throws(()=>readWorkflow(job([root,{...next,condition}])),/condition/);
});

test("only explicit settings persist while disabled branches follow the graph across save and reopen",()=>{
  const source=task("Source"),middle=task("Check",{after:[source.id],disabled:true,retries:1,delayMs:250});
  const child=task("Child",{after:[middle.id]});
  const report=task("Report",{after:[source.id,child.id]});
  const graph=job([report,child,middle,source]);
  const jobs={checks:[],runs:[],workflows:[graph]};
  const project={sources:[{name:"rides",format:"csv"}],views:[],jobs};
  const catalog=[{layer:"bronze",name:"rides",columns:[["id","VARCHAR"]]}];
  const workspace={panel:"jobs",selected:"bronze.rides",active:0,chart:null,pipeline:null,others:[],
    drafts:[{title:"Query",sql:"",original:""}]};
  const {spec,json}=projectDocument(project,catalog,workspace);
  assert.equal(spec.version,38);
  const reopened=parseRecipe(json).jobs.workflows[0];
  assert.deepEqual(reopened,graph);
  assert.deepEqual([...disabledTasks(reopened)],[[middle.id,"direct"],[child.id,"upstream"],[report.id,"upstream"]]);
  assert.equal(recipe(project,catalog).version,1);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:37})),/version 38/);
  delete middle.disabled;
  assert.equal(disabledTasks(graph).size,0);
  assert.equal(recipe(project,catalog,workspace).version,17);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,jobs})),/version 38/);
});

test("only retained retry logs need version 37, including a repair after its original has aged out",()=>{
  const catalog=[{layer:"bronze",name:"rides",columns:[["id","VARCHAR"]]}];
  const workspace={panel:"jobs",selected:"bronze.rides",active:0,chart:null,pipeline:null,others:[],
    drafts:[{title:"Query",sql:"",original:""}]};
  const first={startedAt:1,durationMs:2,status:"failed",position:2};
  const retry={startedAt:8,durationMs:1,status:"succeeded"};
  const record={taskId:randomUUID(),name:"Read",kind:"query",status:"succeeded",durationMs:8,
    attempts:2,attemptLog:[first,retry]};
  const row={id:randomUUID(),workflowId:randomUUID(),repairOf:randomUUID(),name:"Daily",kind:"sql",
    trigger:"Workspace",startedAt:1,durationMs:8,status:"succeeded",tasks:[record]};
  const jobs={checks:[],runs:[row]};
  const project={sources:[{name:"rides",format:"csv"}],views:[],jobs};
  const save=()=>projectDocument(project,catalog,workspace);
  const {spec,json}=save();
  assert.equal(spec.version,37);
  assert.equal(spec.inputs[0].layer,"bronze");
  assert.deepEqual(parseRecipe(json).jobs,jobs);
  assert.notEqual(spec.jobs.runs[0].tasks[0].attemptLog[0],first);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:36})),/version 37/);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,jobs:{checks:[],runs:[]}})),/version 37/);
  assert.equal(recipe(project,catalog).version,1);
  project.annotations=[{table:"bronze.rides",expectations:[{type:"nonempty",blockRefresh:true}]}];
  assert.equal(parseRecipe(save().json).version,37);
  jobs.workflows=[job([task("Read",{disabled:true})])];
  assert.equal(parseRecipe(save().json).version,38);
  delete jobs.workflows;
  delete record.attemptLog;
  assert.equal(save().spec.version,36);
  delete project.annotations;
  const legacy=parseRecipe(save().json);
  assert.equal(legacy.version,17);
  assert.deepEqual(legacy.jobs,jobs);
});

test("imported retry history accepts only ordered, bounded outcomes and redacted positions",()=>{
  const first={startedAt:1,durationMs:1,status:"failed",position:3};
  const last={startedAt:3,durationMs:1,status:"canceled"};
  const record={taskId:randomUUID(),name:"Read",kind:"notebook",status:"failed",detail:canceledDetail,
    durationMs:3,attempts:2,attemptLog:[first,last]};
  const row={id:randomUUID(),workflowId:randomUUID(),name:"Check",kind:"sql",trigger:"Workspace",
    startedAt:1,durationMs:3,status:"failed",tasks:[record]};
  const read=(changes={},run={})=>readHistory({version:1,runs:[{...row,...run,tasks:[{...record,...changes}]}]});
  assert.deepEqual(read(),[row]);
  // A stop during backoff records no second execution.
  assert.deepEqual(read({attempts:1,attemptLog:[first]})[0].tasks[0].attemptLog,[first]);
  assert.throws(()=>read({attempts:1,attemptLog:[first],startedAt:first.startedAt}),/Invalid local job history/);
  assert.throws(()=>read({attempts:0,attemptLog:undefined,startedAt:1}),/Invalid local job history/);
  for(const changes of [{attempts:undefined},{attempts:0},{attempts:1},{attempts:4},{attemptLog:null},{durationMs:2},
    {attemptLog:[]},{attemptLog:[last,first]},{taskId:undefined},{kind:"sql"},{kind:"python"},{detail:"Failed"}])
    assert.throws(()=>read(changes),/Invalid local job history/);
  for(const changes of [{startedAt:0},{startedAt:8640000000000001},{durationMs:-1},{durationMs:0.5},{durationMs:3},
    {status:"succeeded"},{position:0},{position:"3"},{position:101},{detail:"private"},{sql:"SELECT secret"}])
    assert.throws(()=>read({attemptLog:[{...first,...changes},last]}),/Invalid local job history/);
  assert.throws(()=>read({kind:"query",attemptLog:[{...first,position:11},last]}));
  assert.throws(()=>read({attemptLog:[first,{...last,position:2}]}));
  assert.throws(()=>read({attemptLog:[first,{...last,status:"succeeded"}]}));
  assert.throws(()=>read({status:"skipped"},{status:"succeeded"}));
  assert.throws(()=>read({},{workflowId:undefined}));
  assert.throws(()=>read({},{trigger:"CLI"}));
});

test("only jobs using extended Run if conditions require version 22",()=>{
  const catalog=[{layer:"bronze",name:"rides",columns:[["id","VARCHAR"]]}];
  const workspace={panel:"jobs",selected:"bronze.rides",active:0,chart:null,pipeline:null,others:[],
    drafts:[{title:"Query",sql:"",original:""}]};
  const root=task("Source"),next=task("Report",{after:[root.id]});
  const jobs={checks:[],runs:[],workflows:[job([task("Read")]),job([root,next],"Report")]};
  const project={sources:[{name:"rides",format:"csv"}],views:[],jobs};
  for (const [condition,version] of [["anySuccess",22],["noneFailed",22],["allFailed",22],
    ["success",17],["done",17],["failed",17]]) {
    next.condition=condition;
    const {spec,json}=projectDocument(project,catalog,workspace);
    assert.equal(spec.version,version);
    assert.deepEqual(parseRecipe(json).jobs,jobs);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:version===22?17:22})),/version 22/);
  }
  next.condition="allFailed";
  assert.equal(recipe(project,catalog).version,1);
});

test("dashboard source versions and pins distinguish a catalog table from private SQL of the same name",async()=>{
  const identity=objectIdentity();
  const file={layer:"dataset",kind:"table",name:"sales",columns:[["id","INTEGER"]]};
  const other={...file,layer:"retail"};
  const catalog=[file,other];
  const dataset={name:"sales",sql:"SELECT id FROM retail.sales",columns:file.columns,depends:["retail.sales"]};
  const source="catalog:dataset.sales";
  const board={name:"Sales",source,datasets:[dataset],widgets:[widget({...file,layer:"catalog:dataset"},"counter")],
    filters:[],exportSettings:{title:"PRIVATE",widgets:[{index:0,title:"Total"}],driver:null,groups:[],filters:[]}};
  const items=()=>versionItems({drafts:[],boards:{items:[board]}},identity);
  const snapshots=JSON.stringify({format:"datavibes-source-v1",items:items()});
  assert.doesNotMatch(snapshots,/PRIVATE|exportSettings/);
  const saved=readArchive(snapshots);
  assert.deepEqual(dependencies(saved[0],catalog),["dataset.sales","retail.sales"]);
  assert.throws(()=>dependencies(saved[0],[other]),/dataset\.sales/);
  const sources=items=>workflowSources({project:{},catalog,items});
  const task=pinned((await sources(saved))[0]);
  const workflow=job([task]);
  assert.deepEqual(workflowInputs(workflow,await sources(items())),[]);
  board.widgets[0].source="dataset.sales";
  const switched=await sources(items());
  assert.throws(()=>workflowInputs(workflow,switched),/changed/);
  board.widgets[0].source=source;
  dataset.depends=["dataset.sales"];
  dataset.sql="SELECT id FROM dataset.sales";
  const changed=await sources(items());
  assert.throws(()=>workflowInputs(workflow,changed),/changed/);
});

test("dashboard versions, Git and job pins include the full calculation behind a measure",async()=>{
  const identity=objectIdentity();
  const table={layer:"gold",name:"sales",columns:[["amount","INTEGER"],["cost","INTEGER"]]};
  const catalog=[table],source="dataset.recent";
  const dataset={name:"recent",sql:"SELECT amount,cost FROM gold.sales",columns:table.columns,depends:["gold.sales"]};
  const profit={source,kind:"measure",name:"profit",op:"difference",left:{column:"amount"},right:{column:"cost"}};
  const margin={source,kind:"measure",name:"margin",op:"ratio",left:{measure:"profit"},right:{column:"amount"}};
  const counter={...widget({...dataset,layer:"dataset"},"counter"),op:"calculated",measure:"margin"};
  const board={name:"Margin",source:"gold.sales",datasets:[dataset],calculations:[profit,margin],
    widgets:[counter],filters:[],exportSettings:{title:"PRIVATE",widgets:[{index:0,title:"PRIVATE"}],
      driver:null,groups:[],filters:[]}};
  const items=()=>versionItems({drafts:[],boards:{items:[board]}},identity);
  const sources=items=>workflowSources({project:{},catalog,items});
  const archive=JSON.stringify({format:"datavibes-source-v1",items:items()});
  assert.doesNotMatch(archive,/PRIVATE|exportSettings/);
  const saved=readArchive(archive);
  assert.deepEqual(saved[0].source.calculations,board.calculations);
  assert.deepEqual(dependencies(saved[0],catalog),["gold.sales"]);
  const workflow=job([pinned((await sources(saved))[0])]);
  assert.deepEqual(workflowInputs(workflow,await sources(items())),[]);
  const path="datavibes/dashboards/"+saved[0].id+".json";
  const before=gitFiles(saved);
  assert.deepEqual(JSON.parse(before.get(path)).calculations,board.calculations);
  profit.right.column="amount";
  assert.equal(saved[0].source.calculations[0].right.column,"cost");
  assert.deepEqual(gitChanges(before,gitFiles(items())).map(c=>c.path),[path]);
  const changed=await sources(items());
  assert.throws(()=>workflowInputs(workflow,changed),/changed/);
});

test("only bounded immutable references can be stored in task definitions",()=>{
  const valid=task("Read",{retries:2,delayMs:5000});
  assert.deepEqual(readWorkflow(job([valid])).tasks,[valid]);
  for(const invalid of [{name:""},{name:"x".repeat(81)},{name:"Leak\nvalue"},{sql:"DELETE"},
    {kind:"python"},{kind:"dbt"},{kind:"quality"},{target:"session.result"},{target:"bronze.x/y"},
    {kind:"query",target:"wrong"},{revision:""},{revision:"a".repeat(65)},{after:"string"},
    {condition:"failed"},{condition:"manual"},{parameters:[{value:"secret"}]}, {retries:2.1},
    {delayMs:5001},{delayMs:-1},{retries:3},{retries:-1},{delayMs:"10"},
    {disabled:false},{disabled:null},{disabled:"true"},{disabled:1}])
    assert.throws(()=>readWorkflow(job([{...valid,...invalid}])));
  assert.throws(()=>readWorkflow({...job([valid]),command:"run"}));
  assert.throws(()=>readWorkflow(job([])));
  const tasks=Array.from({length:32},(_,i)=>task("Read "+i));
  assert.equal(readWorkflow(job(tasks)).tasks.length,32);
  assert.throws(()=>readWorkflow(job([...tasks,valid])));
  const jobs=Array.from({length:12},(_,i)=>job([task("Read")],"Daily "+i));
  assert.equal(readWorkflows(jobs).length,12);
  assert.throws(()=>readWorkflows([...jobs,job([valid])]));
});

test("pin only saved source with its typed inputs and stable object identity",async()=>{
  const identity=objectIdentity();
  identity.enable();
  const query={folder:0,title:"Query",sql:"SELECT :draft",original:"SELECT :month",
    parameters:[{name:"draft",type:"text"}],originalParameters:[{name:"month",type:"date"}]};
  const note={type:"text",source:"SELECT :note"};
  const notebook={name:"Rides",cells:[note,{type:"sql",source:"SELECT :month, :n"}],active:0,
    parameters:[{name:"month",type:"date"},{name:"n",type:"number"}]};
  const source=async()=>workflowSources({project:{},catalog:[],items:versionItems({drafts:[query,
    {title:"Unsaved",sql:"SELECT :draft2",original:"SELECT :draft2"}],notebook},identity)});
  const sources=await source();
  assert.equal(sources.length,2);
  const tasks=["query","notebook"].map(kind=>pinned(sources.find(s=>s.kind===kind)));
  const config=job(tasks);
  assert.deepEqual(workflowInputs(config,sources),notebook.parameters);
  assert.doesNotMatch(JSON.stringify(config),/SELECT|draft|:month/);
  query.sql="SELECT :new_draft";
  notebook.active=1;
  assert.deepEqual(workflowInputs(config,await source()),notebook.parameters);
  query.original="SELECT :new_draft";
  const changedQuery=await source();
  assert.throws(()=>workflowInputs(config,changedQuery),/changed/);
  query.original="SELECT :month";
  notebook.cells[1].source+=" + 1";
  const updated=await source();
  assert.throws(()=>workflowInputs(config,updated),/changed/);
  notebook.cells.push({type:"python",source:"print(1)"});
  const mixed=await source();
  assert.equal(mixed.length,1);
  assert.throws(()=>workflowInputs(config,mixed),/SQL-only/);
});

test("cell titles and charts appear in notebook history and Git without changing the SQL task pin",async()=>{
  const identity=objectIdentity();
  const cell={type:"sql",source:"SELECT 1 AS day, 5 AS miles",output:"PRIVATE"};
  const notebook={name:"Rides",active:0,cells:[cell]};
  const snapshot=()=>versionItems({drafts:[],notebook},identity);
  const revision=async items=>(await workflowSources({project:{},catalog:[],items}))[0].revision;
  const before=snapshot();
  cell.title="Miles by day";
  cell.viz={items:[{name:"Trend",kind:"Line",dimension:"day",field:"miles"}],active:0};
  const after=snapshot(),archive=JSON.stringify({format:"datavibes-source-v1",items:after});
  assert.doesNotMatch(archive,/PRIVATE/);
  assert.deepEqual(readArchive(archive),after);
  assert.match(describeSource(after[0]),/Cell 1 · SQL · Miles by day/);
  assert.match(describeSource(after[0]),/Trend · Line chart · miles by day · Selected/);
  assert.equal(await revision(before),await revision(after));
  const index="datavibes/notebooks/"+after[0].id+"/notebook.json";
  assert.deepEqual(gitChanges(gitFiles(before),gitFiles(after)).map(c=>c.path),[index]);
  assert.equal(JSON.parse(gitFiles(after).get(index)).cells[0].title,cell.title);
  assert.deepEqual(JSON.parse(gitFiles(after).get(index)).cells[0].viz,cell.viz);
  cell.viz.active=null;
  assert.match(describeSource(snapshot()[0]),/Table selected/);
  assert.equal(after[0].source.cells[0].viz.active,0);
  after[0].source.cells[0].viz.active=2;
  assert.throws(()=>readArchive(JSON.stringify({format:"datavibes-source-v1",items:after})),/workspace/);
});

test("only a saved change in schema updates a query pin, source version and Git metadata",async()=>{
  const identity=objectIdentity();
  const original="SELECT * FROM orders";
  const draft={title:"Orders",folder:0,sql:original,original};
  const items=()=>versionItems({drafts:[draft]},identity);
  const sources=()=>workflowSources({project:{},catalog:[],items:items()});
  const legacy=await sources(),before=gitFiles(items());
  assert.equal(legacy[0].revision,await workflowRevision({sql:original,parameters:[]}));
  const job1=job(legacy.map(pinned));
  draft.querySchema="sales";
  assert.deepEqual(workflowInputs(job1,await sources()),[]);
  assert.deepEqual(gitChanges(before,gitFiles(items())),[]);
  draft.originalQuerySchema="sales";
  draft.querySchema="returns";
  const revised=await sources();
  assert.throws(()=>workflowInputs(job1,revised),/changed/);
  const job2=job(revised.map(pinned));
  const saved=readArchive(JSON.stringify({format:"datavibes-source-v1",items:items()}));
  assert.deepEqual(saved[0].source,{title:"Orders",sql:original,original,querySchema:"sales",originalQuerySchema:"sales"});
  assert.match(describeSource(saved[0]),/Query schema · sales/);
  assert.deepEqual(workflowInputs(job2,await workflowSources({project:{},catalog:[],items:saved})),[]);
  const after=gitFiles(saved);
  const changes=gitChanges(before,after);
  assert.equal(changes.length,1);
  assert.match(changes[0].path,/\.json$/);
  assert.equal(JSON.parse(after.get(changes[0].path)).querySchema,"sales");
  draft.originalQuerySchema="returns";
  const replaced=await sources();
  assert.throws(()=>workflowInputs(job2,replaced),/changed/);
});

test("job inputs merge by name, reject inconsistent types, and enforce the shared limit",async()=>{
  const item=(n,type,sql="SELECT :n")=>({id:randomUUID(),type:"Query",name:"Q"+n,
    source:{original:sql,originalParameters:[{name:"n",type}]}});
  const sources=await workflowSources({project:{},catalog:[],items:[item(1,"date"),item(2,"number")]});
  assert.throws(()=>workflowInputs(job(sources.map(pinned)),sources),/same type/);
  const [first,second]=sources.map(pinned);
  first.disabled=true;
  assert.deepEqual(workflowInputs(job([first,second]),sources),sources[1].parameters);
  const child=task("Missing",{after:[first.id]});
  assert.deepEqual(workflowInputs(job([first,second,child]),[sources[1]]),sources[1].parameters);
  assert.throws(()=>workflowInputs(job([first,child]),sources),/Enable at least one/);
  delete first.disabled;
  assert.throws(()=>workflowInputs(job([first,child]),[{...sources[0],revision:"x"}]),/changed source/);
  const many=await workflowSources({project:{},catalog:[],items:[
    item(3,"text","SELECT "+Array.from({length:33},(_,i)=>":item_"+i).join(","))]});
  assert.throws(()=>workflowInputs(job(many.map(pinned)),many),/32/);

  const inferred={id:randomUUID(),type:"Notebook",name:"Imported",
    source:{cells:[{type:"sql",source:"SELECT :n.min"}]}};
  const [range,book,scalar,mixed]=await workflowSources({project:{},catalog:[],items:[
    item(1,"dateRange","SELECT :n.max"),inferred,item(2,"date"),item(3,"dateRange","SELECT :n, :n.min")
  ]});
  const inputs=(...list)=>workflowInputs(job(list.map(pinned)),list);
  assert.deepEqual(inputs(range,book),[{name:"n",type:"dateRange"}]);
  assert.throws(()=>inputs(range,scalar),/same type/);
  assert.throws(()=>inputs(mixed),/Date range/);

  const mapped={...pinned(range),bindings:[{name:"n",input:"window"}]};
  assert.deepEqual(workflowInputs(job([mapped,pinned(scalar)]),[range,scalar]),[
    {name:"window",type:"dateRange"},{name:"n",type:"date"}
  ]);
  const pair=mapped.bindings[0];
  for(const bindings of [[],null,[pair,pair],[{...pair,value:"private"}],[{...pair,name:"a.b"}],
    [{...pair,input:"n"}],[{...pair,input:"1"}],[{...pair,input:"a".repeat(64)}]])
    assert.throws(()=>readWorkflow(job([{...mapped,bindings}])));
  assert.throws(()=>readWorkflow(job([task("Scan",{bindings:[pair]})])));
  assert.throws(()=>workflowInputs(job([{...mapped,bindings:[{...pair,name:"gone"}]}]),[range]),/no :gone/);
});
