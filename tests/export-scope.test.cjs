const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readExportSettings}=require("../src/dashboard-model.js");
const {layoutHistory}=require("../src/dashboard-history.js");
const {activeFilters}=require("../src/dashboard-layout.js");
const {remapExport,exportChangeNote}=require("../src/export-bindings.js");
const {scopeFor,sameScope,driverTargets,savedAnswers,buildSnapshot}=require("../src/export-queries.js");
const {serializeSnapshot}=require("../src/share-model.js");

const source="gold.orders";
const widgets=["Sales","By category","All sales","Count"].map((title,i)=>({
  source,title,kind:i===1?"bar":"counter",op:i===3?"count":"sum",measure:i===3?null:"total",
  group:i===1?"category":null,width:"half",color:"blue",limit:10,sort:"value"
}));
const board={widgets,filters:[{source,column:"category",targets:[0,1,3]}]};
const selection=widgets.map(({title},index)=>({title,index}));
const filter={source,column:"region",value:"PRIVATE_REGION",targets:[0,1]};
const settings=readExportSettings({title:"Sales",widgets:selection,driver:1,groups:["Toys"],
  driverTargets:[0],filters:[filter]},widgets);

test("only selected recipients keep a private filter or linked restriction",()=>{
  assert.deepEqual(scopeFor(board,selection.slice(1),[filter]),[{...filter,targets:[1]}]);
  assert.deepEqual(scopeFor(board,selection.slice(2),[filter]),[]);
  assert.ok(sameScope([filter],[{...filter,targets:[1,0]}]));
  assert.ok(!sameScope([filter],[{...filter,targets:[1]}]));
  assert.ok(!sameScope([filter],[{...filter,targets:undefined}]));
  assert.deepEqual(driverTargets(board,1,selection),[0,3]);
  assert.deepEqual(driverTargets(board,1,selection,settings),[0]);
  assert.deepEqual(driverTargets(board,1,selection.slice(1),settings),[]);
});

test("a page-specific driver cannot cross pages or alter previously approved links",()=>{
  const local=structuredClone(board);
  local.pages=["Details","Fixed"];
  local.filters=[{source,column:"category",page:0}];
  local.widgets[0].page=1;
  const current=()=>activeFilters(local,[{source,column:"category",value:"Toys"}]);
  assert.deepEqual(driverTargets(local,1,selection),[2,3]);
  assert.deepEqual(driverTargets(local,1,selection,settings),[0]);
  assert.deepEqual(scopeFor(local,selection,current())[0].targets,[1,2,3]);
  local.widgets[1].page=1;
  assert.deepEqual(driverTargets(local,1,selection),[]);
  assert.deepEqual(driverTargets(local,1,selection,settings),[0]);
  assert.deepEqual(scopeFor(local,selection.slice(0,2),current()),[]);
  assert.deepEqual(scopeFor(local,selection,settings.filters),[filter]);
  local.filters[0].page=1;
  assert.deepEqual(driverTargets(local,1,selection),[0]);
});

test("saved targets follow the original widget, never a copy or replacement",()=>{
  const original={...board,exportSettings:settings};
  const [sales,chart,all,count]=widgets;
  const next=remapExport(original,[count,all,{...sales},sales,chart]);
  assert.deepEqual(next.widgets.map(w=>w.index),[0,1,3,4]);
  assert.equal(next.driver,4);
  assert.deepEqual(next.driverTargets,[3]);
  assert.deepEqual(next.filters,[{...filter,targets:[3,4]}]);
  const remaining=remapExport(original,[{...sales},chart,all,count]);
  assert.equal(remaining.driver,null);
  assert.equal(remaining.driverTargets,undefined);
  assert.deepEqual(remaining.groups,[]);
  assert.deepEqual(remaining.filters,[{...filter,targets:[1]}]);
  assert.match(exportChangeNote(original,0),/all linked views/);
  assert.deepEqual(remapExport(original,[all,count]).filters,[]);
});

