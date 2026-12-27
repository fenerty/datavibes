const test=require("node:test");
const assert=require("node:assert/strict");
const {parseRecipe,projectDocument}=require("../src/project.js");
const {inputOptions}=require("../src/input-options.js");

const columns=[["ride_id","VARCHAR"],["ride_date","DATE"],["miles","DECIMAL(24,6)"]];
const source={name:"rides",format:"csv",csv:{delimiter:";",types:[["ride_date","dmy"],["miles","decimal"]]}};
const catalog=[{layer:"bronze",name:"rides",columns,depends:[]}];

test("typed Bronze and approved folder additions round-trip in v18 without any data or file capabilities",()=>{
  for(const folder of [false,true]){
    const table={...source,...(folder?{pattern:"rides-*.csv",recordKey:null,ignoredColumns:[["region","VARCHAR"]]}:{})};
    const project={sources:[{...table,manifest:[{name:"private.csv"}],file:"private_file",handle:"private_handle"}],views:[]};
    const {spec,json}=projectDocument(project,catalog,null);
    assert.equal(spec.version,18);
    assert.deepEqual(parseRecipe(json).inputs,[{...table,columns}]);
    assert.doesNotMatch(json,/private|manifest|handle/);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:17})),/version 18/);
  }
});

test("allow only fixed CSV formats and exclusions outside the saved folder schema",()=>{
  for(const csv of [null,{},[],{delimiter:";;"},{delimiter:"' OR true --"},{delimiter:";" ,custom:true},
    {types:[["ride_date","ymd"],["ride_date","mdy"]]},{types:[["miles","integer"]]},
    {types:[["ride_date","to_date(x)"]]},{types:[["missing","decimal"]]},{types:[["ride_date","ymd"]]},
    {types:[["miles","decimal","extra"]]},{types:[]}])
    assert.throws(()=>inputOptions({...source,columns,csv}),/CSV/);
  assert.throws(()=>inputOptions({...source,columns,format:"parquet"}),/CSV/);
  const extras=[["state","VARCHAR"]];
  assert.throws(()=>inputOptions({...source,columns,ignoredColumns:extras}),/folder/);
  for(const ignoredColumns of [[],[["RIDE_ID","VARCHAR"]],[["x","DATE"]],extras.concat(extras),
    Array.from({length:65},(_,i)=>["col"+i,"VARCHAR"])])
    assert.throws(()=>inputOptions({...source,columns,pattern:"rides-*.csv",ignoredColumns}),/excluded/);
});
