const test=require("node:test");
const assert=require("node:assert/strict");
const {recipe,parseRecipe}=require("../src/project.js");
const {snapshotPipeline}=require("../src/workspace.js");

const a={layer:"bronze",name:"orders",columns:[["id","VARCHAR"],["total","VARCHAR"]]};
const b={...a,name:"lookup"};
const project={name:"Monthly",sources:[a,b].map(t=>({name:t.name,format:"csv",file:"EXCLUDED_FILE"})),views:[]};
const source={first:a,right:b,others:new Set([b]),mode:"left",leftKey:"id",rightKey:"id",
  tables:[a,b],sql:"EXCLUDED_GENERATED_TEXT",stats:"EXCLUDED_COUNTS"};
const pipeline=snapshotPipeline({steps:[source],index:0,expanded:true});
const workspace={drafts:[{title:"Incomplete",sql:"SELECT ",original:"SELECT 2",file:"EXCLUDED_FILE"}],
  panel:"pipeline",active:0,selected:"bronze.orders",chart:null,pipeline,others:[],results:["EXCLUDED_ROWS"]};

test("declared keys survive definitions and workspace saves without becoming lineage or checks",()=>{
  const order={table:"bronze.orders",primaryKey:["id","total"],description:"Order detail"};
  const lookup={table:"bronze.lookup",foreignKeys:[{
    columns:["id","total"],source:order.table,sourceColumns:order.primaryKey
  }]};
  const annotated={...project,annotations:[lookup,order]};
  for(const saved of [undefined,workspace]){
    const spec=recipe(annotated,[a,b],saved);
    assert.equal(spec.version,41);
    assert.deepEqual(parseRecipe(JSON.stringify(spec)),spec);
    assert.deepEqual(spec.annotations,annotated.annotations);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:36})),/version 41/);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,annotations:[lookup]})),/primary key/);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,annotations:[]})),/version 41/);
  }
});

test("a workspace stores an allowlist of project fields and preserves incomplete edits",()=>{
  const data=recipe(project,[a,b],workspace);
  const json=JSON.stringify(data);
  assert.doesNotMatch(json,/EXCLUDED/);
  assert.deepEqual(parseRecipe(json),data);
  const input=data.workspace.pipeline.steps[0];
  assert.deepEqual(input,{first:"bronze.orders",right:"bronze.lookup",others:["bronze.lookup"],
    mode:"left",leftKey:"id",rightKey:"id",customSql:null});
  input.customSql="";
  input.sql="EXCLUDED";
  input.preview={total:300};
  const restored=parseRecipe(JSON.stringify(data));
  assert.equal(restored.workspace.pipeline.steps[0].customSql,"");
  assert.equal(restored.workspace.drafts[0].sql,"SELECT ");
  assert.equal(restored.workspace.drafts[0].original,"SELECT 2");
  assert.doesNotMatch(JSON.stringify(restored),/EXCLUDED|preview/);
});

test("version 1 stays readable and excludes all workspace edits",()=>{
  const old=recipe(project,[a,b]);
  assert.equal(old.version,1);
  assert.deepEqual(parseRecipe(JSON.stringify(old)),old);
  assert.equal(old.workspace,undefined);
  assert.doesNotMatch(JSON.stringify(old),/EXCLUDED|SELECT/);
});

test("combined tables keep the size of the selection and the shared reader, never file metadata",()=>{
  const batch={name:"orders",format:"tsv",fileCount:2,csv:{delimiter:";"},
    files:["EXCLUDED_PATH","EXCLUDED_FILE"],stats:{kept:"EXCLUDED_COUNT"}};
  const read=doc=>parseRecipe(JSON.stringify(doc));
  for(const saved of [workspace,null]){
    const spec=recipe({...project,sources:[batch,project.sources[1]]},[a,b],saved);
    assert.equal(spec.version,47);
    assert.deepEqual(spec.inputs[0],{layer:"bronze",name:"orders",columns:a.columns,format:"tsv",fileCount:2,csv:{delimiter:";"}});
    assert.deepEqual(read(spec),spec);
    assert.throws(()=>read({...spec,version:46}),/version 47/);
    assert.throws(()=>read({...spec,inputs:spec.inputs.slice(1)}),/version 47/);
    for(const change of [{fileCount:1},{fileCount:11},{fileCount:2.1},{fileCount:"2"},{fileCount:null},
      {renames:[["id","identifier"]]},{pattern:"*.tsv",recordKey:null}]){
      assert.throws(()=>read({...spec,inputs:[{...spec.inputs[0],...change},spec.inputs[1]]}));
    }
  }
});

test("tab exports keep their reader and folder suffix only in projects that need v46",()=>{
  const tsv={name:"orders",format:"tsv",csv:{delimiter:","},pattern:"orders-*.TAB",recordKey:null};
  for(const saved of [workspace,null]){
    const spec=recipe({...project,sources:[tsv,project.sources[1]]},[a,b],saved);
    assert.equal(spec.version,46);
    assert.deepEqual(parseRecipe(JSON.stringify(spec)),spec);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:45})),/version 46/);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,inputs:[spec.inputs[1]]})),/version 46/);
  }
});

