const {test} = require("node:test");
const assert = require("node:assert/strict");
const {chooseFile} = require("../src/autosave-file.js");

const name = "Notebook.datavibes.json";
const base = {version:1,sample:false,inputs:[],views:[]};
const recipe = JSON.stringify(base);
const project = sql=>JSON.stringify({...base,version:2,name:"Notebook",workspace:{
  selected:"",panel:"editor",pipeline:null,others:[],active:0,chart:null,
  drafts:[{title:"New query",sql,original:""}]
}});

// Simulate a writable swap file. Only a successful close changes the target.
function fixture(t,contents="") {
  const disk = {text:contents,time:10,access:"granted",events:[]};
  const handle = {
    name,
    getFile:async()=>new File([disk.text],name,{lastModified:disk.time}),
    requestPermission({mode}) { disk.events.push("request "+mode); return disk.access; },
    queryPermission({mode}) { disk.events.push("query "+mode); return disk.access; },
    async createWritable({mode}) {
      disk.events.push(mode);
      let staged;
      return {
        async write(text) { staged=text; await disk.duringWrite?.(); },
        async abort() { disk.events.push("abort"); },
        async close() { disk.events.push("close"); disk.text=staged; disk.time++; }
      };
    }
  };
  global.window = {
    async showSaveFilePicker(options) {
      disk.events.push("save "+options.suggestedName);
      return handle;
    },
    async showOpenFilePicker() { disk.events.push("open"); return [handle]; }
  };
  t.after(()=>{delete global.window;});
  return {disk,handle};
}

test("picker cancellation, unsafe names and unrecognized projects never open a writer",async t=>{
  const {disk,handle}=fixture(t);
  await assert.rejects(chooseFile(name,true),/valid datavibes project/);
  handle.name="unrelated.json";
  await assert.rejects(chooseFile(name),/datavibes\.json/);
  handle.name=name;
  disk.text='{"private":"SECRET"}';
  await assert.rejects(chooseFile(name),/valid datavibes project/);
  disk.text="x".repeat(2_000_001);
  await assert.rejects(chooseFile(name,true),/2 MB/);
  assert.deepEqual(disk.events,["open","save "+name,"save "+name,"open"]);
  window.showSaveFilePicker=async()=>{throw new DOMException("SECRET","AbortError");};
  assert.equal(await chooseFile(name),null);
  window.showSaveFilePicker=undefined;
  await assert.rejects(chooseFile(name),/Download a project/);
});

test("new projects start from a gesture, preserve incomplete SQL and recheck access without prompting",async t=>{
  const {disk}=fixture(t);
  const selecting=chooseFile(name);
  assert.deepEqual(disk.events,["save "+name]);
  const target=await selecting;
  assert.equal(target.existing,false);
  assert.equal(target.name,name);
  for (const invalid of ["{",recipe,project("x".repeat(16001))])
    await assert.rejects(target.write(invalid),/Check the workspace/);
  assert.equal(disk.text,"");
  await target.write(project("SELECT "));
  assert.equal(disk.text,project("SELECT "));
  await target.write(project("SELECT 'é'"));
  disk.access="prompt";
  await assert.rejects(target.write(project("SELECT 3")),/access was lost/);
  assert.equal(disk.text,project("SELECT 'é'"));
  assert.deepEqual(disk.events,["save "+name,"query readwrite","exclusive","close",
    "query readwrite","exclusive","close","query readwrite"]);
  disk.access="granted";
  await assert.rejects(target.write(project("")),/stopped/);
});

test("open a prior project for inspection and request write access only at explicit confirmation",async t=>{
  const {disk}=fixture(t,recipe);
  const target=await chooseFile(name,true);
  assert.equal(target.existing,true);
  assert.deepEqual(disk.events,["open"]);
  const confirmed=target.write(project("SELECT 1"));
  assert.deepEqual(disk.events,["open","request readwrite"]);
  await confirmed;
  const second=await chooseFile(name,true);
  disk.access="denied";
  await assert.rejects(second.write(project("")),/access was lost/);
  assert.equal(disk.text,project("SELECT 1"));
  assert.equal((await chooseFile(name)).existing,true);
});

test("a content-only or timestamp-only change prevents the next write",async t=>{
  const {disk}=fixture(t,project("SELECT 1"));
  const a=await chooseFile(name,true);
  disk.text=project("SELECT 2");
  await assert.rejects(a.write(project("")),/changed outside/);
  const b=await chooseFile(name,true);
  disk.time++;
  await assert.rejects(b.write(project("")),/changed outside/);
  assert.equal(disk.text,project("SELECT 2"));
  assert.ok(!disk.events.includes("exclusive"));
});

test("interrupted and conflicting writes abort before close and redact native messages",async t=>{
  const {disk}=fixture(t,recipe);
  const stopped=await chooseFile(name,true);
  const entered=Promise.withResolvers(), release=Promise.withResolvers();
  disk.duringWrite=()=>{entered.resolve();return release.promise;};
  const pending=stopped.write(project(""));
  await entered.promise;
  stopped.stop();
  assert.equal(disk.events.at(-1),"abort");
  release.resolve();
  await assert.rejects(pending,/stopped/);
  const failed=await chooseFile(name,true);
  disk.duringWrite=()=>{throw Error("SECRET");};
  await assert.rejects(failed.write(project("")),e=>!e.message.includes("SECRET") && /free space/.test(e.message));
  assert.equal(disk.text,recipe);
  const changed=await chooseFile(name,true);
  disk.duringWrite=()=>{disk.text=project("SELECT 2");};
  await assert.rejects(changed.write(project("")),/changed outside/);
  assert.equal(disk.text,project("SELECT 2"));
  assert.equal(disk.events.filter(event=>event==="abort").length,3);
  assert.ok(!disk.events.includes("close"));
});

test("same-origin writers serialize and reject a stale tab even without native file locks",async t=>{
  const {disk}=fixture(t,recipe);
  let queue=Promise.resolve();
  window.navigator={locks:{request(key,fn){
    assert.equal(key,"datavibes-autosave");
    return queue=queue.then(fn);
  }}};
  const a=await chooseFile(name,true), b=await chooseFile(name,true);
  const writing=a.write(project("SELECT 1"));
  const stale=b.write(project("SELECT 2"));
  await assert.rejects(a.write(project("")),/finish/);
  await writing;
  await assert.rejects(stale,/changed outside/);
  assert.equal(disk.text,project("SELECT 1"));
  assert.equal(disk.events.filter(event=>event==="close").length,1);
});
