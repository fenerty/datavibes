const assert = require("node:assert/strict");
const {test} = require("node:test");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const {markers, markerNames, sqlRanges, validName, validateValue, prepareParameters} = require("../src/parameters.js");

test("discover named values outside strings, comments, identifiers, dollar quotes and casts", () => {
  const sql = [
    "SELECT :Name, :name::DATE, ':word '' :still', \"a\"\":quoted\",",
    "E'escaped\\' :ignore', $$:literal$$, $body$:literal$body$, :_end2, :Name,",
    "-- :not\r\n x := :after, /* :outer /* :inner */ :outer */ :next,",
    ":x+:y, :n>=:min, value::VARCHAR, x[1:last], foo:alias"
  ].join("\n");
  assert.deepEqual(markerNames(sql),["Name","name","_end2","after","next","x","y","n","min"]);
  assert.deepEqual(markerNames("SELECT {'total':amount}, rides[:last], [1,2][:length], [:n], :partial$tail, :café"),["n"]);
  for (const fragment of ["':hidden", '":hidden', "/* :hidden", "-- :hidden", "$q$:hidden", "$$:hidden"]) {
    assert.equal(sqlRanges(fragment)[0].closed,false);
    assert.deepEqual(markerNames("SELECT :x, " + fragment),["x"]);
  }
  for (const name of ["__proto__", "constructor", "x".repeat(63), "a_B2"]) assert.equal(validName(name),true);
  for (const name of ["x".repeat(64), "1a", "a;", "a:b", undefined, null]) assert.equal(validName(name),false);
});

test("bound data stays out of statement text and malformed or mismatched inputs fail closed", () => {
  const text = {name:"key", type:"text", value:"First; 'Second' :third"};
  const number = {name:"amount", type:"number", value:"99.05"};
  const sql = "SELECT :amount, :key, :amount";
  const result = prepareParameters(sql,[text,number]);
  assert.deepEqual(result.values,[number.value,text.value]);
  assert.equal(result.sql,"SELECT ($1::DECIMAL(18,2)), ($2::VARCHAR), ($1::DECIMAL(18,2))");
  for (const values of [[number],[number,number],[number,text,{...text,name:"extra"}],
    [number,{...text,type:"identifier"}],[number,{...text,name:"key);"}],null,Array(33).fill(number)])
    assert.throws(() => prepareParameters(sql,values));
  for (const input of ["",null,"bad\0text","x".repeat(16001)]) assert.throws(() => validateValue("text",input));
  for (const input of ["0000-01-01","2025-02-29","2024-4-25","2025-04-31","not a date"])
    assert.throws(() => validateValue("date",input));
  assert.equal(validateValue("date","2024-02-29"),"DATE");
  for (const input of [" ", "1 + 1", "1,000", "--1", "12abc", "NaN", "Infinity", "1e500", "1e-500", "1".repeat(39)])
    assert.throws(() => validateValue("number",input));
  assert.equal(validateValue("number","-42"),"BIGINT");
  assert.equal(validateValue("number","-.75"),"DECIMAL(18,2)");
  assert.equal(validateValue("number","1.2e-4"),"DOUBLE");
});