test("JSON Lines uses a text-only v35 contract for both definitions and full projects",()=>{
  const source={...project.sources[0],format:"jsonl",pattern:"orders-*.ndjson",recordKey:"id",
    ignoredColumns:[["notes","VARCHAR"]]};
  const mixed={...project,sources:[source,project.sources[1]]};
  for (const settings of [workspace,null]) {
    const spec=recipe(mixed,[a,b],settings);
    assert.equal(spec.version,35);
    assert.equal(spec.inputs[0].layer,"bronze");
    const json=JSON.stringify(spec);
    assert.doesNotMatch(json,/EXCLUDED/);
    assert.deepEqual(parseRecipe(json),spec);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:34})),/JSON Lines.*35/);
    for(const change of [{format:"csv"},{format:"ndjson"},{csv:{delimiter:","}},
      {columns:[["id","INTEGER"]]},{columns:[["id","VARCHAR"],["ID","VARCHAR"]]},
      {columns:[["id\n","VARCHAR"]]},{ignoredColumns:[["notes","DATE"]]}]){
      const inputs=[{...spec.inputs[0],...change},spec.inputs[1]];
      assert.throws(()=>parseRecipe(JSON.stringify({...spec,inputs})));
    }
  }
});

test("folder projects keep rules alongside standalone files, never folder access or manifests",()=>{
  const folder={...project,folder:{handle:"EXCLUDED_HANDLE",name:"EXCLUDED_DIR"},
    sources:[{name:"orders",format:"csv",pattern:"orders-*.csv",recordKey:"id",files:["EXCLUDED"],
      manifest:[{name:"EXCLUDED_NAME",hash:"EXCLUDED_HASH"}],kept:592,
      stats:{contributions:[{raw:738,kept:592}]}},project.sources[1]]};
  for (const settings of [workspace,null]) {
    const data=recipe(folder,[a,b],settings);
    assert.equal(data.version,3);
    assert.equal(data.inputs[0].pattern,"orders-*.csv");
    assert.equal(data.inputs[0].recordKey,"id");
    assert(!("rowMode" in data.inputs[0]));
    assert.doesNotMatch(JSON.stringify(data),/EXCLUDED|592|738|contributions/);
    data.inputs[0].manifest="EXCLUDED";
    const parsed=parseRecipe(JSON.stringify(data));
    delete data.inputs[0].manifest;
    assert.deepEqual(parsed,data);
    for (const change of [
      d=>d.version=2, d=>d.inputs[0].pattern="../*.csv", d=>d.inputs[0].pattern="*.parquet",
      d=>d.inputs[0].recordKey="absent",d=>delete d.inputs[0].recordKey,d=>d.inputs[1].recordKey=null
    ]) {
      const changed=structuredClone(data);
      change(changed);
      assert.throws(()=>parseRecipe(JSON.stringify(changed)));
    }
    const events={...folder.sources[0],recordKey:null,rowMode:"append"};
    const appended=recipe({...folder,sources:[events,project.sources[1]]},[a,b],settings);
    assert.equal(appended.version,42);
    assert.deepEqual(appended.inputs.map(t=>t.layer),["bronze","bronze"]);
    assert.equal(appended.inputs[0].rowMode,"append");
    assert(!("rowMode" in appended.inputs[1]));
    const json=JSON.stringify(appended);
    assert.doesNotMatch(json,/EXCLUDED|592|738|contributions/);
    assert.deepEqual(parseRecipe(json),appended);
    const withKeys={...appended,annotations:[{table:"bronze.orders",primaryKey:["id"]}]};
    assert.deepEqual(parseRecipe(JSON.stringify(withKeys)),withKeys);
    for (const change of [
      d=>d.version=41, d=>delete d.inputs[0].rowMode, d=>d.inputs[0].rowMode="snapshot",
      d=>d.inputs[0].rowMode=null, d=>d.inputs[0].recordKey="id", d=>delete d.inputs[0].recordKey,
      d=>d.inputs[1].rowMode="append"
    ]) {
      const changed=structuredClone(appended);
      change(changed);
      assert.throws(()=>parseRecipe(JSON.stringify(changed)),/folder|version 42/i);
    }
  }
});

test("reject malformed selections, oversized SQL, and invalid pipeline settings",()=>{
  for (const change of [
    d=>d.version=3,
    d=>d.workspace.panel="unknown",
    d=>d.workspace.active=1,
    d=>d.workspace.selected="bronze.missing",
    d=>d.workspace.drafts[0].original="x".repeat(16001),
    d=>d.workspace.pipeline.steps[0].customSql=5,
    d=>d.workspace.pipeline.steps[0].others.push("bronze.lookup"),
    d=>d.workspace.pipeline.steps[0].mode="unsafe",
    d=>d.workspace.pipeline.index=-1,
    d=>d.workspace.pipeline=null,
    d=>d.inputs.push(d.inputs[0]),
    d=>d.sample=true
  ]) {
    const doc=recipe(project,[a,b],workspace);
    change(doc);
    assert.throws(()=>parseRecipe(JSON.stringify(doc)));
  }
  assert.throws(()=>parseRecipe(" ".repeat(2_000_001)),/2 MB/);
});
