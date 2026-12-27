// Check just the paths named by our full-context patch. Never run Git,
// modify the checkout, inspect unrelated files or print source contents.
const fs=require("node:fs");
const path=require("node:path");
const {directory}=require("./files.cjs");
const {gitPatch,maxGitChanges}=require("../src/git-files.js");

function fail(){
  throw Error("Choose an intact, unmodified Datavibes Git patch.");
}

// Accept exactly the browser writer's format, including order and context.
// Validate every path before using any of them on disk.
function parse(text){
  if(!text.endsWith("\n")) fail();
  const blocks=("\n"+text.slice(0,-1)).split("\ndiff --git ",maxGitChanges+2);
  if(blocks.shift()!=="" || !blocks.length || blocks.length>maxGitChanges) fail();
  const changes=blocks.map(block=>{
    // At most two 16,000-character sources plus the unified file header.
    const lines=block.split("\n",33000);
    const name=lines[0].split(" ",1)[0].slice(2);
    const body=lines.findIndex(line=>line.startsWith("@@ "));
    if(body<3 || body>4 || lines.length===33000) fail();
    const old=[],next=[];
    for(const line of lines.slice(body+1)){
      if(line[0]===" " || line[0]==="-") old.push(line.slice(1));
      if(line[0]===" " || line[0]==="+") next.push(line.slice(1));
    }
    return {path:name,before:old.length?old.join("\n")+"\n":undefined,
      after:next.length?next.join("\n")+"\n":undefined,patch:"diff --git "+block+"\n"};
  });
  if(gitPatch(changes)!==text) fail();
  return changes;
}

function checkPatch(repo,file){
  const root=directory(repo),patch=directory(file);
  if(!fs.lstatSync(root).isDirectory() || !fs.lstatSync(path.join(root,".git")).isDirectory())
    throw Error("Use a dedicated, unlinked Git checkout.");
  const stat=fs.lstatSync(patch);
  if(!stat.isFile() || stat.nlink!==1 || stat.size>48*1024*1024) fail();
  const text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(fs.readFileSync(patch));
  const changes=parse(text);
  for(const {path:name,before} of changes){
    const parts=name.split("/");
    let target=root;
    for(const part of parts.slice(0,-1)){
      target=path.join(target,part);
      const parent=fs.lstatSync(target,{throwIfNoEntry:false});
      if(parent && !parent.isDirectory()) throw Error("Linked or conflicting directory for "+name);
    }
    target=path.join(target,parts.at(-1));
    const found=fs.lstatSync(target,{throwIfNoEntry:false});
    if(before===undefined){
      if(found) throw Error("File already exists for "+name);
    }else if(!found?.isFile() || found.nlink!==1 || found.size!==Buffer.byteLength(before) ||
      !fs.readFileSync(target).equals(Buffer.from(before))){
      throw Error("Linked, missing or changed base file for "+name);
    }
  }
  return changes.length;
}

if(require.main===module){
  try{
    if(process.argv.length!==4) throw Error("Run node cli/check-patch.cjs REPO PATCH");
    const n=checkPatch(...process.argv.slice(2));
    console.log("Checked paths and base contents for "+n+(n===1?" file.":" files.")+" No files changed.");
  }catch(error){
    console.error(error.code?"Could not read the local checkout or patch.":error.message);
    process.exitCode=1;
  }
}
module.exports={checkPatch};