test("date range endpoints stay in one field with individually bound DATE positions", () => {
  const input = "SELECT 'ü :x.max', :span.max, :n, :span.min::DATE, :span.max /* :y.min */";
  const span = {name:"span",type:"dateRange",value:{min:"2024-02-01",max:"2024-02-29"}};
  const n = {name:"n",type:"number",value:"4"};
  assert.deepEqual(markerNames(input),["span","n"]);
  assert.deepEqual(markers(":span.min, :n"),[
    {start:0,end:9,name:"span",endpoint:"min"}, {start:11,end:13,name:"n"}
  ]);
  const result = prepareParameters(input,[n,span]);
  assert.deepEqual(result.values,["2024-02-29","4","2024-02-01"]);
  assert.equal(result.sql,"SELECT 'ü :x.max', ($1::DATE), ($2::BIGINT), ($3::DATE)::DATE, ($1::DATE) /* :y.min */");
  assert.deepEqual([...result.slots.values()],["1","2","3","1"]);
  assert.deepEqual(result.ranges.map(({start,end})=>input.slice(start,end)),[":span.max",":n",":span.min",":span.max"]);
  assert.deepEqual(prepareParameters("SELECT :span.max",[span]).values,["2024-02-29"]);
  for (const call of ['.max()', '."max"()', '.max /* comment */ ()', '.max -- comment\n()'])
    assert.equal(prepareParameters("SELECT :n"+call,[n]).sql,"SELECT ($1::BIGINT)"+call);
  assert.throws(()=>prepareParameters("SELECT :span.min, :span.max",[span,n]),/only/);
  assert.throws(()=>prepareParameters("SELECT :n.min",[n]),/Date range/);
  assert.throws(()=>prepareParameters("SELECT :n.MIN",[n]),/:n\.min or :n\.max/);
  for (const suffix of ["",".",".MIN",".minute",".min2",".max$",".max.more"]) {
    assert.throws(()=>prepareParameters("SELECT :span"+suffix,[span]),/:span\.min or :span\.max/);
  }
  const {min,max} = span.value;
  assert.equal(validateValue("dateRange",{min:max,max}),"DATE");
  for (const value of [null, min, [min,max], {min}, {max}, {min,max:""}, {min,max,other:1},
    {min:max,max:min}, {min,max:"2025-02-29"}, {min:"2024-02-01' OR true --",max}])
    assert.throws(()=>prepareParameters("SELECT :span.min",[{...span,value}]),/:span ·/);
});

