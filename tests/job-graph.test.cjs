const {test}=require("node:test");
const assert=require("node:assert/strict");
const {taskLayers}=require("../src/job-graph.js");

test("Jobs lays out branches by output, even for reordered records with duplicate names",()=>{
  const a={name:"same",output:"bronze.a"},b={name:"same",output:"bronze.b"};
  const left={output:"silver.left",dependsOn:["bronze.a","bronze.a"]};
  const right={output:"silver.right",dependsOn:["bronze.b"]};
  const join={output:"gold.joined",dependsOn:["silver.left","silver.right","bronze.b"]};
  const check={name:"same",dependsOn:["gold.joined"]};
  const {layers,note}=taskLayers([check,left,join,a,right,b]);
  assert.equal(note,"");
  assert.deepEqual(layers.map(layer=>layer.map(item=>item.task)),[[a,b],[left,right],[join],[check]]);
  assert.deepEqual(layers[1][0].inputs.map(item=>item.task),[a]);
  assert.deepEqual(layers[2][0].inputs.map(item=>item.task),[left,right,b]);
});

test("Jobs keeps missing, truncated, ambiguous and circular inputs out of graph links",()=>{
  const tasks=[
    {output:"bronze.a"},{output:"bronze.a"},{name:"bronze.b"},{output:"bronze.c"},
    {dependsOn:["bronze.a","bronze.b","bronze.c"],moreDependencies:9}
  ];
  const {layers,note}=taskLayers(tasks);
  assert.ok(note);
  assert.deepEqual(layers[1][0].inputs.map(item=>item.task),[tasks[3]]);
  const cycle=taskLayers([
    {output:"silver.a",dependsOn:["silver.b"]},{output:"silver.b",dependsOn:["silver.a"]},
    {output:"gold.a",dependsOn:["silver.a"]},{output:"bronze.c"}
  ]);
  assert.match(cycle.note,/circular/i);
  assert.equal(cycle.layers.flat().length,4);
  assert.ok(cycle.layers.flat().every(item=>!item.inputs.length));
});

test("Jobs bounds graph layout before processing oversized plans",()=>{
  const plan=Array.from({length:200},(_,i)=>({
    output:"silver.t"+i,dependsOn:i?["silver.t"+(i-1)]:[]
  }));
  assert.equal(taskLayers(plan).layers.length,200);
  assert.deepEqual(taskLayers([...plan,{}]).layers,[]);
});
