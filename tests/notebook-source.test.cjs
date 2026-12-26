const test=require("node:test");
const assert=require("node:assert/strict");
const {readNotebookSource,writeNotebookSource}=require("../src/notebook-source.js");

const write=cells=>writeNotebookSource({cells});
const read=value=>readNotebookSource(JSON.stringify(value),"Review.ipynb");
const code=source=>({cell_type:"code",source});
test("notebook exchange round trips only SQL and Markdown source",()=>{
  const cells=[{type:"text",source:"# Test\n- <img>"},{type:"text",source:"Second note"},
    {type:"sql",source:"SELECT :amount\n"},{type:"sql",source:"SELECT '003'"}];
  const saved=writeNotebookSource({name:"PRIVATE_NAME",cells:cells.map(c=>({...c,results:"PRIVATE_RESULTS",
    id:"PRIVATE_ID",viz:{field:"PRIVATE_LABEL"}})),parameters:[{name:"PRIVATE_PARAMETER"}]});
  assert.doesNotMatch(saved,/PRIVATE/);
  const parsed=JSON.parse(saved);
  assert.equal(parsed.nbformat,4);
  parsed.cells[0].attachments={file:"PRIVATE_FILE"};
  Object.assign(parsed.cells[2],{outputs:[{data:"PRIVATE_ROW"}],metadata:{runOnOpen:true}});
  parsed.cells[3].source=["SELECT ","'003'"];
  assert.deepEqual(read(parsed),{name:"Review",cells,active:0});
  assert.equal(read({nbformat:4,cells:[code("%sql\r\nSELECT 1")]}).cells[0].source,"SELECT 1");
});
test("mixed notebook exchange preserves source and cell languages while dropping execution state",()=>{
  const cells=[
    {type:"text",source:"## Rides\n%python"},
    {type:"sql",source:"SELECT '003' AS zone\n"},
    {type:"python",source:"from decimal import Decimal\nfare = Decimal('100.25')"},
    {type:"python",source:"%%sql\nunfinished Python edit"},
    {type:"sql",source:"SELECT * FROM python.result"}
  ];
  const json=write(cells.map(c=>({...c,execution_count:17,outputs:["PRIVATE_ROWS"],
    metadata:{trusted:true},interpreter:"PRIVATE_PATH",sql_rows:["PRIVATE_DATA"]})));
  assert.doesNotMatch(json,/PRIVATE|trusted/);
  const doc=JSON.parse(json);
  assert.equal(doc.metadata.language_info.name,"python");
  assert.equal(doc.cells[1].source,"%%sql\n"+cells[1].source);
  assert.equal(doc.cells[2].source,cells[2].source);
  assert.equal(doc.cells[3].source,"%%python\n"+cells[3].source);
  for(const cell of doc.cells.slice(1)){
    assert.deepEqual(cell.outputs,[]);
    assert.equal(cell.execution_count,null);
  }
  doc.metadata.kernelspec={name:"PRIVATE_KERNEL",argv:["PRIVATE_COMMAND"]};
  Object.assign(doc.cells[2],{metadata:{trusted:true},execution_count:99,
    outputs:[{data:{"text/html":"<script>PRIVATE_OUTPUT</script>"}}]});
  assert.deepEqual(read(doc),{name:"Review",active:0,cells});
  const imported=read({nbformat:4,metadata:{kernelspec:{language:"Python"}},
    cells:[code(["x = 1\r\n","x + 2"]),code("%sql\r\nSELECT 91")]});
  assert.deepEqual(imported.cells,[{type:"python",source:"x = 1\nx + 2"},{type:"sql",source:"SELECT 91"}]);
  assert.deepEqual(read({nbformat:4,cells:[code("%python\npass")]}).cells,[{type:"python",source:"pass"}]);
});

test("language markers do not consume the source limit or opt into unrelated native commands",()=>{
  const cells=[{type:"python",source:"%"+"x".repeat(15999)},{type:"sql",source:"x".repeat(16000)}];
  assert.deepEqual(read(JSON.parse(write(cells))).cells,cells);
  const doc={nbformat:4,metadata:{language_info:{name:"python"}}};
  for(const source of ["%%sql\n"+"x".repeat(16001),"%%python\n"+"x".repeat(16001),
    "%sh\nls","%%javascript\nalert(1)","%pip install examples","x\0y"])
    assert.throws(()=>read({...doc,cells:[code(source)]}),/Cell 1/);
  assert.throws(()=>read({...doc,cells:[{cell_type:"markdown",source:"x".repeat(16001)}]}),/Cell 1/);
});

test("invalid cells or a different kernel fail before adding any document",()=>{
  const doc={nbformat:4,metadata:{language_info:{name:"sql"}},cells:[code("SELECT 1")]};
  assert.throws(()=>read({...doc,nbformat:3}),/version 4/);
  assert.throws(()=>read({...doc,cells:Array(101).fill(code(""))}),/100 cells/);
  assert.throws(()=>read({...doc,metadata:{kernelspec:{language:"scala"}}}),/SQL or Python/);
  for(const item of [null,code(false),code([{}]),code("x\0"),code("x".repeat(16001)),code("%scala\npass"),{cell_type:"raw",source:""}])
    assert.throws(()=>read({...doc,cells:[...doc.cells,item]}),/Cell 2/);
  assert.throws(()=>readNotebookSource("x".repeat(2000001),"Big.ipynb"),/2 MB/);
  assert.throws(()=>write(Array(70).fill({type:"text",source:"✨".repeat(16000)})),/2 MB/);
});
