const test=require("node:test");
const assert=require("node:assert/strict");
const {suggestions}=require("../src/completion.js");
const {expandSnippet}=require("../src/snippet-insert.js");

const rides={layer:"silver",name:"rides",columns:[["id","VARCHAR"],["ride date","DATE"],['route "id"',"VARCHAR"]]};
const totals={layer:"gold",name:"totals",columns:[["id","VARCHAR"],["amount","DECIMAL(12,2)"]]};
function complete(before,after="",manual=false,catalog=[rides,totals]) {
  return suggestions(before+after,before.length,catalog,manual)?.items || [];
}
const insertions=items=>items.map(i=>i.insert);

test("snippet defaults have independent UTF-16 ranges, including empty and repeated stops",()=>{
  assert.deepEqual(expandSnippet("🚲${2:km}/${1:id}${1} = ${0:100}"),{
    text:"🚲km/id = 100",
    slots:[{number:2,start:2,end:4},{number:1,start:5,end:7},
      {number:1,start:7,end:7},{number:0,start:10,end:13}]
  });
  assert.deepEqual(expandSnippet("${0}${1}"),{
    text:"",slots:[{number:0,start:0,end:0},{number:1,start:0,end:0}]
  });
});

test("only numeric braces expand and SQL text stays literal",()=>{
  const literal="$1, :id, ${name}, ${1+2}, ${-3}, ${1:${2:x}}, ${9007199254740993}, ${4:open";
  assert.deepEqual(expandSnippet(literal),{text:literal,slots:[]});
  assert.equal(expandSnippet("SELECT ${10:'$&'}::TEXT, ${2::name}").text,"SELECT '$&'::TEXT, :name");
});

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

test("a schema that needs quotes completes safely without changing column qualifiers",()=>{
  const table={...rides,layer:"default",kind:"view"};
  for (const before of ["SELECT * FROM default.","SELECT * FROM DEFAULT.ri","SELECT * FROM silver.rides JOIN default."]) {
    const {start,items}=suggestions(before,before.length,[table]);
    assert.equal(before.slice(start).toLowerCase().split(".")[0],"default");
    assert.equal(items[0].insert,'"default"."rides"');
  }
  assert.deepEqual(insertions(complete('FROM "default".',"",true,[table])),['"rides"']);
  assert.deepEqual(insertions(complete('SELECT d.i',' FROM "default".rides d',true,[table])),['"id"']);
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

test("CTEs and derived tables expose their projected names and keep inner sources local",()=>{
  const withQuery='WITH trips AS (SELECT id AS distance, "ride date" FROM silver.rides r) ';
  assert.deepEqual(insertions(complete(withQuery+"SELECT x."," FROM trips AS x")),['"distance"','"ride date"']);
  assert.deepEqual(insertions(complete(withQuery+"SELECT trips."," FROM trips")),['"distance"','"ride date"']);
  assert.deepEqual(insertions(complete(withQuery+"SELECT r."," FROM trips x")),[]);
  assert.deepEqual(insertions(complete(withQuery+"SELECT rides."," FROM trips x")),[]);
  assert.deepEqual(insertions(complete(withQuery+"SELECT * FROM tri")),['"trips"']);
  assert.deepEqual(insertions(complete(withQuery+', totals2 AS (SELECT distance AS days FROM trips) SELECT y.',
    ' FROM totals2 y')),['"days"']);
  assert.deepEqual(insertions(complete('SELECT b.',
    ' FROM (SELECT ROUND(amount,2) AS dollars, count(*) AS "n, items" FROM gold.totals) b')),
    ['"dollars"','"n, items"']);
  assert.deepEqual(insertions(complete('SELECT q.',
    ' FROM (SELECT t.id, t.amount FROM gold.totals t) AS q(code, revenue)')),['"code"','"revenue"']);
  assert.deepEqual(insertions(complete('WITH q(code) AS (SELECT * FROM gold.totals) SELECT q.',
    ' FROM q')),['"code"','"amount"']);
  assert.deepEqual(insertions(complete('WITH q AS (SELECT r.* FROM silver.rides r) SELECT q.',
    ' FROM q')),['"id"','"ride date"','"route ""id"""']);
  assert.deepEqual(insertions(complete('WITH q AS (SELECT id FROM gold.totals x WHERE x.',
    ') SELECT q.* FROM q')),['"id"','"amount"']);
  assert.deepEqual(insertions(complete('SELECT p.',' FROM (SELECT amount FROM gold.totals) p JOIN silver.rides r ON 1=1')),
    ['"amount"']);
  assert.deepEqual(insertions(complete('SELECT p.', ' FROM (SELECT t.amount price FROM gold.totals AS t) AS p')),
    ['"price"']);
  assert.deepEqual(insertions(complete('SELECT p.',
    ' FROM (SELECT id, \'FROM gold.totals\' AS label FROM silver.rides) p')),['"id"','"label"']);
});

test("field completion follows the query schema, explicit qualifiers and local CTE names",()=>{
  const other={...totals,name:"rides"};
  const fields=(sql,scope)=>suggestions(sql,sql.indexOf(" FROM"),[rides,other],true,scope)
    .items.filter(i=>i.kind==="field").map(i=>i.label);
  assert.deepEqual(fields("SELECT r. FROM rides AS r","gold"),["id","amount"]);
  assert.deepEqual(fields("SELECT r. FROM silver.rides AS r","gold"),rides.columns.map(([name])=>name));
  assert.deepEqual(fields("WITH rides AS (SELECT 1 AS n) SELECT r. FROM rides r","gold"),["n"]);
});
