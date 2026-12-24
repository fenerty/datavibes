const test = require("node:test");
const assert = require("node:assert/strict");
const {createRequest, compileProposal, fieldType, maxProposalBytes} = require("../src/agent-model.js");
const {dashboardSQL} = require("../src/dashboard-sql.js");

const table = {
  layer:"gold", name:"private_gold",
  columns:[["PRIVATE_ID","VARCHAR"],["PRIVATE_DAY","DATE"],['PRIVATE_"MI',"DECIMAL(24,6)"],
    ["PRIVATE_OTHER","STRUCT(PRIVATE_KEY INTEGER)"],["PRIVATE_ALIAS","VARCHAR"]],
  sql:"PRIVATE_SQL", depends:["silver.PRIVATE_SOURCE"], rows:[["PRIVATE_ROW"]]
};
const options = {
  goal:" Compare rides by day. ", oneRow:" An accepted ride ",
  fields:[
    {name:"PRIVATE_DAY",description:" Day ",unit:" "},
    {name:'PRIVATE_"MI',description:" Distance ",unit:" mi ",extra:"PRIVATE_FIELD"},
    {name:"PRIVATE_ALIAS",description:"Route"}
  ],
  path:"PRIVATE_PATH", filters:["PRIVATE_FILTER"], draft:"PRIVATE_DRAFT"
};
const counter = {kind:"counter", op:"sum", measure:"F2", title:"Distance"};
const count = {kind:"counter", op:"count", title:"Rides"};
const line = {kind:"line", op:"avg", measure:"F2", group:"F1", title:"Miles per ride"};
const bar = {kind:"bar", op:"distinct", measure:"F3", group:"F1", title:"Routes per day"};
const proposal = (packet, fields = {}) => ({
  version:1, request:packet.request,
  createDashboard:{title:"Cycling",source:"G1", widgets:[counter,count,line,bar], ...fields}
});
const compile = (packet, design) => compileProposal(JSON.stringify(proposal(packet,design)),packet,table);

test("the packet contains approved descriptions and opaque IDs, without any catalog or project data", () => {
  const packet = createRequest(table,options);
  assert.doesNotMatch(JSON.stringify(packet), /private_|\b(?:DECIMAL|VARCHAR|STRUCT)\b/i);
  assert.deepEqual(Object.keys(packet).sort(),
    ["example","fields","goal","instructions","oneRow","request","source","version"]);
  assert.equal(packet.version,1);
  assert.equal(packet.source,"G1");
  assert.match(packet.request,/^[0-9a-f-]{36}$/);
  assert.notEqual(packet.request,createRequest(table,options).request);
  assert.equal(packet.goal,"Compare rides by day.");
  assert.equal(packet.oneRow,"An accepted ride");
  assert.deepEqual(packet.fields,[
    {id:"F1",type:"date",description:"Day"},
    {id:"F2",type:"number",description:"Distance",unit:"mi"},
    {id:"F3",type:"category",description:"Route"}
  ]);
  const board = compileProposal(JSON.stringify(packet.example),packet,table);
  assert.equal(board.widgets[0].measure,null);
  assert.equal(board.widgets[1].group,"PRIVATE_DAY");
  assert.doesNotMatch(JSON.stringify(board),new RegExp(packet.request+"|PRIVATE_ID|PRIVATE_ROW|PRIVATE_SQL"));
});

test("request input bounds enforce a single Gold view, supported types and explicit human descriptions", () => {
  for (const type of ["INTEGER","UHUGEINT","DOUBLE","DECIMAL(12, 2)"]) assert.equal(fieldType(type),"number");
  for (const type of ["DATE","TIMESTAMP","TIMESTAMP_NS","TIMESTAMP WITH TIME ZONE"]) assert.equal(fieldType(type),"date");
  for (const type of ["BOOLEAN","VARCHAR"]) assert.equal(fieldType(type),"category");
  for (const type of ["DATE[]","BLOB","VARCHAR[]","STRUCT(private INT)","UNION(a INT, b INT)",null,{},undefined])
    assert.equal(fieldType(type),null);
  assert.throws(()=>createRequest({...table,layer:"silver"},options));
  const [first] = options.fields;
  for (const changes of [
    {goal:" "},{goal:"x".repeat(501)},{oneRow:""},{oneRow:"x".repeat(181)},{fields:[]},
    {fields:[first,first]},{fields:Array(33).fill(first)},{fields:[null]}
  ]) assert.throws(()=>createRequest(table,{...options,...changes}));
  for (const changes of [
    {description:" "},{description:"x".repeat(121)},{description:"\0"},{unit:"x".repeat(33)},
    {unit:null},{name:"PRIVATE_OTHER"},{name:"MISSING"}
  ]) assert.throws(()=>createRequest(table,{...options,fields:[{...first,...changes}]}));
});

