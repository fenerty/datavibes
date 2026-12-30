const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {withSession}=require("../cli/runner.cjs");
const {impactSources,workspaceUses,runUses}=require("../src/impact-sources.js");
const {catalogImpact}=require("../src/catalog-impact.js");
const {objectIdentity}=require("../src/identity.js");
const {createColumnTracer}=require("../src/column-lineage.js");
const {workflowSources}=require("../src/workflow-model.js");
const {widget}=require("../src/dashboard-presets.js");

test("an opaque SEMI JOIN predicate preserves known projected values",()=>{
  const columns=[["id","INT"]];
  const trace=createColumnTracer(new Map([["bronze.trips",{columns}]]));
  const left={type:"BASE_TABLE",schema_name:"bronze",table_name:"trips"};
  const root={type:"SELECT_NODE",select_list:[{class:"STAR"}],
    from_table:{type:"JOIN",join_type:"SEMI",left,right:{type:"TABLE_FUNCTION"}}};
  const view={};
  assert.deepEqual(trace(root,columns,view),[{inputs:[{table:"bronze.trips",column:"id"}],complete:true}]);
  assert.ok(view.partialRows);
});

test("workspace impact parses saved SQL without executing cells or using drafts, inputs and history", {timeout:90000},async t=>{
  const temp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),"dv-impact-"));
  t.after(()=>temp.remove());
  const sources=["trips","zones","weather"].map(name=>{
    const file=path.join(temp.path,name+".csv");
    fs.writeFileSync(file,"id,fee,code\n001,bad,abc\n");
    return {name,format:"csv",path:file};
  });
  const views=[{layer:"silver",name:"cost",sql:"SELECT t.fee AS fare FROM bronze.trips t JOIN bronze.zones z ON t.id=z.id LEFT JOIN bronze.weather w ON w.code=z.code WHERE w.fee IS NOT NULL"}];
  await withSession({sources,views},async({catalog,request})=>{
    const usage=catalog.at(-1).rowInputs;
    for(const [table,column,role] of [["trips","id","Join"],["zones","id","Join"],["zones","code","Join"],["weather","code","Join"],["weather","fee","Filter"]]){
      assert.ok(usage.some(ref=>ref.table==="bronze."+table && ref.column===column && ref.role===role),JSON.stringify(usage));
    }
    const table="bronze.trips";
    const original="SELECT :sample, 'draft;'; SELECT fee FROM bronze.trips";
    const workspace={
      drafts:[{folder:0,title:"Saved only",original,sql:"SELECT 'UNSAVED_TEXT'"},
        {title:"Not saved",original:"SELECT fee FROM bronze.trips",sql:"SELECT 'DRAFT_TEXT'"}],
      notebook:{name:"Current",active:0,cells:[
        {type:"python",source:"print('PYTHON_TEXT')"},
        {type:"sql",source:"SELECT fee::INT FROM bronze.trips"},
        {type:"sql",source:"SELECT id FROM bronze.trips WHERE fee = :limit"},
        {type:"sql",source:"SELECT id FROM bronze.trips WHERE code = :other"},
        {type:"sql",source:"SELECT id FROM bronze.trips JOIN bronze.zones USING(id)"},
        {type:"sql",source:"SELECT * FROM python.result"}]},
      organizer:{folders:[],notebooks:[{name:"Other",active:0,cells:[{type:"sql",source:"SELECT fare FROM silver.cost"}]}]}
    };
    const identity=objectIdentity();
    const project={views,jobs:{checks:[{name:"Known fees",sql:"SELECT count(*) = 0 FROM bronze.trips WHERE fee IS NULL"}]}};
    const {items}=impactSources(workspace,identity,project.jobs);
    const available=await workflowSources({project,catalog,items});
    const tasks=available.map(({kind,target,name,revision})=>({kind,target,name,revision}));
    tasks.push({...tasks[0],revision:"0".repeat(64)});
    project.jobs.workflows=[{name:"Morning",tasks}];
    const impact=column=>workspaceUses({workspace,identity,project,catalog,table,column,trace:catalogImpact({catalog},table,column)},message=>{
      assert.equal(message.op,"impact");
      assert.doesNotMatch(JSON.stringify(message),/UNSAVED_TEXT|DRAFT_TEXT|PYTHON_TEXT/);
      return request(message);
    });
    const result=await impact("fee");
    const roles=Object.fromEntries(result.found.map(d=>[d.title,d.role]));
    assert.deepEqual(roles,{"Saved only":"Value","Current · Cell 2":"Value","Current · Cell 3":"Filter","Other · Cell 1":"Value","Known fees":"Filter"});
    assert.equal(result.native,1);
    assert.equal(result.unresolved.filter(d=>d.kind==="task").length,1);
    assert.equal(result.unresolved.filter(d=>d.kind==="notebook").length,1);
    assert.deepEqual(result.tasks.map(x=>x.task.kind).sort(),["check","notebook","query","sql","sql"]);
    assert.equal((await impact("id")).found.find(d=>d.title==="Other · Cell 1").role,"Join");
    const all=await impact();
    assert.equal(all.found.length,7);
    // Mixed batches must parse the saved scope for each source, never a working scope.
    Object.assign(workspace.drafts[0],{original:"SELECT fee FROM trips",originalQuerySchema:"bronze",querySchema:"silver"});
    const scoped=await impact("fee");
    const match=scoped.found.find(d=>d.title==="Saved only");
    assert.equal(match.querySchema,"bronze");
    assert.equal(match.role,"Value");
    assert.equal(scoped.tasks.some(d=>d.task.kind==="query"),false);
    workspace.drafts[0].originalQuerySchema="silver";
    const stale=await impact("fee");
    assert.equal(stale.found.some(d=>d.title==="Saved only"),false);
    assert.ok(stale.unresolved.some(d=>d.title==="Saved only"));
    const {sources:bad}=await request({op:"impact",items:["DELETE FROM bronze.trips","SELECT * FROM no.such_table"]});
    assert.ok(bad.every(r=>r.incomplete && !r.matches.length));
    assert.doesNotMatch(JSON.stringify(bad),/DELETE|no\.such_table/);
    assert.deepEqual((await request({op:"run",sql:"SELECT id FROM bronze.trips"})).rows,[["001"]]);
  });
});

