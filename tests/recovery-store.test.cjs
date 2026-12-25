const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {buildSync} = require("esbuild");
const {chromium} = require("playwright");

function workspace(name) {
  return JSON.stringify({
    version:2, name, sample:false, inputs:[], views:[],
    workspace:{
      drafts:[{title:"New query",sql:"SELECT unfinished +",original:""}],
      active:0, selected:"", panel:"editor", pipeline:null, others:[], chart:null, status:null
    },
    // These unrecognized fields must never reach the browser record.
    rows:[["PRIVATE_VALUE"]], folder:{handle:"PRIVATE_HANDLE"}
  });
}

async function setup(t) {
  const script = buildSync({entryPoints:[path.resolve(__dirname,"../src/recovery-store.js")],
    bundle:true,write:false,format:"iife",globalName:"recovery"}).outputFiles[0].text;
  const browser = await chromium.launch({
    headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(()=>browser.close());
  const context = await browser.newContext({offline:true,serviceWorkers:"block"});
  const url = "https://recovery.test/";
  const errors = [];
  await context.route("**/*",route=>route.request().url()===url ?
    route.fulfill({contentType:"text/html",body:"<!doctype html><title>Recovery</title>"}) : route.abort());
  async function tab() {
    const page = await context.newPage();
    page.on("pageerror",error=>errors.push(error.message));
    await page.goto(url);
    await page.addScriptTag({content:script});
    return {
      page, list:()=>page.evaluate(()=>recovery.listCopies()),
      read:id=>page.evaluate(id=>recovery.readCopy(id),id),
      write:(previous,json)=>page.evaluate(args=>recovery.writeCopy(...args),[previous,json]),
      remove:meta=>page.evaluate(meta=>recovery.deleteCopy(meta),meta)
    };
  }
  t.after(()=>assert.deepEqual(errors,[]));
  return tab;
}

test("recovery discovers metadata without writing, guards revisions across tabs and commits atomically",
  {timeout:60000}, async t=>{
    const tab = await setup(t);
    const a = await tab(), b = await tab();
    const storage = ()=>a.page.evaluate(async()=>[localStorage.length,sessionStorage.length,
      (await indexedDB.databases()).length,(await caches.keys()).length]);
    const missing = {id:"00000000-0000-0000-0000-000000000000",revision:1};
    assert.deepEqual(await a.list(),[]);
    await assert.rejects(a.read(missing.id),/deleted/);
    await assert.rejects(a.write(missing,workspace("Old tab")),/deleted/);
    await assert.rejects(a.write(null,"invalid"),/workspace settings/);
    assert.deepEqual(await storage(),[0,0,0,0]);

    const first = await a.write(null,workspace("North"));
    assert.deepEqual(Object.keys(first).sort(),["id","name","revision","savedAt"]);
    assert.deepEqual(await b.list(),[first]);
    assert.deepEqual(await storage(),[0,0,1,0]);
    const {json} = await b.read(first.id);
    assert.doesNotMatch(json,/PRIVATE/);
    assert.equal(JSON.parse(json).workspace.drafts[0].sql,"SELECT unfinished +");
    const race = await Promise.allSettled([a.write(first,workspace("East")),b.write(first,workspace("West"))]);
    const winners = race.filter(r=>r.status==="fulfilled");
    assert.equal(winners.length,1);
    const current = winners[0].value;
    assert.equal(current.revision,2);
    const saved = await a.read(current.id);
    assert.equal(JSON.parse(saved.json).name,current.name);
    await assert.rejects(b.remove(first),/changed/);
    await assert.rejects(a.write(current," ".repeat(2_000_001)),/2 MB/);

    // A failure after the metadata update must roll both stores back.
    await b.page.evaluate(()=>{
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(...args) {
        const request = put.apply(this,args);
        if (this.name==="projects") {
          request.onsuccess = ()=>this.transaction.abort();
          IDBObjectStore.prototype.put = put;
        }
        return request;
      };
    });
    await assert.rejects(b.write(current,workspace("Interrupted")),/Could not save/);
    assert.deepEqual(await a.read(current.id),saved);
    await a.remove(current);
    await assert.rejects(b.write(current,workspace("Old tab")),/deleted/);
    assert.deepEqual(await b.list(),[]);
  });

test("recovery protects existing copies at capacity and handles damaged bodies and unavailable storage",
  {timeout:60000},async t=>{
    const tab = await setup(t);
    const a = await tab();
    const {page} = a;
    const copies = await page.evaluate(text=>Promise.all(Array.from({length:10},
      ()=>recovery.writeCopy(null,text))),workspace("Same name"));
    assert.equal(new Set(copies.map(c=>c.id)).size,10);
    await assert.rejects(a.write(null,workspace("Extra")),/10 recovery/);
    await page.clock.setFixedTime(new Date(Date.now()+60000));
    const latest = await a.write(copies[0],workspace("Updated"));
    const list = await a.list();
    assert.equal(list.length,10);
    assert.deepEqual(list[0],latest);

    await page.evaluate(id=>new Promise((resolve,reject)=>{
      const open = indexedDB.open("datavibes-recovery");
      open.onerror = reject;
      open.onsuccess = ()=>{
        const tx = open.result.transaction("projects","readwrite");
        tx.objectStore("projects").delete(id);
        tx.oncomplete = resolve;
        tx.onabort = reject;
        open.result.close();
      };
    }),latest.id);
    await assert.rejects(a.read(latest.id),/damaged/);
    await a.remove(latest);
    assert.equal((await a.list()).length,9);
    await page.evaluate(()=>{
      Object.defineProperty(window,"indexedDB",{get(){throw Error("PRIVATE");}});
    });
    await assert.rejects(a.list(),/Browser recovery is unavailable/);
  });
