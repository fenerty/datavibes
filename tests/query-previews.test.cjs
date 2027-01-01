const {test}=require("node:test");
const assert=require("node:assert/strict");
const {queryPreviews}=require("../src/query-previews.js");
const {queryHistory}=require("../src/query-undo.js");

test("query text limits include redo and evict the least recently used tab",()=>{
  const history=queryHistory(),tabs=Array.from({length:5},()=>({}));
  for (const draft of tabs.slice(0,4)) for (let i=0;i<40;i++) history.push(draft,{i});
  for (let i=39;i>=8;i--) assert.equal(history.move(tabs[0],{i:i+1},false).i,i);
  assert.equal(history.move(tabs[0],{},false),undefined);
  history.push(tabs[4],{i:100});
  assert.equal(history.move(tabs[1],{},false),undefined);
  assert.equal(history.move(tabs[0],{},true).i,9);
  assert.equal(history.move(tabs[2],{},false).i,39);
  history.clear();
  assert.equal(history.move(tabs[0],{},true),undefined);
  assert.equal(history.move(tabs[4],{},false),undefined);
});

test("aggregate preview bounds include background statements and avoid collateral eviction",()=>{
  const cache=queryPreviews(),a={},b={},c={},d={};
  const item=text=>({data:{fields:["a"],rows:[[text]]}});
  const small={items:[item("A")]};
  cache.put(a,small);
  const large=item("x".repeat(1000000));
  cache.put(b,{items:[large,large]});
  assert.ok(cache.take(b).evicted);
  assert.equal(cache.take(a).found,small);
  const table={data:{fields:Array(150).fill("a"),rows:Array(200).fill([])}};
  cache.put(a,{items:[table]});
  cache.put(b,{items:[table]});
  assert.ok(cache.take(a).evicted);
  cache.put(a,small);
  cache.put(c,small);
  cache.take(a);
  cache.put(d,small);
  assert.ok(cache.take(b).found);
  cache.forget(c);
  assert.deepEqual(cache.take(c),{found:undefined,evicted:false});
});
