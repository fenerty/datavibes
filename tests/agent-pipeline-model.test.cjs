const test = require("node:test");
const assert = require("node:assert/strict");
const {createPipelineRequest, compilePipelineProposal, bindPipelineDashboard} = require("../src/agent-pipeline-model.js");
const {createRequest, compileProposal, maxProposalBytes} = require("../src/agent-model.js");
const {prepareSQL, summarySQL} = require("../src/pipeline-sql.js");
const {dashboardSQL} = require("../src/dashboard-sql.js");

const source = {
  mode:"append", count:2,
  columns:[["PRIVATE_ID","VARCHAR"],["PRIVATE_DAY","VARCHAR"],["PRIVATE_AMOUNT","VARCHAR"],
    ["PRIVATE_NOTE","VARCHAR"],["PRIVATE_BLOB","BLOB"],["dv_input","VARCHAR"]],
  rows:[["PRIVATE_ROW"]], sql:"PRIVATE_SQL", file:"PRIVATE_FILE", path:"PRIVATE_PATH"
};
const options = {
  goal:" Compare distance by day. ", oneRow:" One ride ",
  fields:[
    {name:"PRIVATE_ID", description:"Record identifier"},
    {name:"PRIVATE_DAY", description:"Day"},
    {name:"PRIVATE_AMOUNT", description:"Distance", unit:" mi ", extra:"PRIVATE_VALUE"}
  ],
  filters:["PRIVATE_FILTER"]
};
const counter = {title:"Total distance", kind:"counter", op:"sum", measure:"metric"};
const chart = {title:"By day", kind:"bar", op:"sum", measure:"metric", group:"group"};
const pipeline = {
  source:"B1",
  silver:{conversions:[{field:"F3",type:"number"}], dedup:{key:"F1",measure:"F3"}},
  gold:{operation:"sum", measure:"F3", group:"F2", period:"none"},
  dashboard:{title:"Rides", filters:["group"], widgets:[counter, {...counter,title:"Valid",measure:"valid"},chart]}
};
const request = () => createPipelineRequest(source,options);
const reply = (packet, changes = {}) => ({version:1, request:packet.request, createPipeline:{...pipeline,...changes}});
const compile = (packet, changes, input = source) => compilePipelineProposal(JSON.stringify(reply(packet,changes)), packet, input);
const table = (columns) => ({name:"ride_report", layer:"gold", columns});
const results = [["valid_count","BIGINT"],["invalid_count","BIGINT"]];

test("invalid amounts are visible in Gold only when the Silver check has not already excluded them", () => {
  const packet=request();
  const dashboard={title:"Amounts",widgets:[{...counter,measure:"invalid"}]};
  assert.throws(()=>compile(packet,{dashboard}),/excludes invalid amounts/);
  assert.equal(compile(packet,{dashboard,silver:{}}).dashboard.widgets[0].measure,"invalid");
});

test("Bronze requests contain only approved descriptions and temporary IDs across all source choices", () => {
  for (const mode of ["append","left","inner","single"]) {
    const input = {...source,mode,count:mode === "single" ? 1 : 2};
    const packet = createPipelineRequest(input,options);
    assert.deepEqual(Object.keys(packet).sort(),["example","fields","goal","instructions","oneRow","request","source","version"]);
    assert.equal(packet.source,"B1");
    assert.equal(packet.goal,"Compare distance by day.");
    assert.equal(packet.oneRow,"One ride");
    assert.deepEqual(packet.fields,[
      {id:"F1",description:"Record identifier",type:"category"},
      {id:"F2",description:"Day",type:"category"},
      {id:"F3",description:"Distance",type:"category",unit:"mi"}
    ]);
    assert.match(packet.instructions,/Do not use tools/);
    assert.doesNotMatch(JSON.stringify(packet),/PRIVATE_|VARCHAR|dv_input|BLOB|"mode"|"count":/i);
    const plan = compilePipelineProposal(JSON.stringify(packet.example),packet,input);
    assert.equal(plan.gold.operation,"count");
    assert.equal(plan.gold.measure,"");
    assert.equal(plan.gold.group,"PRIVATE_DAY");
    assert.equal(plan.dedup,null);
    assert.equal(plan.filter,null);
    assert.deepEqual([...plan.conversions.values()],["keep","keep","keep"]);
    assert.equal(plan.dashboard.widgets[0].op,"sum");
  }
  for (const name of ["dv_input","PRIVATE_BLOB","UNKNOWN"]) {
    assert.throws(()=>createPipelineRequest(source,{...options,fields:[{name,description:"Test"}]}));
  }
  assert.throws(()=>createPipelineRequest({...source,mode:"sql"},options));
  assert.throws(()=>createPipelineRequest(source,{...options,fields:[]}));
});

