const test = require("node:test");
const assert = require("node:assert/strict");
const {compare,referenceSchema} = require("../cli/compare.cjs");
const runner = require("../cli/runner.cjs");
const {withSession,QueryError} = runner;

const view = (name,sql)=>({layer:"gold",name,sql});
const targets = views=>views.map(({name})=>({table:"gold." + name,points:1}));
const expected = view("summary","SELECT '001' AS id, 9007199254740993.05::DECIMAL(38,2) AS amount");

test("compare complete independent results by name, allowing exact width and scale changes", {timeout:90000}, async ()=>{
  const reference = [expected,
    view("late","SELECT i FROM range(301) AS t(i)"),
    view("duplicates","SELECT * FROM (VALUES ('a'),('a'),('b'),(NULL)) AS t(id)"),
    view("big","SELECT 9007199254740993::HUGEINT AS id"),
    view("nulls","SELECT NULL::DATE AS day, NULL::VARCHAR AS id"),
    view("nothing","SELECT 1::INTEGER AS x WHERE false"),
    view("wide","SELECT i::INTEGER AS id FROM range(301) AS t(i)"),
    view("missing","SELECT TRUE AS flag"),
    view("other","SELECT 1::DECIMAL(12,2) AS price"),
    view("wrong","SELECT '001' AS id"),
    view("rounding","SELECT 1.10::DECIMAL(12,2) AS price"),
    view("leading","SELECT '0001' AS id"),
    view("broken","SELECT 10::INTEGER AS sales"),
    view("quoted",`SELECT 120::DECIMAL(10,0) AS "fee.""usd", 0.000::DECIMAL(8,3) AS tax`),
    view("floating","SELECT 1.0::DECIMAL(5,2) AS amount"),
    view("wider","SELECT 1 AS k"),
    view("extra","SELECT 1 AS k"),
    view("zero","SELECT 0.000 AS fee, -50.40 AS balance"),
    view("nested","SELECT '1' AS id")];
  const candidate = [
    view("summary","SELECT 9007199254740993.0500::DECIMAL(38,4) AS amount, '001' AS id"),
    view("late","SELECT i FROM range(300) AS t(i)"),
    view("duplicates","SELECT * FROM (VALUES ('a'),('b'),('b'),(NULL)) AS t(id)"),
    view("big","SELECT 9007199254740992::HUGEINT AS id"),
    view("nulls","SELECT NULL::DATE AS day, NULL::VARCHAR AS id"),
    view("nothing","SELECT 123::SMALLINT AS x WHERE false"),
    view("wide","SELECT i AS id FROM range(301) AS t(i) ORDER BY i DESC"),
    view("other","SELECT '1.00' AS price"),
    view("wrong","SELECT '001' AS value"),
    view("rounding","SELECT 1.101::DECIMAL(15,3) AS price"),
    view("leading","SELECT '1' AS id"),
    view("broken","SELECT 'SENSITIVE_VALUE'::INTEGER AS sales"),
    view("quoted",`SELECT 0.0 AS tax, 120.00 AS "fee.""usd"`),
    view("floating","SELECT 1.0::DOUBLE AS amount"),
    view("wider","SELECT 1 AS k, 2 AS another"),
    view("extra","SELECT 1 AS k UNION ALL SELECT 1"),
    view("zero","SELECT -0.00 AS fee, -50.4 AS balance"),
    view("nested","SELECT [1] AS id")];
  let observed;
  const verdicts = await compare({sources:[],reference,candidate,outputs:targets(reference),
    inspectReference:schema=>{observed=schema;}});
  assert.deepEqual(observed.inputs,[]);
  assert.equal(observed.outputs.length,reference.length);
  assert.deepEqual(observed.outputs[0].columns,[["id","VARCHAR"],["amount","DECIMAL(38,2)"]]);
  assert.deepEqual(verdicts.map(item=>item.status),
    ["passed","wrong_rows","wrong_rows","wrong_rows","passed","passed","passed",
      "missing_output","wrong_schema","wrong_schema","wrong_rows","wrong_rows","submission_error",
      "passed","wrong_schema","wrong_schema","wrong_rows","passed","wrong_schema"]);
  assert.doesNotMatch(JSON.stringify(verdicts),/SENSITIVE_VALUE|SELECT|price|9007199254740993/);
  for (const result of verdicts) assert.deepEqual(Object.keys(result),["table","status"]);
});

test("reference errors never become learner failures and expected views are absent from the submission", {timeout:90000}, async ()=>{
  const outputs=targets([expected]);
  const sources=[];
  const reference=[view("private_answer","SELECT 123 AS secret"),expected];
  const schema=await referenceSchema({sources,reference,outputs});
  assert.deepEqual(schema,{inputs:[],outputs:[{table:"gold.summary",columns:[["id","VARCHAR"],["amount","DECIMAL(38,2)"]]}]});
  const candidate=[view("summary","SELECT * FROM gold.private_answer")];
  const rejected=await compare({sources,reference,candidate,outputs});
  assert.deepEqual(rejected,[{table:"gold.summary",status:"submission_error"}]);
  await assert.rejects(compare({sources,reference:[view("summary","SELECT 'SENSITIVE_VALUE'::INT AS x")],
    candidate:[],outputs}), e=>e.message.includes("reference") && !e.message.includes("SENSITIVE_VALUE"));
  await assert.rejects(referenceSchema({sources,reference:[view("summary","SELECT [1,2] AS unsupported")],
    outputs}),/reference/);
});

test("the exercise contract still requires ordered views and forbids Silver reading Gold",async ()=>{
  const sources = [], outputs = targets([expected]);
  const first = view("summary","SELECT * FROM gold.helper");
  const helper = view("helper",expected.sql);
  // Either graph can bind in an ordinary workspace. Do not publish an
  // out-of-order key, or award points to a learner breaking layer rules.
  await assert.rejects(referenceSchema({sources,reference:[first,helper],outputs}),/reference/);
  const candidate = [helper,{layer:"silver",name:"helper",sql:"SELECT * FROM gold.helper"},
    view("summary","SELECT * FROM silver.helper")];
  const result = await compare({sources,reference:[helper,first],candidate,outputs});
  assert.deepEqual(result,[{table:"gold.summary",status:"submission_error"}]);
});

test("the runner caps result transfers before sending bytes to the comparison session", async ()=>{
  await withSession({sources:[],views:[expected],redactErrors:true}, async ({request})=>{
    const sql="SELECT * FROM gold.summary";
    await assert.rejects(request({op:"export",sql,maxBytes:1}),QueryError);
    const {bytes}=await request({op:"export",sql,maxBytes:8192});
    assert.equal(bytes.subarray(0,4).toString(),"PAR1");
  });
});

test("a comparison query failure aborts even when a previous output passed", async t=>{
  const reference=[expected,view("second","SELECT 1 AS id")];
  t.mock.method(runner,"withSession",async (options,use)=>{
    if (!options.sources.length) return withSession(options,use);
    let first = true;
    return use({request:async ()=>{
      if (!first) throw new QueryError("PRIVATE DIAGNOSTIC");
      first = false;
      return {rows:[[true]]};
    }});
  });
  await assert.rejects(compare({sources:[],reference,candidate:reference,outputs:targets(reference)}),
    error=>error.message.includes("complete outputs") && !error.message.includes("PRIVATE"));
});
