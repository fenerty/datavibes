const test=require("node:test");
const assert=require("node:assert/strict");
const {captureSession,readSession,applyPosition}=require("../src/session-tabs.js");
const {maxDrafts,maxNotebooks,maxNotebookCells}=require("../src/workspace.js");

const documents={
  Query:[0,1,undefined].map(folder=>({folder,title:"PRIVATE_TITLE",sql:"SELECT 'PRIVATE_QUERY'"})),
  Notebook:[0,1].map(folder=>({folder,name:"PRIVATE_TITLE",cells:[
    {source:"PRIVATE_NOTE"},{source:"SELECT 'PRIVATE_SQL'",rows:["PRIVATE_ROW"]}
  ]})),
  Dashboard:[{name:"PRIVATE_TITLE",results:["PRIVATE_RESULT"]}]
};
const empty={tabs:[],queries:[],notebooks:[]};

test("checkpoint tabs match project order across duplicate names, scratch drafts and inactive books",()=>{
  const {Query,Notebook,Dashboard}=documents;
  const opened=[{type:"Notebook",item:Notebook[1]},{type:"Query",item:Query[1]},
    {type:"Dashboard",item:Dashboard[0]},{type:"Query",item:Query[2]},
    {type:"Query",item:Query[0]},{type:"Notebook",item:Notebook[0]},
    {type:"Dashboard",item:{name:"deleted"}}];
  const caret={selection:[4,4,"none"],top:70,left:23};
  const range={selection:[2,11,"backward"],top:112,left:212};
  const saved=captureSession(documents,opened,new WeakMap([[Query[1],caret],[Query[2],range]]),{
    offsets:new WeakMap([[Notebook[0],100],[Notebook[1],567]]),
    selections:new WeakMap([[Notebook[0].cells[0],caret],[Notebook[1].cells[1],range]])
  });
  assert.doesNotMatch(JSON.stringify(saved),/PRIVATE|deleted/);
  assert.deepEqual(saved.tabs,[["Notebook",1],["Query",1],["Dashboard",0],["Query",2],["Query",0],["Notebook",0]]);
  const loaded=structuredClone(documents);
  const restored=readSession(structuredClone(saved),loaded);
  restored.opened.forEach(({type,item},i)=>assert.equal(item,loaded[type][saved.tabs[i][1]]));
  assert.equal(restored.queries[0].item,loaded.Query[1]);
  assert.deepEqual(restored.queries.map(p=>p.position),[caret,range]);
  assert.equal(restored.notebooks[1].book,loaded.Notebook[1]);
  assert.deepEqual(restored.notebooks.map(n=>n.top),[100,567]);
  assert.equal(restored.notebooks[1].cells[0].item,loaded.Notebook[1].cells[1]);
  assert.deepEqual(restored.notebooks[1].cells[0].position,range);
});

test("bad ordinals, malformed ranges, duplicate references and oversized lists invalidate the whole tab record",()=>{
  const tab=["Query",1], position=[1,0,4,"forward",7,8], book=[0,40,[position]];
  const valid={tabs:[tab],queries:[position],notebooks:[book]};
  assert.ok(readSession(valid,documents));
  for (const invalid of [
    ...[[tab,tab],[["Folder",0]],[["__proto__",0]],[["Query",-1]],[["Notebook","1"]],
      [["Dashboard",1]],[[["Query"],0]],[["Query",0,1]],Array(1000000)].map(tabs=>({tabs})),
    ...[[position,position],[null],[[1,1,2,"backward",0]],[[0,4,2,"none",0,0]],
      [[3,0,0,"none",0,0]],[[1,0,99,"none",0,0]],[[1,0,0,"text",0,0]],
      [[1,0,0,"none",0,Infinity]],[[0,1.5,2,"none",0,0]]].map(queries=>({queries})),
    ...[[book,book],[[0,0,[position,position]]],[[0,-1,[]]],[[0,1000001,[]]],[[0,0,{}]],
      [[1,0,[[0,1,18,"forward",0,0]]]],[[2,0,[]]]].map(notebooks=>({notebooks}))
  ]) assert.equal(readSession({...valid,...invalid},documents),null);
  for (const value of [undefined,null,{},[],{tabs:[]}]) assert.equal(readSession(value,documents),null);
  assert.deepEqual(readSession({...empty,runOnOpen:true},documents),{opened:[],queries:[],notebooks:[]});
});

test("stale selections are clamped after an edit and scroll restoration never changes the text or takes focus",()=>{
  const query={sql:"ab"};
  const lists={Query:[query],Notebook:[],Dashboard:[]};
  const positions=new WeakMap([[query,{selection:[1,12,"backward"],top:11.75,left:-3}]]);
  const saved=captureSession(lists,[],positions,{});
  assert.deepEqual(saved.queries,[[0,1,2,"backward",0,12]]);
  const input={value:query.sql,setSelectionRange(...args){this.selection=args;}};
  applyPosition(input,readSession(saved,lists).queries[0].position);
  assert.deepEqual(input.selection,[1,2,"backward"]);
  assert.equal(input.scrollLeft,0);
  assert.equal(input.scrollTop,12);
  assert.equal(input.value,query.sql);
});

test("all tabs and positions at the project limits fit within the local checkpoint allowance",()=>{
  const source="x".repeat(16000);
  const lists={Query:Array.from({length:maxDrafts},()=>({sql:source})),
    Notebook:Array.from({length:maxNotebooks},()=>({cells:Array.from({length:maxNotebookCells},()=>({source}))})),
    Dashboard:Array.from({length:12},()=>({}))};
  const opened=Object.entries(lists).flatMap(([type,items])=>items.map(item=>({type,item})));
  const position={selection:[15000,16000,"backward"],left:1000000,top:1000000};
  const positions=new WeakMap(lists.Query.map(item=>[item,position]));
  const offsets=new WeakMap(lists.Notebook.map(book=>[book,1000000]));
  const selections=new WeakMap(lists.Notebook.flatMap(book=>book.cells.map(cell=>[cell,position])));
  const saved=captureSession(lists,opened,positions,{offsets,selections});
  assert.ok(Buffer.byteLength(JSON.stringify(saved))<160000);
  const restored=readSession(saved,lists);
  assert.equal(restored.opened.length,opened.length);
  assert.equal(restored.queries.length,maxDrafts);
  assert.equal(restored.notebooks.at(-1).cells.length,maxNotebookCells);
});
