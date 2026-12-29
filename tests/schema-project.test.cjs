const test=require("node:test");
const assert=require("node:assert/strict");
const {addSchema,schemaNames,relationKind,isRelationName}=require("../src/schemas.js");
const {parseRecipe,projectDocument,recipe,queryOf}=require("../src/project.js");
const {planTasks,failedBaseline,planRepair}=require("../src/job-repair.js");

const empty={sources:[],views:[]};
const read=spec=>parseRecipe(JSON.stringify(spec));
const workspace={drafts:[{title:"New query",sql:"",original:""}],panel:"editor",
  selected:"",active:0,pipeline:null,others:[],chart:null,status:null};

test("empty schemas and custom targets round-trip in both formats without upgrading old projects",()=>{
  for(const w of [null,workspace]){
    const legacy=recipe(empty,[],w);
    assert.equal(legacy.version,w?2:1);
    assert.equal("schemas" in legacy,false);
    assert.deepEqual(read(legacy),legacy);
    const p=addSchema(empty,"sales");
    assert.equal(empty.schemas,undefined);
    const {spec,json}=projectDocument(p,[],w);
    assert.equal(spec.version,23);
    assert.deepEqual(parseRecipe(json),spec);
    assert.deepEqual(spec.schemas,["bronze","silver","gold","sales"]);
    assert.throws(()=>read({...legacy,schemas:spec.schemas}),/version 23/);
    assert.throws(()=>read({...spec,schemas:undefined}),/version 23/);
  }
});

test("schema membership and object identity remain strict across format boundaries",()=>{
  const columns=[["id","INTEGER"]];
  const layer="s".repeat(63),name="t".repeat(63);
  const project=addSchema(empty,layer);
  const v={layer,name,sql:"SELECT 1 AS id"},target=layer+"."+name;
  const w={...workspace,selected:target,drafts:[{...workspace.drafts[0],target,layer,name}]};
  const {spec}=projectDocument({...project,views:[v]},[{...v,columns}],w);
  assert.deepEqual(read(spec),spec);
  assert.equal(isRelationName(target),true);
  assert.equal(queryOf({...v,columns}),'SELECT *\nFROM "'+layer+'"."'+name+'";');
  assert.throws(()=>read({...spec,views:[v,v]}),/Duplicate table/);
  assert.throws(()=>read({...spec,views:[{...v,layer:"missing"}]}),/Invalid view/);
  assert.throws(()=>read({...spec,views:[{...v,kind:"table"}]}),/Invalid view/);
  assert.throws(()=>read({...spec,version:2,schemas:undefined}),/Invalid view/);
  assert.throws(()=>read({...spec,inputs:[{name:"a",format:"csv",columns,layer:"sales"}]}),/Invalid input/);
  const original=read({...spec,workspace:undefined,views:[{...v,layer:"bronze"}]});
  assert.throws(()=>read({...original,inputs:[{name,columns,format:"csv"}]}),/Duplicate table/);
  assert.equal(relationKind({...v,layer:"bronze",kind:"view"}),"view");
  assert.equal(relationKind({layer:"bronze",name}),"table");
});

test("catalog names are bounded and reserved schemas cannot shadow local-only objects",()=>{
  for(const name of ["main","temp","system","memory","pg_catalog","information_schema",
      "session","python","bronze","Gold","a.b","a\"","1a","",false,null,"x".repeat(64)])
    assert.throws(()=>addSchema(empty,name));
  const schemas=[...schemaNames(empty),...Array.from({length:61},(_,i)=>"s"+i)];
  assert.equal(schemaNames({schemas}).length,64);
  assert.throws(()=>addSchema({schemas},"overflow"),/64/);
  assert.throws(()=>schemaNames({schemas:["sales"]}),/required/);
});

test("a view in bronze remains a view for job repair and volatile reads cannot be reused",async()=>{
  const t={layer:"bronze",kind:"view",name:"stamp",depends:[],columns:[["x","INTEGER"]]};
  const second={...t,layer:"sales"};
  const views=[{layer:t.layer,name:t.name,sql:"SELECT random() AS x"},
    {layer:second.layer,name:second.name,sql:"SELECT 1 AS x"}];
  const opts={project:{...addSchema(empty,"sales"),views},catalog:[t,second]};
  const prior=failedBaseline(await planTasks(opts),["succeeded","failed"]);
  const repair=planRepair(prior,await planTasks(opts));
  assert.ok(repair.eligible);
  assert.deepEqual(repair.rerun,["sql:bronze.stamp","sql:sales.stamp"]);
});
