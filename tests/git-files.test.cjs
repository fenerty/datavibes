const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {spawnSync}=require("node:child_process");
const {gitFiles,gitChanges,gitPatch}=require("../src/git-files.js");
const {checkPatch}=require("../cli/check-patch.cjs");

const id=n=>"199560cf-71ea-4fd2-9416-"+String(n).padStart(12,"0");
const queryPath="datavibes/queries/"+id(1)+".sql";
const bookPath="datavibes/notebooks/"+id(2)+"/";
function query(limit){
  const original="-- 🚲\nSELECT sum(miles)\nFROM silver.rides\nWHERE miles < "+limit+"\nORDER BY 1;";
  const source={title:"Short rides",sql:"PRIVATE working draft",original,
    parameters:[{name:"private_draft",type:"text"}],
    originalParameters:[{name:"period",type:"number",value:"PRIVATE"}]};
  return {id:id(1),type:"Query",folder:"Trips",source};
}
function book(name,short=false){
  const cells=[
    {type:"text",source:"# Rides\r\nWhy 91?"},
    {type:"sql",source:"-- Remove this\nSELECT 36",output:"PRIVATE"},
    {type:"sql",source:"SELECT ' two spaces  '",output:"PRIVATE"}
  ];
  const cellIds=[id(3),id(4),id(5)];
  if(short){cells.splice(1,1);cellIds.splice(1,1);}
  return {id:id(2),type:"Notebook",folder:"Trips",cellIds,source:{name,cells,active:0}};
}

test("Git projects only deterministic, selected definitions and retains cell identities",()=>{
  const initial=book("Example");
  const board={id:id(6),type:"Dashboard",folder:"",source:{
    name:"Summary",source:"gold.rides",filters:[],rows:["PRIVATE"],
    widgets:[{kind:"counter",title:"Trips",op:"count",measure:null,group:null,source:"gold.rides",
      sort:"value",limit:1,color:"teal",width:"third"}],
    exportSettings:{title:"PRIVATE",driver:null,widgets:[{index:0,title:"PRIVATE"}],filters:[],groups:[]}
  }};
  const input=[query(10),initial,board];
  const files=gitFiles(input);
  const patch=gitPatch(gitChanges(new Map(),files));
  assert.equal(patch,gitPatch(gitChanges(new Map(),gitFiles([...input].reverse()))));
  assert.doesNotMatch(patch,/PRIVATE|private_draft|exportSettings|\r/);
  assert.match(patch,/period/);
  assert.match(patch,/gold\.rides/);
  assert.ok(!gitPatch(gitChanges(new Map(),gitFiles([query(10)]))).includes("gold.rides"));
  assert.equal(files.get(bookPath+id(3)+".md"),"# Rides\nWhy 91?\n");
  assert.equal(files.get(bookPath+id(5)+".sql"),"SELECT ' two spaces  '\n");
  initial.source.active=2;
  input[0].source.sql="More private edits";
  assert.deepEqual(gitChanges(files,gitFiles(input)),[]);
  initial.source.cells.reverse();
  initial.cellIds.reverse();
  assert.deepEqual(gitChanges(files,gitFiles(input)).map(c=>c.path),[bookPath+"notebook.json"]);
  delete initial.cellIds;
  assert.equal(gitFiles([initial]).get(bookPath+"003.md"),"# Rides\nWhy 91?\n");
});

test("opening a saved chart on Table changes only the Git query metadata",()=>{
  const sql="SELECT day, sum(miles) AS total FROM gold.rides GROUP BY day";
  const item={id:id(1),type:"Query",folder:"Trips",source:{
    title:"Daily miles",sql,original:sql,viz:{kind:"Bar",field:"total"}
  }};
  const before=gitFiles([item]);
  item.source.viz.table=true;
  const after=gitFiles([item]);
  const metadata=queryPath.replace(/\.sql$/,".json");
  assert.deepEqual(gitChanges(before,after).map(c=>c.path),[metadata]);
  assert.deepEqual(JSON.parse(after.get(metadata)).viz,{kind:"Bar",field:"total",table:true});
});