test("layout undo and redo preserve interactive scope, current results and only approved recipients",()=>{
  const original={...board,exportSettings:settings,pages:["Overview","Details"],page:0};
  const b=structuredClone(original),history=layoutHistory();
  const results=["categories","sales","chart","fixed","count"];
  const apply=action=>history.apply(b,results,action);
  const undo=()=>history.undo(b,results),redo=()=>history.redo(b,results);
  assert.equal(apply({type:"clone",index:0}),1);
  assert.equal(history.undoLabel,"Clone widget");
  assert.equal(apply({type:"clone",index:1}),2);
  assert.equal(b.widgets[2].title,"Sales copy 2");
  assert.equal(undo(),1);
  assert.deepEqual(b.widgets[1],{...widgets[0],title:"Sales copy"});
  assert.deepEqual(results,["categories","sales","sales","chart","fixed","count"]);
  assert.deepEqual(b.filters[0].targets,[0,1,2,4]);
  assert.deepEqual(b.exportSettings.widgets.map(w=>w.index),[0,2,3,4]);
  assert.equal(b.exportSettings.driver,2);
  assert.deepEqual(b.exportSettings.driverTargets,[0]);
  assert.deepEqual(b.exportSettings.filters[0].targets,[0,2]);

  assert.equal(apply({type:"move",index:1,to:4}),4);
  assert.deepEqual(results,["categories","sales","chart","fixed","count","sales"]);
  assert.deepEqual(b.exportSettings,settings);
  assert.equal(apply({type:"width",index:4,to:"full"}),4);
  assert.equal(b.widgets[0].width,"half");
  assert.equal(apply({type:"page",index:4,to:1}),4);
  assert.equal(b.page,1);
  assert.equal(b.widgets[4].page,1);
  const edited=structuredClone(b);
  assert.deepEqual([undo(),undo(),undo(),undo()],[4,4,1,0]);
  assert.deepEqual(b,original);
  assert.equal(history.redoLabel,"Clone widget");
  results[1]="fresh";
  assert.deepEqual([redo(),redo(),redo(),redo()],[1,4,4,4]);
  assert.deepEqual(b,edited);
  assert.deepEqual(results,["categories","fresh","chart","fixed","count","fresh"]);
  delete b.exportSettings;
  undo();undo();undo();undo();
  assert.equal(b.exportSettings,undefined);
  assert.equal(apply({type:"move",index:0,to:0}),undefined);
  assert.equal(history.redoLabel,"Clone widget");
  assert.equal(apply({type:"width",index:0,to:"third"}),0);
  assert.equal(redo(),undefined);
  assert.equal(history.redoLabel,"");
});

test("layout history bounds commands and clone names without manufacturing query results",()=>{
  const b=structuredClone(board),history=layoutHistory(),results=[];
  const apply=action=>history.apply(b,results,action);
  for (let i=0;i<40;i++) apply({type:"width",index:0,to:i%2?"full":"third"});
  for (let i=0;i<32;i++) assert.equal(history.undo(b,results),0);
  assert.equal(history.undo(b,results),undefined);
  assert.equal(history.undoLabel,"");
  assert.equal(b.widgets[0].width,"full");
  history.clear();
  assert.equal(history.redo(b,results),undefined);
  b.widgets[0].title="a".repeat(114)+"🚲";
  const clone=()=>apply({type:"clone",index:0});
  for (let i=4;i<16;i++) assert.equal(clone(),1);
  assert.equal(clone(),undefined);
  assert.equal(b.widgets[12].title,"a".repeat(114)+" copy");
  assert.equal(b.widgets[11].title,"a".repeat(113)+" copy 2");
  assert.equal(new Set(b.widgets.map(w=>w.title)).size,16);
  assert.ok(b.widgets.every(w=>w.title.length<=120));
  assert.equal(b.page,undefined);
  assert.deepEqual(results,[]);
});

test("saved scope is compiled per widget and only its results reach the snapshot",async()=>{
  const context={board,table:()=>({layer:"gold",name:"orders",columns:[
    ["region","VARCHAR"],["total","INTEGER"],["category","VARCHAR"]]})};
  const calls=[];
  const run=async queries=>new Map(queries.map(sql=>{
    calls.push(sql);
    const linked=sql.includes("= 'Toys'");
    const scoped=sql.includes("= 'PRIVATE_REGION'");
    const rows=sql.includes("GROUP BY")?[["Toys",45]]:[[linked?45:scoped?80:100]];
    return [sql,{rows,more:false}];
  }));
  const answers=await savedAnswers(context,settings,false,run);
  assert.deepEqual(answers.map(r=>r.sql.includes("PRIVATE_REGION")),[true,true,false,false]);
  const snapshot=await buildSnapshot(context,settings,answers,run);
  assert.deepEqual(snapshot.views.map(view=>view[0].rows),[[[80]],[[45]]]);
  assert.deepEqual(snapshot.views[0].map(w=>w.filtered),[true,true,false,false]);
  assert.deepEqual(snapshot.views[0].map(w=>w.linked),[true,false,false,false]);
  for (const i of [1,2,3]) assert.deepEqual(snapshot.views[0][i],snapshot.views[1][i]);
  assert.ok(calls.filter(sql=>sql.includes("= 'Toys'")).every(sql=>sql.includes("PRIVATE_REGION")));
  assert.doesNotMatch(serializeSnapshot(snapshot),/PRIVATE_REGION|gold\.orders|driverTargets|targets|region/);
  const changed={...settings,filters:[{...filter,targets:[1]}]};
  await assert.rejects(buildSnapshot(context,changed,answers,run),/Reload the dashboard/);
});

test("a linked label must be unique across the driver and recipients with different scopes",async()=>{
  const context={board,table:()=>({layer:"gold",name:"orders",columns:[
    ["region","VARCHAR"],["total","INTEGER"],["category","VARCHAR"]]})};
  const run=async queries=>new Map(queries.map(sql=>{
    const rows=sql.includes("GROUP BY")?[["Toys",45]]:[[45]];
    // A second native category looks the same as the visible driver's
    // label when another widget ignores the driver's region filter.
    if (sql.includes("GROUP BY") && sql.includes("= 'Toys'") && !sql.includes("PRIVATE_REGION"))
      rows.push(["Toys",17]);
    return [sql,{rows,more:false}];
  }));
  const changed={...settings,filters:[{...filter,targets:[1]}]};
  const answers=await savedAnswers(context,changed,false,run);
  await assert.rejects(buildSnapshot(context,changed,answers,run),/exact match/);
});
