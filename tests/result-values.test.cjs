const test=require("node:test");
const assert=require("node:assert/strict");
const {resultKind,operators,predicate,compareValues,summarize,delimited}=require("../src/result-values.js");

test("only scalar types offer ordered filters, with null checks on every type",()=>{
  for (const type of ["INTEGER[]","DECIMAL(9,2)[]","BOOLEAN[]","TIMESTAMP WITH TIME ZONE","VARCHAR"]) {
    assert.equal(resultKind(type),"text");
    assert.equal(operators(type).includes(">"),false);
  }
  for (const type of ["INTEGER","DECIMAL(38,12)","UHUGEINT","BIGNUM","FLOAT","DOUBLE"])
    assert.equal(resultKind(type),"number");
  for (const type of ["BOOLEAN","DATE","TIMESTAMP_S","VARCHAR","INTEGER"])
    assert.deepEqual(operators(type).slice(-2),["Is null","Is not null"]);
  assert.throws(()=>predicate("BOOLEAN",">","true"),/filter/);
});

test("nulls, empty strings, literal NULL, and Python booleans remain distinct",()=>{
  const values=[null,"NULL","null",""," Null ","uLL"];
  const filter=(operator,input)=>values.filter(predicate("VARCHAR",operator,input));
  assert.deepEqual(filter("Is null"),[null]);
  assert.deepEqual(filter("Is not null"),values.slice(1));
  assert.deepEqual(filter("=","NULL"),["NULL"]);
  assert.deepEqual(filter("=",""),[""]);
  assert.deepEqual(filter("≠","NULL"),["null",""," Null ","uLL"]);
  assert.deepEqual(filter("Contains","ul"),["NULL","null"," Null ","uLL"]);
  assert.deepEqual(filter("Does not contain","ul"),[""]);
  assert.deepEqual(filter("Starts with","N"),["NULL","null"]);
  assert.deepEqual(filter("Ends with","ull"),["NULL","null","uLL"]);
  assert.throws(()=>filter("Contains",""),/text/);
  assert.deepEqual([true,false,"true","false",null].filter(predicate("BOOLEAN","=","false")),[false,"false"]);
  assert.throws(()=>predicate("BOOLEAN","=","1"),/true or false/);
});

test("ordering and predicates agree on exact decimal, integer and scientific notation",()=>{
  for (const [a,b,type] of [
    ["9007199254740992","9007199254740993","BIGINT"],
    ["-9007199254740992.3","-9007199254740992.2","DECIMAL(19,1)"],
    ["2","10","INTEGER"],["1e-324","1e-323","DOUBLE"]
  ]) {
    assert.equal(compareValues(a,b,type),-1);
    assert.equal(predicate(type,"<",b)(a),true);
    assert.equal(predicate(type,"≥",b)(a),false);
    assert.equal(predicate(type,"≤",a)(a),true);
    assert.equal(predicate(type,">",a)(b),true);
    assert.equal(predicate(type,"≠",b)(null),false);
  }
  for (const [a,b] of [[".1","0.100"],["2.0e+3",2000],["+2","2."],["-0.0","0"]]) {
    assert.equal(compareValues(a,b,"DOUBLE"),0);
    assert.equal(predicate("DOUBLE","=",a)(b),true);
  }
  for (const value of [""," ","0xff","NaN","Infinity","1e99999","--3","1.2.3"])
    assert.throws(()=>predicate("DOUBLE","=",value),/number/);
  const values=["inf","nan",10,null,2,"-inf"];
  assert.deepEqual(values.filter(predicate("DOUBLE","≥","2")),[10,2]);
  assert.deepEqual(values.sort((a,b)=>compareValues(a,b,"DOUBLE")),["-inf",2,10,"inf","nan",null]);
});

