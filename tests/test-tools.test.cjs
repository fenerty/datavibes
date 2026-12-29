const test=require("node:test");
const assert=require("node:assert/strict");
const {testPage}=require("./helpers/browser.cjs");
const timings=require("../scripts/timings.cjs");

test("the timing summary attributes each top-level result once, including failures",async()=>{
  const event=(file,duration_ms,options={},type="test:pass")=>
    ({type,data:{file,nesting:0,details:{duration_ms},...options}});
  const lines=[];
  for await(const line of timings([
    event("suite/b.cjs",500),event("suite/a.cjs",1000),event("suite/a.cjs",900,{nesting:1}),
    event("suite/b.cjs",1600,{},"test:fail"),event("c.cjs",1200,{skip:true})
  ]))lines.push(line.trim());
  assert.deepEqual(lines.slice(1),["2.10 s  b.cjs","1.00 s  a.cjs"]);
});

test("shared browser pages have independent offline sessions and close with their test",async t=>{
  let first,second;
  await t.test("store a cookie and a route in one context",async part=>{
    first=await testPage(part);
    await first.context().addCookies([{name:"example",value:"one",url:"https://fixture.test/"}]);
    await first.route("https://fixture.test/",route=>route.fulfill({body:"test"}));
    await first.goto("https://fixture.test/");
    assert.equal(await first.evaluate(()=>document.cookie),"example=one");
    second=await testPage(part);
    assert.equal(first.context().browser(),second.context().browser());
    assert.notEqual(first.context(),second.context());
    assert.deepEqual(await second.context().cookies(),[]);
    await assert.rejects(second.goto("https://fixture.test/"),/ERR_INTERNET_DISCONNECTED/);
  });
  assert.ok(first.isClosed());
  assert.ok(second.isClosed());
});
