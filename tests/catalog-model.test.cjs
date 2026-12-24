const test = require("node:test");
const assert = require("node:assert/strict");
const {readAnnotations, validateAnnotations, runQuality, qualitySQL, lineageFor} = require("../src/catalog-model.js");
const {recipe, parseRecipe} = require("../src/project.js");
const {withSession} = require("../cli/runner.cjs");

const t = {layer:"bronze",name:"orders",columns:[["code","VARCHAR"],["amount","DECIMAL(20,2)"]],depends:[]};
const table = "bronze.orders";
const annotations = [
  {table,description:"One row per purchase",tags:["Practice"],expectations:[{type:"nonempty"}]},
  {table,column:"code",description:"Text ID",expectations:[{type:"unique"}]},
  {table,column:"amount",tags:["USD"],expectations:[{type:"range",min:"0.01"}]}
];

test("catalog contracts are bounded data with exact targets and no executable payloads", () => {
  assert.deepEqual(readAnnotations([{table, tags:[],description:"   "}]),[]);
  assert.deepEqual(validateAnnotations(annotations,[t]),annotations);
  const valid = {table,column:"amount"};
  for (const entry of [
    {table:"bronze.orders;"},{table,tags:["Code"," code"]},{table,tags:["a".repeat(61)]},
    {table,tags:["test\n"]},{table,description:"x".repeat(2001)},{...valid,sql:"SELECT 1"},
    {table,column:"Amount",tags:["USD"]},{table:"gold.other",tags:["x"]},
    {table,expectations:[{type:"not_null"}]},{...valid,expectations:[{type:"nonempty"}]},
    {...valid,expectations:[{type:"range",min:"1.0",max:"0.999"}]},
    {...valid,expectations:[{type:"range",min:"999999999999999999.01",max:"999999999999999999.00"}]},
    {...valid,expectations:[{type:"range",min:"0 OR true"}]},
    {...valid,expectations:[{type:"range",max:0}]},
    {...valid,expectations:[{type:"range",max:"1",failed:0}]},
    {...valid,expectations:[{type:"unique"},{type:"unique"}]},
    {table,column:"code",expectations:[{type:"range",max:"9"}]}
  ]) assert.throws(()=>validateAnnotations([entry],[t]));
  assert.throws(()=>readAnnotations([annotations[0],annotations[0]]),/Duplicate/);
  assert.throws(()=>readAnnotations(Array.from({length:65},(_,i)=>({
    table:"silver.t"+i,expectations:[{type:"nonempty"}]}))),/64/);
  assert.throws(()=>qualitySQL(valid,{type:"range",min:"1 --"},t));
});

test("version 6 preserves annotated definitions, folders and workspaces, with no recorded check results", () => {
  const project = {name:"Sales",sources:[{name:t.name,format:"parquet",pattern:"orders-*.parquet",recordKey:"code"}],
    views:[],annotations,quality:[{passed:true}]};
  const workspace = {drafts:[{title:"Test",sql:"",original:""}],active:0,selected:table,panel:"quality",
    chart:null,pipeline:null,others:[]};
  for (const w of [undefined,workspace]) {
    const spec = recipe(project,[t],w);
    assert.equal(spec.version,6);
    const json = JSON.stringify(spec);
    assert.doesNotMatch(json,/passed|lineage/);
    assert.deepEqual(parseRecipe(json),spec);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:3})));
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,annotations:[{table:"gold.nope",tags:["x"]}]})));
  }
  const cleared = recipe({...project,annotations:[]},[t],workspace);
  assert.deepEqual(parseRecipe(JSON.stringify(cleared)),cleared);
  assert.equal(recipe({...project,annotations:[]},[t]).version,3);
});

