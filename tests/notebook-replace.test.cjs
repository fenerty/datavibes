const test=require("node:test");
const assert=require("node:assert/strict");
const {findInBook,replacements}=require("../src/notebook-replace.js");
const {excerpt}=require("../src/source-search.js");

const cell=(source,type="sql")=>({type,source});

test("find only reads cell sources, with literal case options and UTF-16 positions for snippets",()=>{
  const book={name:"Café.*",active:2,cells:[
    cell("SELECT 1\r\n-- İ🐝 Café.*"),
    cell("print('café.*')","python"),
    cell("Café.* and notes","text"),
    {...cell("SELECT 2"),result:"Café.*",parameters:{name:"Café.*"}}
  ]};
  const {matches,truncated}=findInBook(book,"café.*");
  assert.equal(truncated,false);
  assert.deepEqual(matches.map(({index,type})=>[index,type]),[[0,"sql"],[1,"python"],[2,"text"]]);
  const first=matches[0];
  assert.equal(first.cell,book.cells[0]);
  assert.deepEqual(first,{cell:book.cells[0],index:0,source:book.cells[0].source,type:"sql",start:17,end:23,line:2});
  assert.deepEqual(excerpt(first.source,first),{before:"-- İ🐝 ",match:"Café.*",after:""});
  assert.deepEqual(findInBook(book,"café.*",true).matches,[matches[1]]);
  assert.deepEqual(findInBook(book,"").matches,[]);
  assert.deepEqual(findInBook(book," Café.* ").matches,[]);
});

test("detects a real 201st hit even in another cell",()=>{
  const book={cells:[cell("x".repeat(199)),cell("x"),cell("y")]};
  assert.equal(findInBook(book,"x").truncated,false);
  book.cells[2].source="x";
  const {matches,truncated}=findInBook(book,"x");
  assert.equal(truncated,true);
  assert.equal(matches.length,200);
  assert.equal(matches.at(-1).index,1);
  assert.throws(()=>replacements(book,[...matches,matches[0]],""),/200/);
  assert.throws(()=>findInBook(book,"x".repeat(501)),/500/);
});

test("selected occurrences change once in notebook order, preserving raw line breaks and dollar signs",()=>{
  const book={cells:[cell("a\r\na\ra\n"),cell("a","text"),cell("🐝a","python")]};
  const original=structuredClone(book);
  const {matches}=findInBook(book,"a");
  const selected=Object.freeze([matches[4],matches[2],matches[0]]);
  const changes=replacements(book,selected,"$&$1a");
  assert.deepEqual(changes,[
    {cell:book.cells[0],before:"a\r\na\ra\n",after:"$&$1a\r\na\r$&$1a\n"},
    {cell:book.cells[2],before:"🐝a",after:"🐝$&$1a"}
  ]);
  assert.equal(changes[0].cell,book.cells[0]);
  assert.deepEqual(replacements(book,matches,"a"),[]);
  assert.deepEqual(replacements(book,[],"different"),[]);
  assert.deepEqual(book,original);
});

test("empty text deletes adjacent and multiline matches without touching other sources",()=>{
  const book={cells:[cell("🐝x🐝🐝\r\nx"),cell("x\r\nx\nx","text")]};
  const {matches}=findInBook(book,"🐝");
  assert.equal(replacements(book,matches,"")[0].after,"x\r\nx");
  const multi=findInBook(book,"x\r\nx").matches;
  assert.deepEqual(replacements(book,multi,""),[{cell:book.cells[1],before:"x\r\nx\nx",after:"\nx"}]);
});

test("changed cell identity, order, language or source invalidates a reviewed match",()=>{
  for (const change of [
    cells=>cells.reverse(),
    cells=>cells.pop(),
    cells=>cells[1]={...cells[1]},
    cells=>cells[1].type="text",
    cells=>cells[1].source+=" -- later"
  ]) {
    const book={cells:[cell("id"),cell("id")]};
    const {matches}=findInBook(book,"id");
    change(book.cells);
    const current=structuredClone(book);
    assert.throws(()=>replacements(book,matches,"new"),/changed/);
    assert.deepEqual(book,current);
  }
});

test("invalid ranges and overlaps cannot alter the source",()=>{
  const book={cells:[cell("abab")]};
  const {matches:[first,second]}=findInBook(book,"ab");
  for (const invalid of [first,{...second,start:1},{...second,end:5},{...second,start:2.5},
    {...second,start:-1},{...second,start:4}]) {
    assert.throws(()=>replacements(book,[first,invalid],"c"),/matches|match/);
  }
  assert.equal(replacements(book,[second,first],"c")[0].after,"cc");
  assert.equal(book.cells[0].source,"abab");
});

test("size and null checks fail the whole batch before a caller can apply a partial change",()=>{
  const book={cells:[cell("x"),cell("xx"+".".repeat(15996))]};
  const original=structuredClone(book);
  const {matches}=findInBook(book,"x");
  assert.equal(replacements(book,matches,"🐝")[1].after.length,16000);
  assert.throws(()=>replacements(book,matches,"xxx"),/Cell 2.*16,000/);
  assert.throws(()=>replacements(book,matches,"x\0"),/null/);
  assert.deepEqual(book,original);
});
