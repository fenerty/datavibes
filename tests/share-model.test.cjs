"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {projectWidget, makeSnapshot, serializeSnapshot} = require("../src/share-model.js");
const {savedAnswers, buildSnapshot} = require("../src/export-queries.js");
const {exportChangeNote, remapExport} = require("../src/export-bindings.js");

const widget = {kind:"bar", width:"half", color:"teal", sort:"recent", limit:2,
  title:"PRIVATE_TITLE", source:"gold.private", group:"PRIVATE_FIELD", measure:"PRIVATE_METRIC"};
const answer = {rows:[["May","9007199254740993.123400"],["April",0],["PRIVATE_GROUP",55]],
  more:false, sql:"PRIVATE_QUERY", fields:["PRIVATE_FIELD","value"], depends:["gold.private"]};
const chart = () => projectWidget(widget, answer, "Monthly sales");
const total = value => projectWidget({...widget, kind:"counter", sort:"label"},
  {rows:[[value]], more:false}, "Total sales");
const details = {title:"Sales summary", created:"2026-05-31T12:34:56.123Z", filtered:true};
const single = () => ({...details, views:[[chart(), total(null)]], driver:null, choices:[]});
const linked = () => ({...details, views:[[total("45.00"),chart()], [total("15.00"),chart()],
  [total("30.00"),chart()]], driver:1, choices:[1,0]});

test("widget filters survive linked queries but publish only scope flags on included charts", async () => {
  const counter = {...widget,kind:"counter",op:"count",group:null,measure:null};
  const widgets = [
    {...counter,kind:"bar",group:"region",fixedFilter:{column:"private_field",value:["private_key",null]}},
    {...counter,fixedFilter:{column:"private_day",value:{from:"2037-02-01",to:"2037-02-28"}}},
    counter,
    {...counter,fixedFilter:{column:"region",value:"East"}}
  ];
  const settings = {title:"Orders",widgets:["Region","Month","Total","Other"].map((title,index)=>({title,index})),
    filters:[],driver:0,driverTargets:[1],groups:["West"]};
  const board = {widgets,exportSettings:settings};
  const context = {board,table:()=>({layer:"gold",name:"private",columns:[
    ["region","VARCHAR"],["private_field","VARCHAR"],["private_day","DATE"]]})};
  const run = async queries=>new Map(queries.map(sql=>{
    const month = sql.includes("private_day"), west = sql.includes("= 'West'");
    const rows = sql.includes("GROUP BY") ? [["West",5]] : [[month ? west ? 3 : 10 : 20]];
    return [sql,{rows,more:false}];
  }));
  const answers = await savedAnswers(context,settings,false,run);
  const once = {...settings,driver:null,groups:[],driverTargets:undefined};
  for (const copy of [once, settings]) {
    const snapshot = await buildSnapshot(context,copy,answers,run);
    assert.equal(snapshot.filtered,true);
    for (const view of snapshot.views) assert.deepEqual(view.map(w=>w.filtered),[true,true,false,true]);
    assert.deepEqual(snapshot.views.map(v=>v[1].rows[0][0]),copy.driver===null?[10]:[10,3]);
    assert.doesNotMatch(serializeSnapshot(snapshot),/private|2037-|East|fixedFilter|targets/i);
  }
  const plain = await buildSnapshot(context,{...once,widgets:[settings.widgets[2]]},answers,run);
  assert.equal(plain.filtered,false);
  assert.equal(plain.views[0][0].filtered,undefined);
  await assert.rejects(buildSnapshot(context,{...settings,driverTargets:[1,3]},answers,run),/conflicts/);
  await assert.rejects(buildSnapshot(context,once,answers,async queries=>{
    const results = await run(queries);
    for (const sql of queries) if (sql.includes("IS NULL")) results.delete(sql);
    return results;
  }),/exact match/);

  // Replacing the only linked target requires review and drops the old link.
  assert.match(exportChangeNote(board,1),/all linked views/);
  const next = widgets.with(1,{...counter});
  const remaining = remapExport(board,next);
  assert.deepEqual(remaining.widgets.map(w=>w.index),[0,2,3]);
  assert.equal(remaining.driver,null);
  await assert.rejects(buildSnapshot({...context,board:{widgets:next}},once,answers,run),/Reload/);
});