test("changing one SQL cell to Python replaces only its source file and notebook index",()=>{
  const initial=book("Rides");
  const base=gitFiles([initial]);
  initial.source.cells[1]={type:"python",source:"miles = 91\r\npublish([{'miles': miles}])",
    trusted:true,interpreter:"PRIVATE_PATH",output:"PRIVATE_RESULT",file:"../run.cmd"};
  const next=gitFiles([initial]);
  const filename=id(4)+".py";
  assert.equal(next.get(bookPath+filename),"miles = 91\npublish([{'miles': miles}])\n");
  assert.equal(JSON.parse(next.get(bookPath+"notebook.json")).cells[1].file,filename);
  const changes=gitChanges(base,next);
  assert.deepEqual(changes.map(c=>[c.path,c.status]),[
    [bookPath+filename,"Added"],[bookPath+id(4)+".sql","Deleted"],[bookPath+"notebook.json","Modified"]]);
  const patch=gitPatch(changes);
  assert.match(patch,/new file mode 100644/);
  assert.doesNotMatch(patch,/PRIVATE_|run\.cmd|trusted|100755/);
  assert.throws(()=>gitChanges(base,new Map([[bookPath+filename+".cmd","invalid\n"]])),/Invalid/);
  initial.source.cells[1].type="shell";
  assert.throws(()=>gitFiles([initial]),/workspace/);
});

test("Git source paths reject traversal, collisions, changed patches and oversized text",()=>{
  const q=query(15),n=book("Test");
  for(const bad of ["../.git/config","../../src/app.js",id(2)+"\n",id(8).toUpperCase()]){
    assert.throws(()=>gitFiles([{...q,id:bad}]));
    assert.throws(()=>gitFiles([{...n,cellIds:[id(3),bad,id(5)]}]));
    assert.throws(()=>gitChanges(new Map(),new Map([[bad,"x\n"]])));
  }
  assert.throws(()=>gitFiles([q,q]));
  assert.throws(()=>gitFiles([{...n,cellIds:[id(3),id(3),id(5)]}]));
  assert.throws(()=>gitFiles([{...n,cellIds:[id(3)]}]));
  const changes=gitChanges(new Map(),gitFiles([q]));
  assert.throws(()=>gitPatch([...changes,...changes]));
  changes[0].patch+="\n--- a/unreviewed\n";
  assert.throws(()=>gitPatch(changes));
  assert.throws(()=>gitFiles([{...q,source:{...q.source,original:"\ud800"}}]));
  assert.throws(()=>gitChanges(new Map(),new Map([[queryPath,"🚲".repeat(2700000)+"\n"]])),/10 MiB/);
});

// These commands run only in fresh, synthetic repositories. No user config,
// templates, hooks, remotes, inherited index or working tree are needed.
function repository(t){
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),"dv-git-"));
  t.after(()=>tmp.remove());
  const cwd=path.join(tmp.path,"repo"),empty=path.join(tmp.path,"empty");
  fs.mkdirSync(cwd);
  fs.mkdirSync(empty);
  const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,HOME:tmp.path,
    GIT_CONFIG_GLOBAL:path.join(empty,"config"),GIT_CONFIG_NOSYSTEM:"1",GIT_ATTR_NOSYSTEM:"1",
    GIT_TEMPLATE_DIR:empty,GIT_TERMINAL_PROMPT:"0"};
  const git=(args,input,fail=false)=>{
    const run=spawnSync("git",["-c","core.autocrlf=false","-c","core.hooksPath="+empty,
      "-c","user.name=Local test","-c","user.email=test@example.invalid",...args],
      {env,cwd,input,encoding:"utf8",windowsHide:true,timeout:15000});
    if(run.error) throw run.error;
    if(fail) assert.ok(run.status>0,"Git unexpectedly accepted "+args.join(" "));
    else assert.equal(run.status,0,run.stderr);
    return run.stdout.trim();
  };
  git(["init","--quiet"]);
  const check=text=>{
    const patch=path.join(tmp.path,"test.patch");
    fs.writeFileSync(patch,text);
    return checkPatch(cwd,patch);
  };
  return {git,file:name=>path.join(cwd,name),root:tmp.path,check};
}