test("dashboard dataset uses include uncharted sources and match pinned jobs by board identity", {timeout:90000},async()=>{
  const views=[
    {layer:"gold",name:"sales",sql:"SELECT 10 AS net, 'West' AS region, 'A' AS code, 1 AS unrelated"},
    {layer:"gold",name:"costs",sql:"SELECT 5 AS fee"},
    {layer:"gold",name:"zones",sql:"SELECT 'West' AS region"}
  ];
  await withSession({sources:[],views},async({catalog,request})=>{
    const dataset=async sql=>({name:"daily",...await request({op:"dashboardDataset",sql})});
    const sales=await dataset("SELECT net AS amount, region AS district FROM gold.sales WHERE code='PRIVATE_LITERAL'");
    const costs={name:"daily",parameters:[{name:"min_fee",type:"number",initial:"4.8913"}],
      ...await request({op:"dashboardDataset",sql:"SELECT fee AS charge FROM gold.costs WHERE fee >= :min_fee",
        parameters:[{name:"min_fee",type:"number",value:"4.8913"}]})};
    const source="gold.zones";
    const active={name:"Summary",source,datasets:[sales],
      widgets:[widget(catalog.find(t=>t.name==="zones"),"counter"),
        widget({...sales,layer:"dataset"},"counter",{op:"sum",measure:"amount"})],
      filters:[{source,column:"region",mappings:[{source:"dataset.daily",column:"district"}],targets:[0,1]}]};
    const inactive={name:"Summary",folder:1,source,datasets:[costs],widgets:[],filters:[]};
    const boards={active:0,items:[active,inactive]};
    const workspace={drafts:[],organizer:{folders:[{id:1,name:"Archive"}]},boards};
    const identity=objectIdentity(),project={views,jobs:{checks:[]}};
    const {items}=impactSources(workspace,identity,project.jobs);
    const links=await workflowSources({project,catalog,items});
    const tasks=links.filter(s=>s.kind==="dashboard").map(({kind,target,revision,folder})=>
      ({kind,target,revision,name:folder || "Current"}));
    tasks.push({...tasks[0],name:"Stale",revision:"0".repeat(64)});
    project.jobs.workflows=[{name:"Check reports",tasks}];
    const impact=(table,column)=>workspaceUses({workspace,identity,project,catalog,table,column,
      trace:catalogImpact({catalog,boards},table,column)},msg=>{
      assert.equal(msg.op,"impact");
      return request(msg);
    });
    for(const [table,column,board,role] of [
      ["gold.sales","net",active,"Value"],["gold.sales","region",active,"Value"],
      ["gold.sales","code",active,"Filter"],["gold.costs","fee",inactive,"Value"],
      ["gold.costs",undefined,inactive,"Table reference"]
    ]){
      const {found,tasks,unresolved}=await impact(table,column);
      if(board===inactive) {
        assert.deepEqual(found[0].parameters,[{name:"min_fee",type:"number"}]);
        assert.doesNotMatch(JSON.stringify(found),/4\.8913/);
      }
      assert.deepEqual(found.map(d=>[d.kind,d.target,d.role]),[["dataset",identity.id(board),role]]);
      assert.deepEqual(tasks.map(d=>[d.task.target,d.role]),[[identity.id(board),"Dataset reference"]]);
      assert.deepEqual(unresolved.map(d=>d.task?.name),["Stale"]);
      assert.doesNotMatch(JSON.stringify(tasks),/SELECT|PRIVATE_LITERAL/);
    }
    assert.deepEqual((await impact("gold.sales","unrelated")).found,[]);
    inactive.datasets=[await dataset("SELECT (SELECT max(fee) FROM gold.costs) AS peak")];
    const partial=await impact("gold.costs","fee");
    assert.ok(partial.unresolved.some(d=>d.kind==="dataset" && d.target===identity.id(inactive)));
    assert.equal(partial.tasks.length,0);
    // If the parser cannot bind a reference, saved inputs are only a hint.
    inactive.datasets=[{...costs,sql:"SELECT fee FROM gold.missing WHERE fee >= :min_fee"}];
    const broken=await impact("gold.costs","fee");
    assert.ok(broken.unresolved.some(d=>d.kind==="dataset" && d.target===identity.id(inactive)));
    assert.deepEqual(broken.found.map(d=>d.role),["Possible row impact"]);
  });
});

test("run lineage separates native declarations, SQL references and skipped or truncated evidence",()=>{
  const table="bronze.trips";
  const rows=[{tasks:[
    {kind:"sql",status:"skipped",reads:[table]},
    {kind:"query",status:"failed",reads:[table],revision:"a".repeat(64)},
    {kind:"query",status:"succeeded",dependsOn:[table]},
    {kind:"sql",status:"succeeded",reads:[table],moreReads:1},
    {kind:"python",status:"succeeded",output:table},
    {kind:"dbt",status:"succeeded",dependsOn:[table]}
  ]}];
  const {partial,events}=runUses(rows,table);
  assert.ok(partial);
  assert.deepEqual(events.map(e=>[e.index,e.role]),[[1,"SQL reference"],[3,"Table scan"],[4,"Declared output"],[5,"Declared input"]]);
  assert.equal(events[0].task.revision,"a".repeat(64));
});
