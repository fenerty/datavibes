const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {buildSync}=require("esbuild");
const {launch}=require("../cli/runner.cjs");

async function setup(t) {
  const script=buildSync({entryPoints:[path.resolve(__dirname,"../src/version-store.js")],
    bundle:true,write:false,format:"iife",globalName:"historyStore"}).outputFiles[0].text;
  const browser=await launch();
  t.after(()=>browser.close());
  const context=await browser.newContext({offline:true,serviceWorkers:"block"});
  const url="https://history.test/";
  await context.route("**/*",route=>route.request().url()===url?
    route.fulfill({contentType:"text/html",body:"<!doctype html><title>Versions</title>"}):route.abort());
  const errors=[];
  t.after(()=>assert.deepEqual(errors,[]));
  return async()=>{
    const page=await context.newPage();
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(url);
    await page.addScriptTag({content:script});
    return {
      page,
      list:()=>page.evaluate(()=>historyStore.listHistories()),
      load:key=>page.evaluate(k=>historyStore.getHistory(k),key),
      save:(history,version)=>page.evaluate(([h,v])=>historyStore.saveVersion(h,v),[history,version]),
      remove:({key,revision},i)=>page.evaluate(args=>historyStore.removeVersion(...args),[key,revision,i]),
      clear:({key,revision})=>page.evaluate(args=>historyStore.deleteHistory(...args),[key,revision])
    };
  };
}
const id=randomUUID();
const create={key:null,name:"Trips",workspaceId:randomUUID()};
const query=sql=>({id,type:"Query",name:"Distance",folder:"Work",source:{sql}});
const snapshot=sql=>({items:[query(sql)]});

test("version history is opt-in, stays separate and rejects stale tabs even after deletion",{timeout:60000},async t=>{
  const open=await setup(t),a=await open(),b=await open();
  assert.deepEqual(await a.list(),[]);
  await assert.rejects(a.load(create.workspaceId),/deleted/);
  await assert.rejects(a.save(create,{items:[query("SELECT 1"),query("SELECT 2")]}),/contents/);
  assert.deepEqual(await a.page.evaluate(()=>indexedDB.databases()),[]);
  const first=await a.save(create,{items:[]});
  assert.notEqual(first.key,create.workspaceId);
  assert.equal(first.revision,1);
  assert.equal(first.workspaceId,create.workspaceId);
  assert.deepEqual((await b.load(first.key)),first);
  assert.deepEqual((await a.list()),[{key:first.key,name:"Trips",updated:first.updated,
    revision:1,bytes:first.bytes,count:1}]);
  assert.deepEqual(await b.save(first,{items:[]}),first);
  await assert.rejects(a.save({...first,workspaceId:randomUUID()},snapshot("SELECT 1")),/changed/);
  await assert.rejects(a.save({...first,revision:undefined},snapshot("SELECT 1")),/changed/);
  const race=await Promise.allSettled([a.save(first,snapshot("SELECT 1")),b.save(first,snapshot("SELECT 2"))]);
  const winners=race.filter(r=>r.status==="fulfilled");
  assert.equal(winners.length,1);
  const current=winners[0].value;
  assert.equal(current.revision,2);
  assert.deepEqual(await b.load(first.key),current);
  // Simulate a failed content write after queuing the new metadata.
  const failure=await a.page.evaluate(async h=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(...args) {
      if (this.name==="contents") throw new DOMException("No space","QuotaExceededError");
      return put.apply(this,args);
    };
    try { await historyStore.saveVersion(h,{items:[]}); }
    catch (error) { return error.message; }
    finally { IDBObjectStore.prototype.put=put; }
  },current);
  assert.match(failure,/storage/);
  assert.equal((await b.list())[0].revision,current.revision);
  assert.deepEqual(await b.load(current.key),current);
  await assert.rejects(b.remove(first,0),/changed/);
  await assert.rejects(a.clear(first),/changed/);
  const removed=await b.remove(current,1);
  assert.equal(removed.versions.length,1);
  await assert.rejects(a.remove(removed,1),/changed/);
  const empty=await a.remove(removed,0);
  assert.deepEqual((await b.load(empty.key)).versions,[]);
  await a.clear(empty);
  await assert.rejects(b.save(empty,snapshot("SELECT 3")),/deleted/);
  await assert.rejects(b.load(first.key),/deleted/);
  assert.deepEqual(await a.list(),[]);
});

test("history reuses unchanged objects, evicts only unpinned versions and fails atomically when full",
  {timeout:60000},async t=>{
    const open=await setup(t),a=await open();
    const first=await a.save(create,{items:[{...query("SELECT 91"),draft:"PRIVATE_DRAFT"}],label:"Keep",pinned:true});
    assert.deepEqual(first.versions[0].items,[query("SELECT 91")]);
    const last=await a.page.evaluate(async h=>{
      const fixed=h.versions[0].items[0];
      const item={...fixed,id:crypto.randomUUID(),name:"Total"};
      for (let i=0;i<26;i++) {
        item.source={sql:"SELECT "+i};
        h=await historyStore.saveVersion(h,{items:[fixed,item]});
      }
      return h;
    },first);
    assert.equal(last.versions.length,25);
    assert.equal(last.versions[0].items[1].source.sql,"SELECT 25");
    assert.equal(last.versions[23].items[1].source.sql,"SELECT 2");
    assert.deepEqual(last.versions[24],first.versions[0]);
    const raw=await a.page.evaluate(key=>new Promise((resolve,reject)=>{
      const db=indexedDB.open("datavibes-versions");
      db.onerror=reject;
      db.onsuccess=()=>{
        const get=db.result.transaction("contents").objectStore("contents").get(key);
        get.onsuccess=()=>resolve(get.result);
        get.onerror=reject;
        db.result.close();
      };
    }),first.key);
    assert.doesNotMatch(raw,/PRIVATE_DRAFT/);
    assert.equal(JSON.parse(raw).objects.length,25);
    assert.equal(Buffer.byteLength(raw),last.bytes);
    const pinned=await a.page.evaluate(async h=>{
      for (let i=0;i<24;i++) h=await historyStore.saveVersion(h,{items:[],pinned:true,label:"Keep "+i});
      return h;
    },last);
    assert.ok(pinned.versions.every(v=>v.pinned));
    await assert.rejects(a.save(pinned,snapshot("SELECT 92")),/full/);
    assert.deepEqual(await a.load(pinned.key),pinned);
  });

test("version byte limit counts UTF-8 and keeps the last good history when pinned versions fill it",
  {timeout:60000},async t=>{
    const open=await setup(t),a=await open();
    const result=await a.page.evaluate(async ({create,item})=>{
      const store=historyStore;
      const heavy=i=>({items:[{...item,source:{sql:i+"é".repeat(800000)}}],pinned:true,label:"Keep "+i});
      let h=await store.saveVersion(create,heavy(0));
      for (let i=1;i<=5;i++) h=await store.saveVersion(h,heavy(i));
      let message;
      try { await store.saveVersion(h,heavy(6)); } catch (error) { message=error.message; }
      const saved=await store.getHistory(h.key);
      return {bytes:saved.bytes,limit:store.maxHistoryBytes,revision:saved.revision,message};
    },{create,item:query("SELECT 1")});
    assert.ok(result.bytes>9_600_000 && result.bytes<result.limit);
    assert.equal(result.revision,6);
    assert.match(result.message,/full/);
  });
