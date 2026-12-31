const test=require("node:test");
const assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url");
const path=require("node:path");
const {launch}=require("../cli/runner.cjs");

test("interactive reads preflight batches, point to visible text and keep session views private to one worker",
  {timeout:60000},async t=>{
  const browser=await launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  const errors=[];
  page.on("request",r=>{ if (/^https?:/.test(r.url())) errors.push(r.url()); });
  page.on("pageerror",e=>errors.push(e.message));
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/runner.html")).href);
  const open=()=>page.evaluateHandle(async()=>{
    const session=new datavibes.Session();
    await session.start({sources:[],views:[{layer:"gold",name:"miles",sql:"SELECT 91 AS miles"}]});
    return session;
  });
  let session=await open();
  const send=data=>session.evaluate(async (s,data)=>{
    try {
      const reply=await s.request(data);
      return reply.bytes?reply.bytes.length:reply;
    } catch (e) { return {error:e.message,location:e.location}; }
  },data);
  const statements=sql=>send({op:"statements",sql});
  const run=(sql,parameters)=>send({op:"run",interactive:true,sql,parameters});
  const original="  SELECT :limit AS miles; -- last ;";
  assert.deepEqual((await statements(original)).statements,
    [{start:0,end:original.length,sql:original,names:["limit"]}]);
  const input=" SELECT '🚲;', :floor; /* ; */ SELECT $$;$$, :ceil;\n SELECT missing FROM gold.miles; -- ;";
  const batch=(await statements(input)).statements;
  assert.deepEqual(batch.map(q=>q.names),[["floor"],["ceil"],[]]);
  for (const {sql,start,end} of batch) assert.equal(input.slice(start,end),sql);
  for (const [i,name] of ["floor","ceil"].entries()) {
    const result=await run(batch[i].sql,[{name,type:"number",value:String(i)}]);
    assert.equal(result.rows[0][1],i);
  }
  const at=(sql,caret)=>send({op:"statementAt",sql,caret});
  const middle=await at(input,input.indexOf("$;$")+2);
  assert.equal(middle.sql,batch[1].sql);
  assert.equal(middle.start,batch[1].start);
  assert.deepEqual([middle.number,middle.count],[2,3]);
  assert.equal((await at(input,input.length)).sql,batch[2].sql);
  assert.equal((await at(input,input.indexOf("; /*"))).number,1);
  assert.equal((await at(input,input.indexOf("/*"))).number,2);
  assert.equal((await at("SELECT 1;;SELECT 2",9)).number,2);
  assert.equal((await at("SELECT 1;".repeat(12),103)).number,12);
  const lines="SELECT 1;  \nSELECT 2;";
  for (const caret of [9,10,11]) assert.equal((await at(lines,caret)).number,1);
  assert.equal((await at(lines,12)).number,2);
  assert.match((await at(input,-1)).error,/cursor/);
  assert.match((await at("-- no read ;",0)).error,/SELECT/);
  const failed=await run(batch[2].sql);
  assert.deepEqual(failed.location,{start:7,end:14,line:1});
  assert.match(failed.error,/LINE 1 .*missing/);
  for (const invalid of ["DROP VIEW gold.miles","SELECT * FROM read_csv('bad.csv')","SELECT ?","SELECT $1"]) {
    const failure=await statements("SELECT 1; "+invalid);
    assert.match(failure.error,/Statement 2/);
    assert.equal(failure.location.start,10);
    assert.equal(failure.location.statement,2);
  }
  assert.match((await statements("SELECT 1;".repeat(11))).error,/10/);
  assert.match((await statements("SELECT 1"+" ".repeat(16000))).error,/16,000/);
  const broken="SELECT '🚲';\nSELECT 1 + FROM gold.miles";
  const syntax=await statements(broken);
  assert.equal(syntax.location.line,2);
  assert.equal(broken.slice(syntax.location.start,syntax.location.end),"FROM");
  const sql="-- ☀\nSELECT '🚲', :amount, :amount, missing FROM gold.miles";
  const binder=await run(sql,[{name:"amount",type:"number",value:"11.25"}]);
  assert.equal(binder.location.line,2);
  assert.equal(sql.slice(binder.location.start,binder.location.end),"missing");
  const scoped="SELECT '🚲', :amount FROM miles a JOIN miles b ON a.miles=b.miles\nWHERE :amount > missing";
  const named={querySchema:"gold",parameters:[{name:"amount",type:"number",value:"11.25"}]};
  const problem=await send({op:"run",sql:scoped,interactive:true,...named});
  assert.equal(problem.location.line,2);
  assert.equal(scoped.slice(problem.location.start,problem.location.end),"missing");
  const script="SELECT :amount FROM miles; SELECT miles FROM miles;";
  const steps=await send({op:"statements",sql:script,querySchema:"gold"});
  for (const {sql,start,end} of steps.statements) assert.equal(script.slice(start,end),sql);
  const second=await send({op:"statementAt",sql:script,querySchema:"gold",caret:script.length});
  assert.equal(second.sql,"SELECT miles FROM miles;");
  assert.equal((await send({op:"statements",sql:script,querySchema:"silver"})).error.includes("silver.miles"),true);
  const wide="SELECT "+Array.from({length:151},(_,i)=>i+" AS c"+i).join(",");
  const preview=await run(wide);
  assert.equal(preview.columnCount,151);
  assert.equal(preview.fields.length,150);
  assert.equal(preview.rows[0][149],149);
  assert.match((await send({op:"run",sql:wide})).error,/150/);
  const create={op:"sessionView",name:"first",sql:"SELECT miles + 1 AS next FROM gold.miles"};
  for (const bad of [{name:"bad.name"},{name:"bad;"},{sql:"SELECT 1; SELECT 2"},
    {sql:"SELECT * FROM read_csv('bad')"},{sql:"SELECT :value",parameters:[{name:"value",value:"2",type:"number"}]}])
    assert.ok((await send({...create,...bad})).error);
  const {view}=await send(create);
  assert.equal(view.layer,"session");
  assert.deepEqual(view.depends,["gold.miles"]);
  assert.equal(view.columns[0][0],"next");
  assert.match((await send(create)).error,/already exists/);
  const use="SELECT * FROM session.first";
  assert.deepEqual((await run(use)).rows,[[92]]);
  assert.ok((await statements(use+"; "+use)).statements);
  for (const op of ["run","profile","export","describe","dependencies","dashboard"])
    assert.ok((await send({op,sql:use})).error,op);
  assert.ok((await send({op:"profile",sql:use,interactive:true})).plan);
  assert.ok(await send({op:"export",sql:use,interactive:true})>0);
  assert.ok((await send({op:"run",sql:use,interactive:true,guided:true})).error);
  await session.evaluate(s=>s.close());
  session=await open();
  assert.match((await run(use)).error,/Session view/);
  await session.evaluate(s=>s.close());
  assert.deepEqual(errors,[]);
});