test("exports recheck parameter defaults for the overview, linked groups and generated queries", async () => {
  const dates = {min:"2037-02-01",max:"2037-02-28"};
  const dataset = {name:"recent",sql:"SELECT region FROM gold.private WHERE day BETWEEN :period.min AND :period.max",
    columns:[["region","VARCHAR"]],depends:["gold.private"],parameters:[{name:"period",type:"dateRange",initial:dates}]};
  const counter = {...widget,source:"dataset.recent",kind:"counter",op:"count",sort:"value",group:null,measure:null};
  const board = {datasets:[dataset],widgets:[{...counter,kind:"bar",group:"region"},counter,{...counter,source:widget.source}]};
  const context = {board,table:key=>key===counter.source?{...dataset,layer:"dataset"}:
    {layer:"gold",name:"private",columns:dataset.columns}};
  const settings = {title:"Region totals",widgets:["Region","Month","Overall"].map((title,index)=>({title,index})),
    filters:[],driver:0,groups:["West"]};
  const run = async plans=>new Map(plans.map(plan=>{
    if (typeof plan==="string") {
      assert.doesNotMatch(plan,/:period\./);
      return [plan,{rows:[[100]],more:false}];
    }
    assert.deepEqual(plan.parameters,[{name:"period",type:"dateRange",value:dates}]);
    assert.match(plan.sql,/:period\.min/);
    assert.doesNotMatch(plan.sql,/2037-/);
    const rows = plan.sql.includes("GROUP BY") ? [["West",5]] : [[plan.sql.includes("= 'West'") ? 5 : 10]];
    return [plan,{rows,more:false}];
  }));
  const answers = await savedAnswers(context,settings,false,run);
  const snapshot = await buildSnapshot(context,settings,answers,run);
  assert.equal(snapshot.filtered,true);
  for (const view of snapshot.views) assert.deepEqual(view.map(w=>w.filtered),[true,true,false]);
  assert.deepEqual(snapshot.views.map(v=>v[1].rows[0][0]),[10,5]);
  assert.doesNotMatch(serializeSnapshot(snapshot),/2037-|period|private|recent|parameters/);
  dates.max="2037-02-27";
  await assert.rejects(buildSnapshot(context,settings,answers,run),/Reload/);
});

test("publish visible marks in display order and preserve exact values without workspace fields", () => {
  const before = structuredClone(answer);
  const result = projectWidget(widget, answer, " Monthly sales ");
  assert.deepEqual(result, {kind:"bar", width:"half", color:"teal", title:"Monthly sales", order:"recent",
    rows:[["April",0], ["May","9007199254740993.123400"]], clipped:true});
  assert.doesNotMatch(JSON.stringify(result), /private/i);
  result.rows[0][0] = "Updated";
  assert.deepEqual(answer, before);
  for (const sort of ["label","value"]) {
    const rows = [[null,"-0.0000"],["",null]];
    const published = projectWidget({...widget, kind:"line", sort}, {rows, more:true}, "Trend");
    assert.deepEqual(published.rows, rows);
    assert.equal(published.clipped, true);
    assert.equal(published.order, sort);
  }
  assert.deepEqual(projectWidget(widget, {rows:[],more:false}, "Empty").rows, []);
  for (const value of [null, 0, 1.5, -1, "-0.00", "1e-8", "18446744073709551615"]) {
    assert.deepEqual(total(value).rows, [[value]]);
    assert.equal(total(value).clipped, false);
  }
});

test("reject detail tables, broken worker answers, invalid layouts, and unsafe values", () => {
  for (const changes of [{kind:"table"}, {kind:"chart"}, {width:"wide"}, {sort:"sql"}, {color:"#fff"},
    {limit:0}, {limit:101}, {limit:1.5}, {limit:"10"}])
    assert.throws(() => projectWidget({...widget,...changes}, answer, "Sales"));
  for (const reply of [null, undefined, {}, {more:false}, {rows:[]}, {rows:[],more:true},
    {...answer,error:"Failed"}, {...answer,more:0}, {...answer,rows:Array(201).fill(["A",1])},
    ...[null, [], [1], ["A",1,"PRIVATE"], [true,1], [123,1], [{},1], ["A",false], ["A",undefined]]
      .map(row => ({rows:[row],more:false}))])
    assert.throws(() => projectWidget(widget, reply, "Sales"));
  for (const reply of [{rows:[],more:false}, {rows:[[1],[2]],more:false}, {rows:[[1,2]],more:false}, {rows:[[1]],more:true}])
    assert.throws(() => projectWidget({...widget,kind:"counter"}, reply, "Sales"));
  for (const invalid of [true, 1n, [1], new Number(1), {toJSON:() => 42}, undefined, NaN, Infinity, -Infinity,
    "", " ", "NaN", "Infinity", "1e999", "123x", "0xFF", "123\n", "3,000", "PRIVATE"])
    assert.throws(() => total(invalid));
});

test("clone and deeply freeze approved answers without freezing or mutating the caller", () => {
  const input = linked();
  input.raw = "PRIVATE_DATA";
  input.views[0][0].source = "gold.private";
  input.views[0][0].rows[0].extra = "PRIVATE_ROW";
  input.views[1].toJSON = () => "PRIVATE_ARRAY";
  const snapshot = makeSnapshot(input);
  assert.deepEqual(snapshot, linked());
  assert.doesNotMatch(serializeSnapshot(input), /private/i);
  input.views[0][0].rows[0][0] = "777";
  input.choices.reverse();
  assert.deepEqual(snapshot, linked());
  for (const part of [snapshot, snapshot.views, snapshot.views[1], snapshot.views[1][0],
    snapshot.views[1][0].rows, snapshot.views[1][0].rows[0], snapshot.choices])
    assert.ok(Object.isFrozen(part));
  assert.throws(() => { snapshot.views[0][1].rows[0][0] = "Late edit"; }, TypeError);
});