test("DuckDB binds scalars and date ranges for previews, measured plans and full typed exports offline",
  {timeout:60000}, async t => {
  const browser = await chromium.launch({
    chromiumSandbox:true, headless:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true,serviceWorkers:"block"});
  const url = pathToFileURL(path.resolve(__dirname,"../dist/runner.html")).href;
  const unexpected = [];
  page.on("request", r => {
    if (r.url() !== url && !r.url().startsWith("blob:")) unexpected.push(r.url());
  });
  page.on("pageerror", e => unexpected.push(e.message));
  await page.goto(url);

  const result = await page.evaluate(async () => {
    const session = new datavibes.Session();
    try {
      const file = new File(["day,region,amount\n2024-02-01,O'Brien,4\n2024-02-29,O'Brien,8\n2024-03-01,Other,24\n"],"p.csv");
      await session.start({sources:[{name:"p",format:"csv",file}], views:[]});
      const period = {name:"through",type:"date",value:"2024-02-01"};
      const region = {name:"region",type:"text",value:"O'Brien"};
      const limit = {name:"maximum",type:"number",value:"210"};
      const sql = "-- ☀ café\nWITH t AS (SELECT * FROM bronze.p WHERE day::DATE <= :through)\n" +
        "SELECT sum(amount::INT) AS value FROM t WHERE region=:region AND :region=:region; -- :ignore";
      const run = (sql,parameters) => session.request({op:"run",sql,parameters});
      const first = await run(sql,[region,period]);
      const second = await run(sql,[{...period,value:"2024-02-29"},region]);
      const quoted = await run(sql,[period,{...region,value:"O'Brien' OR true --"}]);
      const early = await run("SELECT sum(amount::INT) FROM bronze.p WHERE day::DATE <= DATE '2024-02-01' AND region='O''Brien'");
      const literal = await run("SELECT sum(amount::INT) FROM bronze.p WHERE day::DATE <= DATE '2024-02-29' AND region='O''Brien'");
      const values = await run("SELECT 'ü', :v, :d, :s, :v::VARCHAR, :id, ':v', $$:v$$, $q$:v$q$", [
        {name:"v",type:"number",value:"9007199254740993.27"},
        {name:"d",type:"date",value:"2024-02-29"},
        {name:"s",type:"text",value:"'; DROP TABLE bronze.p; --"},
        {name:"id",type:"number",value:"9007199254740993"}
      ]);
      const span = {name:"span",type:"dateRange",value:{min:"2024-02-01",max:"2024-02-29"}};
      const ranged = "SELECT sum(amount::INT) FROM bronze.p WHERE day::DATE BETWEEN :span.min AND :span.max";
      const february = await run(ranged,[span]);
      const {statements} = await session.request({op:"statements",sql:"SELECT :span.min; SELECT :span.max"});
      const qualified = await session.request({op:"qualify",sql:"SELECT :span.min FROM p",querySchema:"bronze"});
      let conflict, diagnostic;
      try { await session.request({op:"statements",sql:"SELECT :span; SELECT :span.max"}); }
      catch (error) { conflict = error.message; }
      const broken = "SELECT '🚲', :span.min, :span.max, missing FROM bronze.p";
      try { await run(broken,[span]); }
      catch ({location}) { diagnostic = broken.slice(location.start,location.end); }
      const profile = await session.request({op:"profile",sql:sql.replace("<= :through","BETWEEN :span.min AND :span.max"),
        parameters:[region,span]});
      const full = "SELECT i, :through AS period, :span.max AS ending FROM range(500) t(i) LIMIT :maximum";
      const preview = await run(full,[limit,period,span]);
      const {bytes} = await session.request({op:"export",sql:full,parameters:[limit,period,span]});
      const next = new datavibes.Session();
      let restored;
      try {
        await next.start({sources:[{name:"r",format:"parquet",file:new File([bytes],"r.parquet")}],views:[]});
        restored = await next.request({op:"run",sql:"SELECT count(*), min(period), max(ending) FROM bronze.r"});
      } finally { next.close(); }
      const rejected = [];
      for (const [statement,parameters] of [
        ["SELECT :region",[region,region]], ["SELECT :through",[{...period,value:"2025-02-29"}]],
        ["SELECT :region",[period]], ["SELECT :region",[]], ["SELECT ?"], ["SELECT $1"], ["SELECT $region"],
        ["SELECT :region, $1",[region]], ["SELECT :region, ?",[region]],
        ["SELECT :span.min, $1",[span]], ["SELECT * FROM :span.max",[span]],
        ["SELECT :span.min",[{...span,value:{min:"2024-02-01"}}]], ["SELECT :span",[span]],
        ["SELECT * FROM :region",[region]], ["SELECT * FROM bronze.:region",[region]],
        ["SELECT 1 AS :region",[region]], ["SELECT :region; SELECT 2",[region]],
        ["SELECT * FROM read_csv(:region)",[region]], ["SELECT current_setting(:region)",[region]]
      ]) {
        try { await run(statement,parameters); rejected.push("ACCEPTED " + statement); }
        catch { rejected.push("rejected"); }
      }
      const final = await run("SELECT count(*) FROM bronze.p");
      return {first,second,quoted,early,literal,values,profile:profile.plan.name,more:preview.more,
        count:preview.rows.length,restored,rejected,final,february,statements,qualified,conflict,diagnostic};
    } finally { session.close(); }
  });
  assert.deepEqual(unexpected,[]);
  assert.deepEqual(result.first.rows,[[4]]);
  assert.deepEqual(result.first.rows,result.early.rows);
  assert.deepEqual(result.first.depends,["bronze.p"]);
  assert.deepEqual(result.second.rows,[[12]]);
  assert.deepEqual(result.second.rows,result.literal.rows);
  assert.deepEqual(result.february.rows,result.literal.rows);
  assert.deepEqual(result.statements.map(s=>s.names),[["span"],["span"]]);
  assert.equal(result.qualified.sql,'SELECT :span.min FROM "bronze".p');
  assert.match(result.conflict,/Statement 2 .*:span\.min/);
  assert.equal(result.diagnostic,"missing");
  assert.deepEqual(result.quoted.rows,[[null]]);
  assert.deepEqual(result.values.rows,[["ü","9007199254740993.27","2024-02-29","'; DROP TABLE bronze.p; --",
    "9007199254740993.27","9007199254740993",":v",":v",":v"]]);
  assert.ok(result.profile);
  assert.ok(!["EXECUTE","EXPLAIN_ANALYZE","RESULT_COLLECTOR"].includes(result.profile.trim()));
  assert.equal(result.more,true);
  assert.equal(result.count,200);
  assert.deepEqual(result.restored.rows,[[210,"2024-02-01","2024-02-29"]]);
  assert.deepEqual(result.restored.types,["BIGINT","DATE","DATE"]);
  assert.deepEqual(result.rejected.filter(item => item !== "rejected"),[]);
  assert.deepEqual(result.final.rows,[[3]]);
});