test("installed Git checks changes against a local base and leaves staging to the author",t=>{
  const {git,file,check,root}=repository(t);
  const base=gitFiles([query(15),book("Cycling")]);
  const first=gitPatch(gitChanges(new Map(),base));
  assert.equal(check(first),base.size);
  const run=spawnSync(process.execPath,[require.resolve("../cli/check-patch.cjs"),file("."),path.join(root,"test.patch")],
    {encoding:"utf8",windowsHide:true,timeout:15000});
  assert.equal(run.status,0,run.stderr);
  assert.match(run.stdout,/6 files\. No files changed/);
  assert.throws(()=>check(first.replaceAll(queryPath,"../outside.sql")));
  assert.throws(()=>check(first.replace("100644","120000")));
  assert.throws(()=>check(first+first));
  assert.throws(()=>check(first+"hidden\n"));
  git(["apply","--check"],first);
  git(["apply"],first);
  for(const [name,text] of base) assert.equal(fs.readFileSync(file(name),"utf8"),text);
  git(["add","--",...base.keys()]);
  git(["commit","-qm","Synthetic base"]);
  assert.throws(()=>check(first),/exists/);
  git(["apply","--check"],first,true);
  fs.writeFileSync(file("personal.csv"),"UNTRACKED");
  const next=gitFiles([query(20),book("Winter rides",true)]);
  const changes=gitChanges(base,next);
  const patch=gitPatch(changes);
  assert.deepEqual(changes.filter(c=>c.status==="Deleted").map(c=>c.path),[bookPath+id(4)+".sql"]);
  assert.match(patch,/-WHERE miles < 15\n\+WHERE miles < 20/);
  assert.match(patch,/Winter rides/);
  const outside=base.get(queryPath).replace("🚲","external change");
  fs.writeFileSync(file(queryPath),outside);
  assert.throws(()=>check(patch),/changed base/);
  git(["apply","--check"],patch,true);
  git(["apply"],patch,true);
  assert.equal(fs.readFileSync(file(queryPath),"utf8"),outside);
  assert.ok(fs.existsSync(file(bookPath+id(4)+".sql")));
  fs.writeFileSync(file(queryPath),base.get(queryPath)+"\n");
  assert.throws(()=>check(patch),/changed base/);
  fs.writeFileSync(file(queryPath),base.get(queryPath));
  assert.equal(check(patch),changes.length);
  git(["apply","--check"],patch);
  git(["apply"],patch);
  assert.ok(!fs.existsSync(file(bookPath+id(4)+".sql")));
  for(const [name,text] of next) assert.equal(fs.readFileSync(file(name),"utf8"),text);
  assert.equal(git(["diff","--numstat","--",queryPath]),"1\t1\t"+queryPath);
  assert.equal(git(["diff","--cached","--name-only"]),"");
  assert.equal(git(["ls-files","--others"]),"personal.csv");
  assert.equal(fs.readFileSync(file("personal.csv"),"utf8"),"UNTRACKED");
  fs.linkSync(file(queryPath),path.join(root,"other.sql"));
  assert.throws(()=>check(gitPatch(gitChanges(next,base))),/Linked/);
});

test("preflight rejects linked destinations even when installed Git allows junctions",t=>{
  const {file,root,check}=repository(t);
  const other=path.join(root,"other");
  fs.mkdirSync(other);
  fs.symlinkSync(other,file("datavibes"),process.platform==="win32"?"junction":"dir");
  const first=gitPatch(gitChanges(new Map(),gitFiles([query(15)])));
  assert.throws(()=>check(first),/Linked/);
  assert.deepEqual(fs.readdirSync(other),[]);
});