test("linked views must point to distinct visible groups and keep a fixed driver and layout", () => {
  for (const change of [
    s => s.driver=null, s => s.driver=0, s => s.driver=2, s => s.driver="1",
    s => s.choices=[0], s => s.choices=[1,1], s => s.choices=[2,0], s => s.choices=[0,-1],
    s => s.choices=[0,0.5], s => s.choices=[0,"1"], s => s.views[1].pop(),
    s => s.views[1][1].rows[0][0]="June", s => s.views[2][1].rows.reverse(),
    s => s.views[2][1].rows[0][1]="0", s => s.views[2][1].clipped=false,
    s => s.views[1][0].title="Different", s => s.views[1][0].width="third",
    s => s.views[1][0].color="orange", s => s.views[1][0].order="value",
    s => s.views[1][0]={...s.views[1][0],kind:"line",rows:[["A",1]]}
  ]) {
    const snapshot = linked();
    change(snapshot);
    assert.throws(() => makeSnapshot(snapshot));
  }
  assert.throws(() => makeSnapshot({...single(),driver:0}));
  assert.throws(() => makeSnapshot({...single(),choices:[0]}));
  const valid = linked();
  valid.views[2][0].rows[0][0] = null;
  assert.deepEqual(makeSnapshot(valid), valid);
});

test("titles and timestamps are explicit, and serialization revalidates altered payloads", () => {
  for (const title of [undefined, null, "", "  ", "a\nb", "x".repeat(121)]) {
    assert.throws(() => projectWidget(widget, answer, title));
    assert.throws(() => serializeSnapshot({...single(),title}));
  }
  for (const created of ["2026-06-01", "2026-02-30T12:00:00Z", "2026-12-24T25:10:00Z", "today", new Date()])
    assert.throws(() => makeSnapshot({...single(),created}));
  for (const change of [
    s => s.filtered=1, s => s.views=[], s => s.views=[[]], s => s.views[0][0].rows[0].push("PRIVATE"),
    s => s.views[0][1].rows=[[NaN]], s => s.views[0][1].clipped=true, s => s.views[0][0].kind="table",
    s => s.views[0][0].color="other", s => s.views[0][0].clipped="yes"
  ]) {
    const edited = single();
    change(edited);
    assert.throws(() => serializeSnapshot(edited));
  }
});

test("enforce the view, widget and mark limits at the publication boundary", () => {
  const rows = Array.from({length:200}, (_, i) => ["Group "+i,i]);
  const driver = projectWidget({...widget,limit:100}, {rows,more:true}, "Groups");
  assert.equal(driver.rows.length, 100);
  assert.deepEqual(driver.rows[0], rows[99]);
  const view = [driver, ...Array(15).fill(total(1))];
  const max = {...details, driver:0, choices:[0,1,2,3,4,99], views:Array(7).fill(view)};
  assert.deepEqual(makeSnapshot(max), max);
  assert.throws(() => makeSnapshot({...max, choices:[...max.choices,6], views:Array(8).fill(view)}));
  assert.throws(() => makeSnapshot({...single(), views:[[...view,total(1)]]}));
  driver.rows.push(["Extra",100]);
  assert.throws(() => makeSnapshot(max));
});

test("escape HTML-sensitive characters while preserving every approved label as JSON", () => {
  const text = '</script><strong data-x="&">a\u2028b\u2029c</strong>';
  const input = {...single(),title:text};
  input.views[0][0].title = text;
  input.views[0][0].rows[0][0] = text;
  const json = serializeSnapshot(input);
  assert.doesNotMatch(json, /[<>&\u2028\u2029]/);
  assert.deepEqual(JSON.parse(json), input);
});

test("the 2 MiB limit applies to the final escaped UTF-8 payload", () => {
  const snapshot = single();
  const row = snapshot.views[0][0].rows[0];
  row[0] = "";
  const max = 2 * 1024 * 1024;
  const remaining = max - Buffer.byteLength(serializeSnapshot(snapshot));
  row[0] = "x".repeat(remaining);
  assert.equal(Buffer.byteLength(serializeSnapshot(snapshot)), max);
  for (const label of [row[0]+"x", "é".repeat(Math.floor(remaining/2)+1), "<".repeat(Math.floor(remaining/6)+1)]) {
    row[0] = label;
    assert.throws(() => makeSnapshot(snapshot), /2 MiB/);
  }
});
