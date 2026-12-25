const test=require("node:test");
const assert=require("node:assert/strict");
const {suggestions}=require("../src/completion.js");

const rides={layer:"silver",name:"rides",columns:[["id","VARCHAR"],["ride date","DATE"],['route "id"',"VARCHAR"]]};
const totals={layer:"gold",name:"totals",columns:[["id","VARCHAR"],["amount","DECIMAL(12,2)"]]};
function complete(before,after="",manual=false,catalog=[rides,totals]) {
  return suggestions(before+after,before.length,catalog,manual)?.items || [];
}
const insertions=items=>items.map(i=>i.insert);

test("SQL completion offers local layers and fields including aliases to the right of the caret",()=>{
  assert.deepEqual(insertions(complete("SELECT * FROM ")),['silver."rides"','gold."totals"']);
  assert.deepEqual(insertions(complete("FROM SiLvEr.")),['"rides"']);
  assert.deepEqual(insertions(complete("JOIN to")),['gold."totals"']);
  assert.deepEqual(insertions(complete("SELECT r.",' FROM "silver"."rides" AS R')),
    ['"id"','"ride date"','"route ""id"""']);
  assert.deepEqual(insertions(complete('SELECT "a""b".ro',' FROM silver.rides "a""b"')),['"route ""id"""']);
  assert.deepEqual(insertions(complete("SELECT * FROM silver.rides r WHERE r.ri")),['"ride date"']);
  assert.deepEqual(insertions(complete("SELECT id"," FROM silver.rides r LEFT JOIN gold.totals t ON ...",true)),
    ['"r"."id"','"t"."id"']);
  assert.deepEqual(insertions(complete("SELECT * FROM silver.rides WHERE amt")),[]);
  assert.deepEqual(complete("SELECT am"," FROM gold.totals")[0],
    {kind:"field",label:"amount",info:"DECIMAL(12,2)",insert:'"amount"'});
});

test("comments, quoted strings, parameter names and unrelated statements do not supply suggestions",()=>{
  for (const start of ["-- r.","/* /* inner */ r.","SELECT 'it''s r.","SELECT $$r.","SELECT $tag$r.",
    "SELECT E'it\\'s r.","SELECT :am",'SELECT "am']) {
    assert.deepEqual(complete(start,"",true),[]);
  }
  assert.deepEqual(complete("SELECT 'am","' FROM gold.totals",true),[]);
  assert.deepEqual(complete("-- am","\nSELECT 1",true),[]);
  assert.deepEqual(complete("SELECT x."," /* FROM gold.totals x */ FROM silver.rides s"),[]);
  assert.deepEqual(complete("SELECT 'from gold.totals x' AS note, x."),[]);
  assert.deepEqual(complete("SELECT * FROM gold.totals x;\nSELECT x."),[]);
  assert.deepEqual(complete("SELECT x.","; SELECT * FROM gold.totals x"),[]);
  assert.deepEqual(insertions(complete("SELECT ';', t.am"," FROM gold.totals t")),['"amount"']);
});

test("SQL suggestions replace a complete word, bound menu size, and respect the current catalog",()=>{
  const {start,end,items}=suggestions("SELECT coux",10,[]);
  assert.equal(start,7);
  assert.equal(end,11);
  assert.equal(items[0].insert,"COUNT()");
  assert.equal(complete("SE","",false,[])[0].insert,"SELECT");
  assert.deepEqual(complete("SELECT","",false,[]),[]);
  assert.deepEqual(complete("SELECT r."," FROM silver.rides r",true,[]),[]);
  const columns=Array.from({length:1000},(_,n)=>["field_"+n,"INT"]);
  assert.equal(complete("SELECT r."," FROM silver.rides r",true,[{...rides,columns}]).length,40);
  assert.equal(complete("SELECT r.field_999"," FROM silver.rides r",true,[{...rides,columns}])[0].label,"field_999");
});