test("local dates and timestamps validate calendar days and preserve nanoseconds",()=>{
  assert.equal(predicate("DATE","≥","2024-02-29")("2024-03-01"),true);
  assert.throws(()=>predicate("DATE","=","2023-02-29"),/valid date/);
  assert.throws(()=>predicate("TIMESTAMP","=","2023-02-29 13:00"),/valid date/);
  assert.throws(()=>predicate("TIMESTAMP","=","2024-03-01 24:00"),/YYYY/);
  assert.equal(predicate("TIMESTAMP","=","2024-03-01")("2024-03-01 00:00:00"),true);
  assert.equal(predicate("TIMESTAMP","=","2024-03-01T01:00")("2024-03-01 01:00:00.000"),true);
  const stamp="2024-03-01 01:02:03.123456789";
  assert.equal(predicate("TIMESTAMP_NS",">","2024-03-01T01:02:03.123456788")(stamp),true);
  assert.equal(compareValues(stamp,"2024-03-01T01:02:03.2","TIMESTAMP_NS"),-1);
  assert.equal(predicate("DATE","<","0001-01-01")("0002-01-01 (BC)"),true);
  assert.equal(predicate("TIMESTAMP",">","9999-12-31")("12540-03-14 06:19:59"),true);
  assert.equal(compareValues("-infinity","0002-01-01 (BC)","DATE"),-1);
});

test("selection statistics use only finite numeric cells inside the supplied rectangle",()=>{
  const types=["VARCHAR","INTEGER","BOOLEAN","DOUBLE","INTEGER[]"];
  const rows=[["1",2,true,"nan","[2]"],["2",null,false,"inf","[3]"],["3","4",true,"-inf","[4]"],["4",7,false,6,"[5]"]];
  assert.equal(summarize(rows,types,0,2,1,1),"3 selected · 2 numeric · Sum 6 · Avg 3 · 1 null");
  assert.equal(summarize(rows,types,0,2,0,4),"15 selected · 2 numeric · Sum 6 · Avg 3 · 1 null · 12 skipped");
  assert.equal(summarize(rows,types,1,1,0,0),"1 selected");
  assert.equal(summarize(rows,types,1,1,1,2),"2 selected · 1 null · 1 skipped");
  assert.equal(summarize(rows,types,2,3,1,1),"2 selected · 2 numeric · Sum 11 · Avg 5.5");
});

test("sums and averages keep exact digits across scales, rounding recurring means explicitly",()=>{
  const summary=(rows,types)=>summarize(rows,types,0,rows.length-1,0,types.length-1);
  assert.match(summary([["9007199254740993","0.30"],["9007199254740995","-0.10"]],["BIGINT","DECIMAL(3,2)"]),
    /Sum 18014398509481988\.2 · Avg 4503599627370497\.05$/);
  assert.match(summary([[0.1],["2e-1"]],["DOUBLE"]),/Sum 0\.3 · Avg 0\.15$/);
  assert.match(summary([[-1],[-1],[0]],["INTEGER"]),/Sum -2 · Avg ≈-0\.666667$/);
  assert.match(summary(Array.from({length:128},(_,i)=>[i?0:1]),["INTEGER"]),/Avg 0\.0078125$/);
  assert.equal(delimited([[null," =1","-3.2","x,y"]]),`NULL,' =1,-3.2,"x,y"`);
});

test("extreme values stay compact in the selection bar, marking lost digits",()=>{
  const summary=value=>summarize([[value]],["DOUBLE"],0,0,0,0);
  assert.match(summary(Number.MIN_VALUE),/Sum 5e-324 · Avg 5e-324$/);
  assert.match(summary(Number.MAX_VALUE),/Sum 1.7976931348623157e308/);
  assert.match(summarize([["9".repeat(500)]],["BIGNUM"],0,0,0,0),/Sum ≈9\.9{16}e499/);
  assert.match(summarize([[1e-100],[-1e-100]],["DOUBLE"],0,1,0,0),/Sum 0 · Avg 0$/);
});
