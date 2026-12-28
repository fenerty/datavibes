const test=require("node:test");
const assert=require("node:assert/strict");
const {formatSQL,formatSelection}=require("../src/sql-format.js");
const {markers,sqlRanges}=require("../src/parameters.js");
const {demoQueries,examples}=require("../src/project.js");

function formatted(sql) {
  const result=formatSQL(sql);
  assert.equal(formatSQL(result),result);
  const protectedText=text=>sqlRanges(text).map(r=>[r.kind,text.slice(r.start,r.end)]);
  assert.deepEqual(protectedText(result),protectedText(sql));
  const names=text=>markers(text).map(m=>m.name);
  assert.deepEqual(names(result),names(sql));
  return result;
}

test("format a grouped query with a CTE, a join and compound conditions",()=>{
  const sql="with rides as(select Id,day,amount from gold.rides) select r.day,sum(amount) as Miles "+
    "from rides r left outer join gold.plans p on p.Id=r.Id and p.day=r.day "+
    "where amount between -2 and 30 and p.base>=:Minimum group by r.day having count(*)>1 order by Miles desc;";
  assert.equal(formatted(sql),[
    "with rides as (",
    "  select",
    "    Id,",
    "    day,",
    "    amount",
    "  from gold.rides",
    ")",
    "select",
    "  r.day,",
    "  sum(amount) as Miles",
    "from rides r",
    "left outer join gold.plans p",
    "  on p.Id = r.Id",
    "    and p.day = r.day",
    "where amount between -2 and 30",
    "  and p.base >= :Minimum",
    "group by r.day",
    "having count(*) > 1",
    "order by Miles desc;"
  ].join("\n"));
});

test("quoted text, comments, Unicode, named inputs and dialect punctuation are preserved",()=>{
  const sql=[
    "SELECT :Name,:name::DATE, ':word '' :still', \"a\"\":quoted\",",
    "E'escaped\\' :ignore', $$:literal$$, $body$:literal; /* hi */$body$, :_end2, :Name,",
    "-- :not\r\n x := :after, /* :outer /* :inner */ :outer */ :next,",
    ":x+:y, :n>=:min, value::VARCHAR, x[1:last], foo:alias, '東京' AS café, -1.25e-3,",
    "rides[:last], [1,2][:length], [:n], {'total':amount}, payload->>'a,b' FROM gold.rides;",
    "SELECT 'one'\n 'two' as phrase; -- trailing ; :comment"
  ].join("\n");
  const result=formatted(sql);
  for (const fragment of [":x + :y",":n >= :min","x[1:last]","rides[:last]","'東京' AS café","-1.25e-3",
    "payload ->> 'a,b'","'one'\n 'two'","-- trailing ; :comment"]) assert.ok(result.includes(fragment),fragment);
  assert.match(result,/;\n\nSELECT/);
});

test("formatting keeps function arguments, CASE, window clauses and subqueries distinct",()=>{
  const result=formatted("SELECT CASE WHEN n<=-1 THEN 'low' ELSE 'high' END AS band, "+
    "round(avg(miles) over(partition by id order by day),2) as running "+
    "from (SELECT id,day,n,miles from gold.rides) r where n is distinct from 1");
  assert.match(result,/CASE\n    WHEN n <= -1 THEN 'low'\n    ELSE 'high'\n  END AS band,/);
  assert.match(result,/round\(avg\(miles\) over \(partition by id order by day\), 2\)/);
  assert.match(result,/from \(\n  SELECT\n    id,/);
  assert.match(result,/where n is distinct from 1$/);
});

test("selection formatting preserves the rest of the document and rejects straddled tokens",()=>{
  const first="select 'a,from' as label;\n",body="  select i,k from t where i=:Key \n";
  const last="select * from unchanged where x>=10;";
  const sql=first+body+last;
  const start=first.length,end=start+body.length;
  const result=formatSelection(sql,start,end);
  assert.equal(result,"  select\n    i,\n    k\n  from t\n  where i = :Key \n");
  assert.equal(formatSelection(first+result+last,start,start+result.length),result);
  for(const part of ["a,from","elect","Key",">"]){
    const i=sql.indexOf(part);
    assert.throws(()=>formatSelection(sql,i,i+part.length),/complete SQL tokens/);
  }
});

test("unsafe or oversized edits are rejected before touching the SQL",()=>{
  for (const fragment of ["'unfinished",'"open',"/* missing","$quote$text","E'unclosed\\'","(a + b","a[1)","x}"])
    assert.throws(()=>formatSQL("select "+fragment),/Close|brackets/);
  assert.throws(()=>formatSQL("select case when true then 1"),/CASE/);
  assert.throws(()=>formatSQL("select "+ "x,".repeat(4800)+"x"),/16,000/);
  assert.throws(()=>formatSQL("select "+ "(".repeat(250) + "1" + ")".repeat(250)),/nested/);
  assert.equal(formatSQL("  "),"  ");
  assert.equal(formatted("SELECT 1 - -1"),"SELECT 1 - -1");
});

test("bundled DuckDB evaluates original and formatted synthetic queries identically",async()=>{
  const duckdb=require("@duckdb/duckdb-wasm/blocking");
  const mainModule=require.resolve("@duckdb/duckdb-wasm/dist/duckdb-base.wasm");
  const db=await duckdb.createDuckDB({base:{mainModule,mainWorker:""}},new duckdb.VoidLogger(),duckdb.NODE_RUNTIME);
  await db.instantiate(()=>{});
  db.open({maximumThreads:1,spill:false});
  const c=db.connect();
  try {
    for(const sql of ["SET autoinstall_known_extensions=false","SET autoload_known_extensions=false",
      "SET enable_external_access=false","SET lock_configuration=true","CREATE SCHEMA bronze","CREATE SCHEMA silver","CREATE SCHEMA gold",
      "CREATE VIEW bronze.rides_a AS SELECT 1 AS ride_id, 'mon' AS weekday, 13 AS miles",
      "CREATE VIEW bronze.rides_b AS SELECT 2 AS ride_id, 'tue' AS weekday, 10 AS miles"]) c.query(sql);
    function rows(sql) {
      const data=c.query(sql);
      return [data.schema.fields.map(f=>f.name),...data.toArray().map(row=>row.toJSON())];
    }
    for(const {sql,layer,name} of [...examples().views,...demoQueries,
      {sql:"select 'a'\n'b' as joined,-1.25e-3 as price, 2*-3 as amount, 1 - -1 as n"},
      {sql:"select sum(x) as total, count(*) filter(where x>1) as n from range(20) t(x)"},
      {sql:"select items[:n]::varchar as slice, {'total':n}.total as item from (select [1,2,3] items,2 n) t"}
    ]) {
      assert.deepEqual(rows(formatted(sql)),rows(sql));
      if(layer) c.query("CREATE VIEW "+layer+"."+name+" AS "+sql);
    }
  } finally {c.close();}
});