test("checked Silver, grouped Gold, and the bound dashboard use ordinary local controls and queries", () => {
  const packet = request();
  const body = JSON.stringify(reply(packet));
  const fence = "\x60\x60\x60";
  const plan = compilePipelineProposal(fence+"json\n"+body+"\n"+fence, packet, source);
  assert.deepEqual(Object.fromEntries(plan.conversions),{PRIVATE_ID:"keep",PRIVATE_DAY:"keep",PRIVATE_AMOUNT:"number"});
  assert.deepEqual(plan.dedup,{key:"PRIVATE_ID",measure:"PRIVATE_AMOUNT"});
  assert.deepEqual(plan.gold,{operation:"sum",measure:"PRIVATE_AMOUNT",group:"PRIVATE_DAY",period:"none"});
  const columns = source.columns.map(([name])=>({name, keep:plan.conversions.has(name), type:plan.conversions.get(name)}));
  const prepare = prepareSQL("SELECT * FROM bronze.input",source.columns,{columns,dedup:plan.dedup,provenance:true});
  assert.match(prepare,/ROW\(\*COLUMNS\(\* EXCLUDE \(dv_source, dv_row, dv_input\)\)\)/);
  assert.match(prepare,/TRY_CAST\("PRIVATE_AMOUNT" AS DECIMAL/);
  assert.doesNotMatch(prepare,/PRIVATE_NOTE|PRIVATE_BLOB/);
  const clean = {layer:"silver",name:"clean",columns:[["PRIVATE_DAY","VARCHAR"],["dv_value","DECIMAL(24,6)"],
    ["dv_source","VARCHAR"],["dv_row","BIGINT"],["dv_status","VARCHAR"]]};
  const summary = summarySQL(clean,{...plan.gold,measure:"dv_value",checked:true});
  assert.match(summary,/WHERE dv_status = 'accepted'/);
  assert.match(summary,/sum\(dv_amount\) AS total/);
  const gold = table([["PRIVATE_DAY","VARCHAR"],["total","DECIMAL(38,6)"],...results]);
  const board = bindPipelineDashboard(plan,gold);
  assert.equal(board.source,"gold.ride_report");
  assert.deepEqual(board.filters,[{source:board.source,column:"PRIVATE_DAY"}]);
  assert.deepEqual(board.widgets.map(w=>[w.measure,w.group]),[["total",null],["valid_count",null],["total","PRIVATE_DAY"]]);
  assert.match(dashboardSQL(gold,board.widgets[2]),/sum\(g\."total"\)[\s\S]*GROUP BY g\."PRIVATE_DAY"/);
  assert.doesNotMatch(JSON.stringify(board),/PRIVATE_AMOUNT|PRIVATE_ID|PRIVATE_ROW|request|createPipeline/);
  assert.equal(plan.dashboard.widgets[2].measure,"metric");
  assert.throws(()=>bindPipelineDashboard(plan,table([["PRIVATE_DAY","VARCHAR"],["total","VARCHAR"],...results])));
  assert.throws(()=>bindPipelineDashboard(plan,table([["PRIVATE_DAY","VARCHAR"],["average","DOUBLE"],...results])));
  assert.throws(()=>bindPipelineDashboard(plan,clean));
});

test("repeat checks preserve identifier spelling and fractional measures in Silver", () => {
  const packet = request();
  const checked = conversions => compile(packet,{silver:{dedup:pipeline.silver.dedup,conversions}});
  for (const type of ["number","integer","date","timestamp"])
    assert.throws(()=>checked([{field:"F1",type}]),/record key/);
  assert.throws(()=>checked([{field:"F3",type:"integer"}]),/checked measure/);
  for (const type of ["keep","text","trim"]) {
    const plan = checked([{field:"F1",type},{field:"F3",type:"number"}]);
    assert.equal(plan.conversions.get(plan.dedup.key),type);
    assert.equal(plan.conversions.get(plan.dedup.measure),"number");
  }
  assert.equal(checked([]).conversions.get("PRIVATE_AMOUNT"),"keep");
  const unchecked = compile(packet,{silver:{conversions:[{field:"F3",type:"integer"}]}});
  assert.equal(unchecked.conversions.get("PRIVATE_AMOUNT"),"integer");
});

test("count summaries use row_count and handle reserved group labels and date periods", () => {
  const input = {mode:"single",count:1,columns:[["total","VARCHAR"]]};
  const packet = createPipelineRequest(input,{...options,fields:[{name:"total",description:"Date of activity"}]});
  for (const period of ["day","month","year"]) {
    const plan = compile(packet,{
      silver:{conversions:[{field:"F1",type:"date"}],filter:{field:"F1",op:"present"}},
      gold:{operation:"count",group:"F1",period},
      dashboard:{title:"Records",widgets:[chart],filters:["group"]}
    }, input);
    assert.deepEqual(plan.filter,{name:"total",op:"present",value:""});
    assert.deepEqual(plan.gold,{operation:"count",measure:"",group:"total",period});
    const board = bindPipelineDashboard(plan,table([["group_value","DATE"],["row_count","BIGINT"]]));
    assert.equal(board.widgets[0].measure,"row_count");
    assert.equal(board.widgets[0].group,"group_value");
    assert.equal(board.filters[0].column,"group_value");
  }
});

test("non-additive calculations preserve their meaning at Gold grain", () => {
  const packet = request();
  for (const [op,column] of [["avg","average"],["min","minimum"],["max","maximum"]]) {
    const dashboard = {title:"Summary",widgets:[{...counter,op}]};
    const gold = {operation:op,measure:"F3"};
    const plan = compile(packet,{dashboard,gold});
    const board = bindPipelineDashboard(plan,table([[column,"DOUBLE"],...results]));
    assert.equal(board.widgets[0].measure,column);
    assert.equal(board.widgets[0].op,op);
    const grouped = {...gold,group:"F2"};
    const byDay = compile(packet,{dashboard:{...dashboard,widgets:[{...chart,op}]},gold:grouped});
    assert.equal(byDay.dashboard.widgets[0].op,op);
    assert.throws(()=>compile(packet,{dashboard:{title:"Summary",widgets:[counter]},gold:grouped}));
    if (op === "avg") assert.throws(()=>compile(packet,{dashboard,gold:grouped}),/average of averages/);
  }
});

test("an old request, different source, copied packet or dashboard-only reply cannot bind a pipeline", () => {
  const input = structuredClone(source);
  const packet = createPipelineRequest(input,options);
  const response = JSON.stringify(reply(packet));
  assert.throws(()=>compilePipelineProposal(response,request(),input),/different request/);
  assert.throws(()=>compilePipelineProposal(response,structuredClone(packet),input),/different request/);
  assert.throws(()=>compilePipelineProposal(response,packet,source),/different request/);
  const gold = table([["PRIVATE_AMOUNT","BIGINT"]]);
  const old = createRequest(gold,{...options,fields:[options.fields[2]]});
  assert.throws(()=>compileProposal(response,packet,gold));
  assert.throws(()=>compilePipelineProposal(JSON.stringify(old.example),old,input));
  input.mode = "inner";
  assert.throws(()=>compilePipelineProposal(response,packet,input),/different request/);
  input.mode = "append";
  input.columns[3][1] = "DATE";
  assert.throws(()=>compilePipelineProposal(response,packet,input),/different request/);
  input.columns[3][1] = "VARCHAR";
  input.columns[0][1] = "INTEGER";
  assert.throws(()=>compilePipelineProposal(response,packet,input),/different request/);
});

test("reject unapproved references, literal filters, unsafe rollups and unknown capabilities before execution", () => {
  const packet = request();
  const body = JSON.stringify(reply(packet));
  const secret = "PRIVATE_NOTE";
  const reject = raw => assert.throws(()=>compilePipelineProposal(raw,packet,source), e=>!e.message.includes(secret));
  const invalid = changes => reject(JSON.stringify(reply(packet,changes)));
  for (const raw of ["", body+body, body+" ".repeat(maxProposalBytes), body.replace(/^{/, '{"__proto__":{},'),
    JSON.stringify({...reply(packet),version:2}),JSON.stringify({...reply(packet),sql:secret})]) reject(raw);
  packet.fields.push({id:"F4",description:secret,type:"category"});
  for (const changes of [{source:"G1"},{source:secret},{path:secret},{replace:true},{join:{}},{silver:null},{gold:[]},
    {dashboard:{}},{dashboard:{...pipeline.dashboard,source:"G1"}}]) invalid(changes);
  for (const silver of [
    {sql:secret},{conversions:[{field:"F4",type:"trim"}]},{conversions:[{field:"F2",type:"new"}]},
    {conversions:[{field:"F1",type:"keep"},{field:"F1",type:"trim"}]},
    {conversions:[{field:"F1",type:"keep",as:secret}]},{filter:{field:"F1",op:"eq"}},
    {filter:{field:"F1",op:"blank",value:secret}},{filter:{field:secret,op:"present"}},
    {dedup:{key:"F1",measure:"F1"}},{dedup:{key:"F1",measure:"F2"}},{dedup:{key:"F1",measure:"F3",keep:"last"}}
  ]) invalid({silver});
  for (const changes of [{measure:secret},{operation:"count"},{operation:"median"},{group:"F4"},
    {group:null},{period:"month"},{period:"hour"},{sql:secret},{checked:false}])
    invalid({gold:{...pipeline.gold,...changes}});
  for (const changes of [{op:"count",measure:undefined},{op:"distinct"},{measure:"F3"},{group:"metric"},
    {group:"PRIVATE_DAY"},{measure:"group"},{sql:secret},{title:"<script>"},{kind:"table"}])
    invalid({dashboard:{title:"Bad chart",widgets:[{...chart,...changes}]}});
  invalid({gold:{operation:"count",group:"F2"}});
  invalid({dashboard:{...pipeline.dashboard,filters:["metric"]}});
});
