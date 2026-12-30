const test=require("node:test");
const assert=require("node:assert/strict");
const {jsonLinesReader}=require("../src/json-lines.js");

function reader() {
  const parse=jsonLinesReader(1024,{readAsArrayBuffer:chunk=>chunk});
  return data=>{
    const bytes=Buffer.from(data);
    return parse({name:"events.ndjson",size:bytes.length,slice:(a,b)=>bytes.subarray(a,b)});
  };
}

test("JSON Lines checks syntax, unique keys and physical line numbers without reporting values",()=>{
  const read=reader();
  for (const bad of ["", "   ", "null", "[]", "\ufeff{}", "{}{}", '{"x":01}', '{"x":.5}', '{"x":-1e}',
    '{"x":null,}', '{"x":[1,]}', '{"x":"\\z"}', '{"x":"\\ud800"}', '{"x":true false}', '{"x":Infinity}',
    '{"x":1,"\\u0078":2}', '{"x":{"y":1,"Y":2}}', '{"x":[{"y":0,"y":1}]}', '{"ID":false}',
    '{"":1}', '{"\\u0000":1}', JSON.stringify({["x".repeat(257)]:1})]) {
    assert.throws(()=>read('{"id":"PRIVATE"}\r\n'+bad+'\n'),
      error=>/events\.ndjson at line 2\b/.test(error.message) && !error.message.includes("PRIVATE"),bad);
  }
  for (const bad of ["","{}\n{}"]) assert.throws(()=>read(bad),/line 1\b.*at least one field/);
  assert.throws(()=>read(Buffer.concat([Buffer.from('{"id":1}\n{"id":"'),Buffer.of(0xc0,0x80)])),/line 2\b.*UTF-8/);
});

test("JSON Lines allows split UTF-8 and bounds depth, record bytes and sparse expansion across files",async()=>{
  const read=reader();
  const text="a".repeat(65529)+"🚲", nested=n=>"[".repeat(n)+"-0.10E-1"+"]".repeat(n);
  const data=read('{"x":"'+text+'"}\r\n{"x":'+nested(31)+'}');
  assert.deepEqual((await data.file.text()).trim().split("\n").map(row=>JSON.parse(row).c0),[text,nested(31)]);
  assert.throws(()=>read('{"x":'+nested(32)+'}'),/line 1\b.*32 levels/);
  read('{"x":"'+ "a".repeat(1024*1024-8)+'"}\r\n');
  assert.throws(()=>read('{"x":1}\n'+" ".repeat(1024*1024)+"{}"),/line 2\b.*1 MiB/);
  const wide=JSON.stringify(Object.fromEntries(Array.from({length:1024},(_,i)=>["x"+i,i])));
  assert.throws(()=>read(wide+'\n{"more":1}'),/line 2\b.*1024 fields/);
  read(wide+"\n"+"{}\n".repeat(3000));
  assert.throws(()=>read("{}\n".repeat(1000)+wide),/line 1001\b.*4 million/);
});