test("valid proposals become standard editable dashboards with local column references and no hidden defaults", () => {
  const packet = createRequest(table,options);
  const design = proposal(packet,{filters:["F1","F3"]});
  const body = JSON.stringify(design);
  const board = compileProposal(body,packet,table);
  const fence = "\x60\x60\x60";
  assert.deepEqual(compileProposal(" "+fence+"json\r\n"+body+"\r\n"+fence+"\n",packet,table),board);
  assert.equal(board.name,"Cycling");
  assert.equal(board.source,"gold.private_gold");
  assert.deepEqual(board.filters,["PRIVATE_DAY","PRIVATE_ALIAS"].map(column=>({source:board.source,column})));
  assert.deepEqual(board.widgets.map(w=>[w.kind,w.op,w.measure,w.group,w.width,w.sort]),[
    ["counter","sum",'PRIVATE_"MI',null,"half","label"],
    ["counter","count",null,null,"half","label"],
    ["line","avg",'PRIVATE_"MI',"PRIVATE_DAY","half","recent"],
    ["bar","distinct","PRIVATE_ALIAS","PRIVATE_DAY","half","value"]
  ]);
  const sql = board.widgets.map(w=>dashboardSQL(table,w));
  assert.match(sql[0],/sum\(g\."PRIVATE_""MI"\)/);
  assert.match(sql[1],/count\(\*\)/);
  assert.match(sql[2],/GROUP BY g\."PRIVATE_DAY"/);
  assert.doesNotMatch(sql.join("\n"),/PRIVATE_ID|PRIVATE_OTHER/);
  assert.equal(board.exportSettings,undefined);
  const custom = {...line,color:"teal",limit:100,width:"full",sort:"label"};
  const styled = compile(packet,{widgets:[counter,count,counter,custom]});
  assert.deepEqual(styled.widgets.map(w=>w.width),["third","third","third","full"]);
  assert.equal(styled.widgets[3].color,"teal");
  assert.equal(styled.widgets[3].limit,100);
  assert.equal(styled.widgets[3].sort,"label");
});

test("a copied, edited, stale or mismatched request cannot authorize a different field", () => {
  const source = structuredClone(table);
  const packet = createRequest(source,options);
  const input = JSON.stringify(proposal(packet));
  assert.throws(()=>compileProposal(input,structuredClone(packet),source),/request/);
  assert.throws(()=>compileProposal(input,createRequest(source,options),source),/request/);
  assert.throws(()=>compileProposal(input,packet,structuredClone(source)),/request/);
  packet.fields.push({id:"F4",description:"PRIVATE_ID",type:"number"});
  const bad = proposal(packet,{widgets:[{...counter,measure:"F4"}]});
  assert.throws(()=>compileProposal(JSON.stringify(bad),packet,source),/field ID/);
  source.columns[2][1] = "INTEGER";
  assert.throws(()=>compileProposal(input,packet,source),/request/);
});

test("the JSON boundary rejects nested structures, multiple documents, markup, extra capabilities and bad references", () => {
  const packet = createRequest(table,options);
  const valid = proposal(packet);
  const body = JSON.stringify(valid);
  const hostile = "PRIVATE_MARKER";
  function reject(input) {
    assert.throws(()=>compileProposal(input,packet,table),e=>e instanceof Error && !e.message.includes(hostile));
  }
  for (const raw of [null,"null","[]","{}","",body+body,hostile+body,body+hostile,
    "[".repeat(5000)+"]".repeat(5000),body.replace(/^\{/,'{"__proto__":{},'),
    body+" ".repeat(maxProposalBytes),"\u3000".repeat(12000)+body]) reject(raw);
  assert.equal(compileProposal(body.padEnd(maxProposalBytes," "),packet,table).name,"Cycling");
  for (const changes of [
    {version:2},{request:hostile},{source:hostile},{sql:hostile},{saveProject:true},
    {createDashboard:null},{createDashboard:[valid.createDashboard]}
  ]) reject(JSON.stringify({...valid,...changes}));
  const invalid = design=>reject(JSON.stringify(proposal(packet,design)));
  for (const design of [
    {source:"gold.private_gold"},{source:"G2"},{title:""},{title:"a".repeat(81)},{widgets:[]},
    {widgets:Array(17).fill(count)},{filters:["F1","F1"]},{filters:["F1","F2","F3","F4","F5"]},
    {filters:[{}]},{filters:null},{filters:[hostile]},{exportSettings:{}},{replace:true}
  ]) invalid(design);
  for (const changes of [
    {kind:"table"},{kind:"script"},{group:null},{op:"median"},{measure:"PRIVATE_ID"},
    {measure:"F1"},{measure:["F2"]},{measure:null},{op:"count"},{color:"green"},{sort:"SQL"},
    {limit:0},{limit:101},{limit:1.2},{limit:"10"},{width:"100%"},{sql:hostile},
    {title:hostile+"<script>"},{title:"https://example.test"},{title:"C:\\data"},{title:"SELECT * FROM x"},
    {title:"x".repeat(121)},{title:["alias"]},{constructor:hostile}
  ]) invalid({widgets:[{...counter,...changes}]});
  for (const changes of [{group:undefined},{group:"F99"},{group:"PRIVATE_DAY"},{measure:undefined}])
    invalid({widgets:[{...bar,...changes}]});
});
