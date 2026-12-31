const test = require("node:test");
const assert = require("node:assert/strict");
const {readAnnotations, validateAnnotations, validateKeys, runKeyCheck, runQuality, qualitySQL, lineageFor} = require("../src/catalog-model.js");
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

test("declared keys bind exact column tuples in primary key order, independent of quality rules", async () => {
  const source = "silver.returns";
  const catalog = [t,{layer:"silver",name:"returns",columns:[["order","VARCHAR"],["value","DECIMAL(20,2)"]]}];
  const primaryKey = ["code","amount"];
  const fk = {columns:["order","value"],source:table,sourceColumns:primaryKey};
  const child = {table:source,foreignKeys:[fk]};
  const parent = {table,primaryKey};
  const entries = [child,parent,...annotations.slice(1)];
  assert.deepEqual(validateAnnotations(entries,catalog),entries);
  assert.throws(()=>validateKeys(readAnnotations([child])),/primary key/);
  assert.throws(()=>validateKeys(entries,[t,{...catalog[1],columns:[["order","VARCHAR"]]}]),/View relationships/);
  assert.throws(()=>validateAnnotations([child,...annotations],catalog),/primary key/);
  assert.deepEqual(validateAnnotations([child],catalog,{partial:true}),[child]);
  assert.deepEqual(await runQuality([child],catalog,()=>assert.fail("No implicit key scans")),[]);
  for (const invalid of [
    {table,column:"code",primaryKey},{table,primaryKey:[]},{table,primaryKey:["Code"]},
    {table,primaryKey:["code","code"]},
    {table,primaryKey:Array.from({length:17},(_,i)=>"k"+i)}
  ]) assert.throws(()=>validateAnnotations([invalid],catalog));
  for (const foreignKeys of [
    [], [fk,fk], [{...fk,failed:0}], [{...fk,source:"silver.missing"}],
    [{...fk,columns:["order","order"]}], [{...fk,columns:["value","order"]}],
    [{...fk,columns:["order"]}], [{...fk,columns:["order"],sourceColumns:["code"]}],
    [{...fk,columns:["value","order"],sourceColumns:["amount","code"]}]
  ]) assert.throws(()=>validateAnnotations([parent,{table:source,foreignKeys}],catalog));
  assert.throws(()=>readAnnotations(Array.from({length:65},(_,i)=>({...child,table:"silver.t"+i}))),/64/);
  assert.throws(()=>validateKeys(readAnnotations([{table,primaryKey:["a".repeat(8100)]}])),/shorter/);
});

test("export and refresh requirements are independent and leave the quality SQL unchanged", () => {
  for (const entry of annotations) for(const key of ["blockExport","blockRefresh"]) {
    const [rule] = entry.expectations;
    const withPolicy = flag => ({...entry,expectations:[{...rule,[key]:flag}]});
    assert.deepEqual(readAnnotations([withPolicy(false)]),[entry]);
    assert.deepEqual(validateAnnotations([withPolicy(true)],[t]),[withPolicy(true)]);
    assert.equal(qualitySQL(entry,{...rule,[key]:true},t),qualitySQL(entry,rule,t));
    for (const invalid of [0,1,null,"false",{},[]])
      assert.throws(()=>readAnnotations([withPolicy(invalid)]),key==="blockExport"?/export requirement/:/refresh requirement/);
  }
  const required = {table,expectations:[{type:"nonempty",blockExport:true}]};
  const project = {sources:[{name:t.name,format:"parquet"}],views:[],annotations:[required,annotations[1]]};
  const spec = recipe(project,[t]);
  assert.equal(spec.version,14);
  assert.deepEqual(parseRecipe(JSON.stringify(spec)).annotations,project.annotations);
  assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:13})),/14/);
});

