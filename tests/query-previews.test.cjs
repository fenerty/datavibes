const {test}=require("node:test");
const assert=require("node:assert/strict");
const {queryPreviews}=require("../src/query-previews.js");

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
