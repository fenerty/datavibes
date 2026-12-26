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
test("invalid cells or a different kernel fail before adding any document",()=>{
  const doc={nbformat:4,metadata:{language_info:{name:"sql"}},cells:[code("SELECT 1")]};
  assert.throws(()=>read({...doc,nbformat:3}),/version 4/);
  assert.throws(()=>read({...doc,cells:Array(101).fill(code(""))}),/100 cells/);
  assert.throws(()=>read({...doc,metadata:{kernelspec:{language:"python"}}}),/SQL notebook/);
  for(const item of [null,code(false),code([{}]),code("x\0"),code("x".repeat(16001)),code("%python\npass"),{cell_type:"raw",source:""}])
    assert.throws(()=>read({...doc,cells:[...doc.cells,item]}),/Cell 2/);
  assert.throws(()=>readNotebookSource("x".repeat(2000001),"Big.ipynb"),/2 MB/);
  assert.throws(()=>write(Array(70).fill({type:"text",source:"✨".repeat(16000)})),/2 MB/);
});