test("required refresh checks survive v36 definition and workspace saves alongside other policies", () => {
  const columns=[["code","VARCHAR"]];
  const catalog=[{...t,columns}];
  const workspace={drafts:[{title:"Checks",sql:"",original:""}],active:0,selected:table,panel:"quality",
    chart:null,pipeline:null,others:[]};
  for (const format of ["csv","jsonl"]) for (const w of [undefined,workspace]) {
    const required={table,column:"code",expectations:[
      {type:"unique",blockRefresh:true,blockExport:true},{type:"not_blank",blockRefresh:true},{type:"not_null"}]};
    const project={sources:[{name:t.name,format}],views:[],annotations:[required]};
    const spec=recipe(project,catalog,w);
    assert.equal(spec.version,36);
    assert.equal(spec.inputs[0].layer,"bronze");
    assert.deepEqual(parseRecipe(JSON.stringify(spec)).annotations,[required]);
    const advisory={...required,expectations:[{type:"unique",blockRefresh:false,blockExport:true}]};
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,annotations:[advisory]})),/refresh.*36/);
    const older=recipe({...project,annotations:[advisory]},catalog,w);
    assert.equal(older.version,format==="csv"?14:35);
    assert.throws(()=>parseRecipe(JSON.stringify({...older,annotations:[required]})),/refresh.*36/);
  }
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

test("extended rules validate both sides of the check and use version 7 only when needed", () => {
  const charges = {layer:"silver",name:"charges",columns:[["id","VARCHAR"],["fee","DECIMAL(8,2)"],["value","DOUBLE"]]};
  const catalog = [t, charges];
  const source = "silver.charges";
  const membership = {type:"relationship",source,sourceColumn:"id"};
  const sum = {type:"reconcile",source,key:"code",sourceKey:"id",measure:"fee"};
  const amount = rule => ({table,column:"amount",expectations:[rule]});
  const code = rule => ({table,column:"code",expectations:[rule]});
  for (const entry of [
    ...[[], [" "], ["ok","ok"], ["a\n"], ["x".repeat(101)], [1], [null], "yes", null,
      Array.from({length:101},(_,i)=>String(i))].map(values => code({type:"accepted_values",values})),
    code({type:"accepted_values",values:["OK"],sql:"SELECT 1"}),
    code({...membership,source:"missing"}), code({...membership,source:"silver.missing"}),
    code({...membership,sourceColumn:"fee"}), code({...membership,sourceColumn:"ID"}),
    amount({type:"balance",totalColumn:"amount",subtract:"code"}),
    amount({type:"balance",totalColumn:"missing",subtract:"amount"}),
    code(sum), amount({...sum,sourceKey:"fee"}), amount({...sum,key:"other"}),
    amount({...sum,measure:"value"}), amount({...sum,measure:"id"}),
    amount({...sum,measure:null}), amount({...sum,key:""}), amount({...sum,source:source+";"}),
    code({type:"constructor"})
  ]) assert.throws(()=>validateAnnotations([entry],catalog));
  const project = {name:"Orders",sources:[{name:"orders",format:"parquet"}],
    views:[{...charges,sql:"SELECT code AS id, amount AS fee FROM bronze.orders"}],
    annotations:[code(membership),amount(sum)]};
  const workspace = {drafts:[{title:"Orders",sql:"",original:""}],active:0,selected:table,panel:"quality",
    chart:null,pipeline:null,others:[]};
  for (const w of [undefined,workspace]) {
    const spec = recipe(project,catalog,w);
    assert.equal(spec.version,7);
    assert.deepEqual(parseRecipe(JSON.stringify(spec)),spec);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:6})),/version 7/);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,views:[]})),/missing/);
  }
});

