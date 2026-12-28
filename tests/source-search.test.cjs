const test=require("node:test");
const assert=require("node:assert/strict");
const {sourceMatches,excerpt}=require("../src/source-search.js");

test("terms are literal, untrimmed and non-overlapping",()=>{
  for (const term of ["(a+)+$","[.*?]","a|b","^x{1,2}","\\d+","\\","'--'","  "]) {
    const text="aaaaab 7x"+term;
    assert.deepEqual([...sourceMatches(text,term)],[{start:9,end:9+term.length,line:1}]);
  }
  assert.deepEqual([...sourceMatches("aaaaa","aa")],[{start:0,end:2,line:1},{start:2,end:4,line:1}]);
  assert.deepEqual([...sourceMatches("SELECT 1","")],[]);
  assert.deepEqual([...sourceMatches("","anything")],[]);
});

test("Unicode case matching keeps the original UTF-16 offsets for selection and replacement",()=>{
  // Lowercasing İ would add a code unit before both hits.
  const text="İ🐝 Café\ncafé";
  const second={start:9,end:13,line:2};
  assert.deepEqual([...sourceMatches(text,"café")],[{start:4,end:8,line:1},second]);
  assert.deepEqual([...sourceMatches(text,"café",{caseSensitive:true})],[second]);
  assert.deepEqual([...sourceMatches("a𐐀b","𐐨")],[{start:1,end:3,line:1}]);
  assert.deepEqual([...sourceMatches("𐐀".repeat(250),"𐐨".repeat(250))],[{start:0,end:500,line:1}]);
  assert.deepEqual([...sourceMatches("🐝","\ud83d")],[]);
});

test("a hit starts on its first line and contributes its own breaks to the next hit",()=>{
  const text="a\r\nba\r\nb\n\ra\r\nb";
  const hits=[...sourceMatches(text,"a\r\nb")];
  assert.deepEqual(hits,[{start:0,end:4,line:1},{start:4,end:8,line:2},{start:10,end:14,line:5}]);
  assert.deepEqual(excerpt(text,hits[0]),{before:"",match:"a↵b",after:"a"});
  assert.deepEqual([...sourceMatches("one\r\ntwo\rthree\nfour","\n")],
    [{start:4,end:5,line:1},{start:14,end:15,line:3}]);
});

test("context keeps actual source casing and punctuation without adjacent lines",()=>{
  const text="hidden\r\n  SELECT <b>Miles</b> FROM rides\nhidden";
  const [hit]=sourceMatches(text,"miles");
  assert.deepEqual(excerpt(text,hit),{before:"  SELECT <b>",match:"Miles",after:"</b> FROM rides"});
  const exact="a".repeat(48);
  assert.deepEqual(excerpt(exact+"!"+exact,{start:48,end:49}),{before:exact,match:"!",after:exact});
});

test("large sources and long matches stay bounded without splitting emoji",()=>{
  const a="a".repeat(47);
  const term="b".repeat(95)+"🐝";
  const text="x".repeat(8000)+"🐝"+a+term+a+"🐝"+"x".repeat(7000);
  const [hit]=sourceMatches(text,term);
  assert.equal(text.slice(hit.start,hit.end),term);
  assert.deepEqual(excerpt(text,hit),{before:"…"+a,match:"b".repeat(95)+"…",after:a+"…"});
  const many=[...sourceMatches("x\n".repeat(8000),"x")];
  assert.deepEqual(many.at(-1),{start:15998,end:15999,line:8000});
});
