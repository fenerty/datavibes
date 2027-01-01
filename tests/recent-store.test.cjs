const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {buildSync}=require("esbuild");
const {chromium}=require("playwright");

function project(name) {
  const json=JSON.stringify({
    version:3,name,sample:false,
    inputs:[
      {name:"orders",format:"csv",columns:[["id","VARCHAR"]]},
      {name:"events",format:"csv",columns:[["id","VARCHAR"]],pattern:"events-*.csv",recordKey:null}
    ],views:[],rows:["PRIVATE_ROW"],
    workspace:{
      drafts:[{title:"Draft",sql:"SELECT unfinished +",original:""}],
      active:0,selected:"bronze.orders",panel:"editor",pipeline:null,others:[],chart:null
    }
  });
  return {json,session:'{"tabs":[0],"offset":7}',connections:null};
}

// Use separate tabs in an isolated, offline browser profile. Real IndexedDB
// and OPFS handles exercise the structured clone and transaction boundaries.
async function setup(t) {
  const script=buildSync({entryPoints:[path.resolve(__dirname,"../src/recent-store.js")],
    bundle:true,write:false,format:"iife",globalName:"recent"}).outputFiles[0].text;
  const browser=await chromium.launch({
    headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(()=>browser.close());
  const context=await browser.newContext({offline:true,serviceWorkers:"block"});
  const url="https://recent.test/";
  const errors=[];
  t.after(()=>assert.deepEqual(errors,[]));
  await context.route("**/*",route=>route.request().url()===url?
    route.fulfill({contentType:"text/html",body:"<!doctype html><title>Recent</title>"}):route.abort());
  return async()=>{
    const page=await context.newPage();
    page.on("pageerror",error=>errors.push(error.message));
    await page.goto(url);
    await page.addScriptTag({content:script});
    return {
      page,list:()=>page.evaluate(()=>recent.listRecent()),
      read:meta=>page.evaluate(m=>recent.loadRecent(m),meta),
      save:(meta,payload)=>page.evaluate(([m,p])=>recent.saveRecent(m,p),[meta,payload]),
      forget:meta=>page.evaluate(m=>recent.forgetRecent(m),meta)
    };
  };
}

test("startup discovery is read-only and concurrent saves never overwrite or revive a workspace",
  {timeout:60000},async t=>{
    const tab=await setup(t),a=await tab(),b=await tab();
    const missing={id:"00000000-0000-0000-0000-000000000000",revision:1,savedAt:1,name:"Old",startup:true};
    const one=project("North");
    assert.deepEqual(await a.list(),[]);
    await assert.rejects(a.save(missing,one),/forgotten/);
    await assert.rejects(a.read(missing),/forgotten/);
    await assert.rejects(a.forget(missing),/forgotten/);
    for (const patch of [{json:"invalid"},{json:" ".repeat(2_000_001)},{session:"[]"},
      {session:"invalid"},{session:JSON.stringify({x:"é".repeat(82000)})},{startup:"yes"}])
      await assert.rejects(a.save(null,{...one,...patch}),/settings/);
    assert.deepEqual(await a.page.evaluate(async()=>[await indexedDB.databases(),localStorage.length,sessionStorage.length]),[[],0,0]);

    const first=await a.save(null,{...one,startup:true});
    assert.deepEqual(Object.keys(first).sort(),["id","name","revision","savedAt","startup"]);
    assert.deepEqual(await b.list(),[first]);
    await assert.rejects(b.save(null,project(" NORTH ")),/another name/);
    const loaded=await b.read(first);
    assert.deepEqual(loaded.meta,first);
    assert.equal(loaded.session,one.session);
    assert.equal(loaded.connections,null);
    assert.doesNotMatch(loaded.json,/PRIVATE_ROW/);
    const race=await Promise.allSettled([a.save(first,project("East")),b.save(first,project("West"))]);
    const winners=race.filter(r=>r.status==="fulfilled");
    assert.equal(winners.length,1);
    const current=winners[0].value;
    assert.equal(current.revision,2);
    assert.equal(current.startup,true);
    assert.equal(JSON.parse((await b.read(current)).json).name,current.name);
    await assert.rejects(a.forget(first),/changed/);
    await assert.rejects(a.read(first),/changed/);

    const second=await b.save(null,{...project("South"),startup:true});
    const saved=await a.save(current,{...one,startup:true});
    assert.equal(saved.startup,false);
    assert.deepEqual((await b.list()).filter(m=>m.startup),[second]);
    const latest=await b.save(second,{...project("South"),startup:false});
    assert.equal((await a.list()).some(m=>m.startup),false);
    await b.forget(latest);
    await assert.rejects(a.save(latest,one),/forgotten/);
    assert.deepEqual(await a.list(),[saved]);
  });

test("only native handles and approved connection metadata are persisted and can be removed",
  {timeout:60000},async t=>{
    const tab=await setup(t),{page,list,forget}=await tab();
    const actual=await page.evaluate(async payload=>{
      const folder=await navigator.storage.getDirectory();
      const handle=await folder.getFileHandle("orders.csv",{create:true});
      const blob=new File(["PRIVATE_VALUE"],"PRIVATE_FILE");
      const entry={name:"orders",handle,size:8,lastModified:0,bytes:blob};
      const connections={folder,files:[entry],fingerprint:"a".repeat(64),rows:blob};
      const meta=await recent.saveRecent(null,{...payload,connections,file:blob});
      const stored=await recent.loadRecent(meta);
      const raw=await new Promise((resolve,reject)=>{
        const open=indexedDB.open("datavibes-recent");
        open.onerror=reject;
        open.onsuccess=()=>{
          const tx=open.result.transaction(["recent","projects"]);
          const index=tx.objectStore("recent").get(meta.id);
          const data=tx.objectStore("projects").get(meta.id);
          tx.oncomplete=()=>resolve({index:index.result,data:data.result});
          tx.onabort=reject;
          open.result.close();
        };
      });
      const imitation=Object.create(FileSystemFileHandle.prototype);
      imitation.file=blob;
      const bad=[
        {folder:handle},{folder:blob},{fingerprint:"xyz"},{fingerprint:blob},
        {files:[entry,entry]},...[
          {name:"events"},{name:"other"},{name:["orders"]},{layer:["bronze"]},{layer:"sales"},
          {handle:folder},{handle:blob},{handle:imitation},{handle:{kind:"file"}},
          {size:-1},{size:blob},{lastModified:1.5},{lastModified:blob}
        ].map(patch=>({files:[{...entry,...patch}]}))
      ];
      for (const patch of bad) {
        try {
          await recent.saveRecent(meta,{...payload,connections:{...connections,...patch}});
          throw Error("Accepted invalid connection");
        } catch (error) {
          if (!error.message.includes("settings")) throw error;
        }
      }
      return {meta,index:raw.index,body:Object.keys(raw.data).sort(),connection:Object.keys(raw.data.connections).sort(),
        file:Object.keys(raw.data.connections.files[0]).sort(),serialized:JSON.stringify(raw),
        fingerprint:stored.connections.fingerprint,sameFile:await handle.isSameEntry(stored.connections.files[0].handle),
        sameFolder:await folder.isSameEntry(stored.connections.folder)};
    },project("North"));
    assert.deepEqual(actual.index,actual.meta);
    assert.deepEqual(actual.body,["connections","json","session"]);
    assert.deepEqual(actual.connection,["files","fingerprint","folder"]);
    assert.deepEqual(actual.file,["handle","lastModified","name","size"]);
    assert.doesNotMatch(actual.serialized,/PRIVATE_|orders\.csv/);
    assert.equal(actual.fingerprint,"a".repeat(64));
    assert.ok(actual.sameFile && actual.sameFolder);
    await forget(actual.meta);
    assert.deepEqual(await list(),[]);
    const count=await page.evaluate(()=>new Promise((resolve,reject)=>{
      const open=indexedDB.open("datavibes-recent");
      open.onerror=reject;
      open.onsuccess=()=>{
        const tx=open.result.transaction("projects");
        const count=tx.objectStore("projects").count();
        tx.oncomplete=()=>resolve(count.result);
        tx.onabort=reject;
        open.result.close();
      };
    }));
    assert.equal(count,0);
  });

test("a legacy file grant only binds bronze even when another schema uses the same name",
  {timeout:60000},async t=>{
    const tab=await setup(t),{page}=await tab();
    const result=await page.evaluate(async payload=>{
      const directory=await navigator.storage.getDirectory();
      const link=async file=>({name:"orders",handle:await directory.getFileHandle(file,{create:true})});
      const old=await link("old.csv"),sales={...await link("sales.csv"),layer:"sales"};
      const spec=JSON.parse(payload.json);
      spec.version=24;
      spec.schemas=["bronze","silver","gold","sales"];
      const [table]=spec.inputs;
      spec.inputs=[{...table,layer:"sales"},{...table,layer:"bronze"}];
      spec.workspace.selected="sales.orders";
      const save=files=>recent.saveRecent(null,{...payload,json:JSON.stringify(spec),connections:{folder:null,files}});
      const read=async files=>{
        const meta=await save(files);
        const stored=await recent.loadRecent(meta);
        await recent.forgetRecent(meta);
        return stored.connections.files.map(item=>[item.layer,item.handle.name]);
      };
      const both=await read([old,sales]);
      const rejected=async files=>save(files).then(()=>false,e=>e.message.includes("settings"));
      const duplicate=await rejected([old,{...old,layer:"bronze"}]);
      spec.inputs.pop();
      const stale=await rejected([old]);
      const one=await read([sales]);
      spec.version=47;
      spec.inputs.push({...table,layer:"bronze",fileCount:2});
      return {both,duplicate,stale,one,combined:await rejected([old]),mixed:await read([sales])};
    },project("Duplicate aliases"));
    assert.deepEqual(result,{both:[[undefined,"old.csv"],["sales","sales.csv"]],
      duplicate:true,stale:true,one:[["sales","sales.csv"]],combined:true,mixed:[["sales","sales.csv"]]});
  });

test("capacity, interrupted commits and blocked storage leave prior entries and startup preference intact",
  {timeout:60000},async t=>{
    const tab=await setup(t),a=await tab();
    const first=await a.save(null,{...project("North"),startup:true});
    const more=await a.page.evaluate(p=>Promise.all(Array.from({length:9},(_,i)=>recent.saveRecent(null,{...p,json:JSON.stringify({...JSON.parse(p.json),name:"West "+i})}))),project("West"));
    assert.equal(new Set(more.map(m=>m.id)).size,9);
    await assert.rejects(a.save(null,project("Extra")),/10 workspaces/);
    const original=await a.read(more[0]);
    await a.page.evaluate(()=>{
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(...args) {
        const request=put.apply(this,args);
        if (this.name==="projects") {
          request.onsuccess=()=>this.transaction.abort();
          IDBObjectStore.prototype.put=put;
        }
        return request;
      };
    });
    await assert.rejects(a.save(more[0],{...project("Stopped"),startup:true}),/Could not remember/);
    assert.deepEqual(await a.read(more[0]),original);
    assert.deepEqual((await a.list()).filter(m=>m.startup),[first]);
    await a.page.clock.setFixedTime(new Date(Date.now()+60000));
    const latest=await a.save(more[0],project("Edited"));
    const entries=await a.list();
    assert.equal(entries.length,10);
    assert.deepEqual(entries[0],latest);
    await a.page.evaluate(()=>Object.defineProperty(window,"indexedDB",{get(){throw Error("PRIVATE");}}));
    await assert.rejects(a.list(),/unavailable/);
  });