test("column walks preserve dotted names, converge once, and disclose downstream gaps", () => {
  const origin = {table,column:"code"};
  const link = {inputs:[origin],complete:true};
  const catalog = [t, {layer:"silver",name:"clean",columns:[["x.y"],["id"]],depends:[table],lineage:[link,link]},
    {layer:"gold",name:"counts",columns:[["n"]],depends:["silver.clean"],lineage:[{
      inputs:["id","x.y"].map(column=>({table:"silver.clean",column})),complete:true}]}];
  const trace = lineageFor(catalog,"gold.counts","n");
  assert.deepEqual(trace.upstream.map(r=>[r.column,r.depth]),[["id",1],["x.y",1],["code",2]]);
  assert.equal(trace.complete,true);
  assert.equal(lineageFor(catalog,table,"code").downstream.length,3);
  catalog[2].lineage[0].complete=false;
  assert.equal(lineageFor(catalog,table,"code").complete,false);
  assert.equal(lineageFor(catalog,"gold.counts","n").complete,false);
  assert.throws(()=>lineageFor(catalog,table,"bogus"));
});

test("rule totals and exception queries agree on NULL, blank, duplicate, boundary and non-finite values",
  {timeout:90000}, async () => {
    const data = "silver.sales";
    const views = [
      {layer:"silver",name:"sales",sql:`SELECT
        CASE WHEN i=0 THEN NULL WHEN i=1 THEN '   ' WHEN i=2 THEN ' ' ELSE '013' END AS "Item.""id",
        CASE WHEN i=0 THEN NULL WHEN i=1 THEN 'NaN'::DOUBLE WHEN i=2 THEN 1 WHEN i=3 THEN 2 ELSE 3 END AS amount
        FROM range(5) r(i)`},
      {layer:"gold",name:"none",sql:"SELECT * FROM silver.sales WHERE false"},
      {layer:"gold",name:"wide",sql:"SELECT " + Array.from({length:150},(_,i)=>"0 AS x"+i).join(",") +
        ", * FROM silver.sales"}
    ];
    const notes = [
      {table:"gold.none",expectations:[{type:"nonempty"}]},
      {table:data,column:'Item."id',expectations:[{type:"not_null"},{type:"not_blank"},{type:"unique"}]},
      {table:data,column:"amount",expectations:[{type:"range",min:"1",max:"2"}]}
    ];
    await withSession({sources:[],views}, async ({request,catalog})=>{
      const results=await runQuality(notes,catalog,request);
      assert.deepEqual(results.map(r=>[r.total,r.failed]),[[0,1],[5,1],[5,3],[5,2],[5,2]]);
      let i=0;
      for (const entry of notes.slice(1)) for (const rule of entry.expectations) {
        const reply=await request({op:"run",sql:qualitySQL(entry,rule,catalog[0],true)});
        assert.equal(reply.rows.length,results[++i].failed);
      }
      const wide = {...notes[1],table:"gold.wide"};
      const sql = qualitySQL(wide,{type:"unique"},catalog.find(t=>t.name==="wide"),true);
      const reply = await request({op:"run",sql});
      assert.deepEqual(reply.rows,[["013"],["013"]]);
    });
  });

test("fractional limits work on large exact numbers without changing the column scale", async () => {
  const value = "12345678901234567890123456789012345678";
  const views = [{layer:"silver",name:"numbers",sql:`SELECT ${value}::HUGEINT AS h,
    ${value}::DECIMAL(38,0) AS d, 10::BIGNUM AS b, -2.25::DECIMAL(38,2) AS n, 2 AS i`}];
  const rules = [["h","1.5","9.5"],["d","1.5","9.5"],["b","1.5","9.5"],
    ["n","-2.252","-2.249"],["i","2.01","2.5"]];
  const notes = rules.map(([column,min,max]) => ({table:"silver.numbers",column,expectations:[{type:"range",min,max}]}));
  await withSession({sources:[],views}, async ({catalog,request})=>{
    const results = await runQuality(notes,catalog,request);
    assert.deepEqual(results.map(r=>r.failed),[1,1,1,0,1]);
  });
});