test("generated checks and failed-row queries agree on quoted labels, orphans, and sums per key",
  {timeout:90000}, async () => {
    const views = [
      {layer:"silver",name:"detail",sql:`SELECT * FROM (VALUES
        ('001', 1.25), ('001', 2.00), ('002', 4.00), ('003', NULL), ('003', 1.00),
        ('004', 2.00), ('005', 1.00), ('006', 1.00), ('007', 1.00), ('missing', 5.00), (NULL, 9.00)
      ) AS d("key.""id", "sum")`},
      {layer:"gold",name:"totals",sql:`SELECT * FROM (VALUES
        ('001', 'O''Brien', 8.25, 3.25, 5.00),
        ('002', 'paid',     5.00, 4.00, 0.00),
        ('003', 'Paid',     7.00, 1.00, 6.00),
        ('004', NULL,       6.00, 1.99, 4.01),
        ('005', ' paid ',   NULL, 1.00, 4.00),
        ('006', 'paid',     3.00, NULL, 2.00),
        ('007', 'paid',     3.00, 1.00, NULL),
        ('008', 'paid',     8.00, 0.00, 8.00),
        ('009', 'paid',     8.00, 1.00, 7.00),
        (NULL,  'paid',     5.00, 0.00, 5.00)
      ) AS t(group_key, "odd""label", gross, expected, net)`},
      {layer:"silver",name:"orders",sql:`SELECT * FROM (VALUES
        (1,'A'),(1,'A'),(2,'B'),(NULL,'C'),(3,NULL)
      ) AS o(store,"id.""order")`},
      {layer:"silver",name:"returns",sql:`SELECT * FROM (VALUES
        (1,'A'),(2,'A'),(2,'B'),(NULL,'B'),(3,NULL),(NULL,NULL)
      ) AS r(branch,"order")`}
    ];
    const table = "gold.totals", source = "silver.detail";
    const rules = [
      {table:source,column:'key."id',expectations:[{type:"relationship",source:table,sourceColumn:"group_key",blockRefresh:true}]},
      {table,column:'odd"label',expectations:[{type:"accepted_values",values:["paid","O'Brien","' OR 1=1 --"]}]},
      {table,column:"net",expectations:[{type:"balance",totalColumn:"gross",subtract:"expected"}]},
      {table,column:"expected",expectations:[{type:"reconcile",key:"group_key",source,sourceKey:'key."id',measure:"sum",blockRefresh:true}]}
    ];
    const bad = [["missing"],["003","005"],["002","005","006","007"],["003","004","006","009",null]];
    await withSession({sources:[],views}, async ({catalog,request})=>{
      const pk = ["store",'id."order'];
      const fk = {columns:["branch","order"],source:"silver.orders",sourceColumns:pk};
      // Two copies of a duplicate key and both null keys fail. (2,A) alone
      // is an orphan despite matching each column separately.
      assert.deepEqual(await runKeyCheck("silver.orders",pk,request),{rows:5,failed:4,incomplete:2});
      assert.deepEqual(await runKeyCheck("silver.returns",fk,request),{rows:6,failed:1,incomplete:3});
      const results = await runQuality(rules,catalog,request);
      for (const [i,entry] of rules.entries()) {
        const [rule] = entry.expectations;
        assert.deepEqual(results[i],{column:entry.column,table:entry.table,...rule,
          total:i===0?11:10,failed:bad[i].length,passed:false});
        const sql = qualitySQL(entry,rule,catalog.find(t=>t.layer+"."+t.name===entry.table),true);
        const {rows,fields} = await request({op:"run",sql});
        assert.equal(fields.length,i===0?2:5);
        assert.deepEqual(rows.map(r=>r[0]).sort(),bad[i]);
      }
    });
  });

test("exact sums expose one-unit mistakes in wide integers and high-precision decimals", async () => {
  const large = "9007199254740992";
  const views = [
    {layer:"silver",name:"detail",sql:`SELECT 1 AS id, ${large}::UHUGEINT AS units, ${large}.10 AS dollars`},
    {layer:"gold",name:"summary",sql:`SELECT 1 AS id, ${large}::UHUGEINT + 1::UHUGEINT AS units, ${large}.11 AS dollars,
      'NaN'::DOUBLE AS invalid, 0::DOUBLE AS other, 1::UINTEGER AS income, 2::UINTEGER AS expense, -1 AS balance`}
  ];
  const table = "gold.summary";
  const rules = ["units","dollars"].map(column=>({table,column,expectations:[
    {type:"reconcile",key:"id",source:"silver.detail",sourceKey:"id",measure:column}
  ]}));
  rules.push({table,column:"invalid",expectations:[{type:"balance",totalColumn:"invalid",subtract:"other"}]});
  rules.push({table,column:"balance",expectations:[{type:"balance",totalColumn:"income",subtract:"expense"}]});
  await withSession({sources:[],views}, async ({catalog,request})=>{
    assert.deepEqual((await runQuality(rules,catalog,request)).map(r=>r.failed),[1,1,1,0]);
  });
});
