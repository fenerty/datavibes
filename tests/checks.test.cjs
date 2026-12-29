const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {select,proseOnly}=require("../scripts/ci-plan.cjs");
const {groups,choose}=require("../scripts/test-suite.cjs");

const base="a".repeat(40),head="b".repeat(40),merge="c".repeat(40);
const header=`:100644 100644 ${base} ${head} M\0`;
const change=file=>header+file+"\0";
const docs=change("README.md")+change("docs/CLI.md");

test("only modifications to known prose can use reduced checks",()=>{
  assert.ok(proseOnly(docs));
  for(const name of [
    "docs/DATASETS.md","docs/new.md","cli/training/x/BRIEF.md","cli/examples/high-street/README.md",
    "readme.md","README.md\n","docs/CLI.md\tsrc/app.js",".github/workflows/checks.yml",
    "site/guide/index.html","tests/checks.test.cjs","pnpm-lock.yaml","scripts/build.cjs","src/app.js"
  ])assert.equal(proseOnly(docs+change(name)),false,name);
  for(const raw of ["",docs.slice(0,-1),docs+header,docs.replace("100644","120000"),
    docs.replace("100644 100644","100644 100755"),...["A","D","R100","T"].map(k=>docs.replace(" M"," "+k))]){
    assert.equal(proseOnly(raw),false);
  }
});

test("the diff must cover the exact event base and checkout on PRs and main",()=>{
  const pull={GITHUB_EVENT_NAME:"pull_request",GITHUB_SHA:merge,BASE_SHA:base,PR_HEAD:head};
  const push={GITHUB_EVENT_NAME:"push",GITHUB_SHA:merge,BASE_SHA:base};
  const read=(parents,changes=docs)=>(cmd,...args)=>{
    if(cmd==="rev-list")return parents+"\n";
    assert.equal(cmd,"diff");
    assert.deepEqual(args.slice(-3),[base,"HEAD","--"]);
    return changes;
  };
  const pr=read([merge,base,head].join(" ")),main=read([merge,base].join(" "));
  assert.equal(select(pull,pr),"prose");
  assert.equal(select(push,main),"prose");
  assert.equal(select(pull,main),"full");
  assert.equal(select(push,pr),"full");
  assert.equal(select(push,read(merge+" "+base,docs+change("src/app.js"))),"full");
  assert.equal(select(push,read(merge)),"full");
  assert.equal(select(push,()=>{throw Error("missing base");}),"full");
  for(const patch of [{PR_HEAD:merge},{BASE_SHA:head},{GITHUB_SHA:head},{BASE_SHA:"0".repeat(40)},
    {BASE_SHA:"--help"},{GITHUB_EVENT_NAME:"other"}])assert.equal(select({...pull,...patch},pr),"full");
});

test("full jobs partition every test once, including unweighted additions",()=>{
  const files=fs.globSync("*.test.cjs",{cwd:__dirname}).sort();
  assert.deepEqual(choose("all"),files);
  files.push("future case.test.cjs");
  const all=choose("all",files);
  const lanes=["1","2","3"].map(n=>choose(n,files));
  assert.ok(lanes.every(l=>l.length>0));
  assert.deepEqual(lanes.flat().sort(),[...files].sort());
  assert.deepEqual(all,files);
  assert.deepEqual(groups([...files].reverse()),lanes);
  const smoke=choose("prose",files);
  assert.deepEqual(smoke,["checks","license","pages","workflow-results"].map(x=>x+".test.cjs"));
  for(const file of smoke)assert.ok(lanes[0].includes(file));
  for(const bad of [undefined,"0","4",""])assert.throws(()=>choose(bad,files));
});
