import {sourceFor,changedSpan,maxArchiveBytes} from "./version-source.js";

// Never use a document name, logical folder or supplied file name as a path.
const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid=value=>typeof value==="string" && idPattern.test(value);
const extensions={text:"md",sql:"sql",python:"py"};
const maxFiles=3500;
export const maxGitChanges=maxFiles*2;
const tooLarge="Choose fewer documents. Each side of a Git review can contain up to 10 MiB of source files.";

function validPath(path){
  if(typeof path!=="string" || path.length>120) return false;
  const [root,kind,file,cell,...extra]=path.split("/");
  if(root!=="datavibes" || !file || extra.length) return false;
  if(kind==="notebooks"){
    if(!uuid(file) || !cell) return false;
    if(cell==="notebook.json") return true;
    const [id,ext,...more]=cell.split(".");
    return !more.length && (uuid(id) || /^(00[1-9]|0[1-9]\d|100)$/.test(id)) &&
      Object.values(extensions).includes(ext);
  }
  const [id,ext,...more]=file.split(".");
  return cell===undefined && !more.length && uuid(id) &&
    (kind==="queries" && (ext==="sql" || ext==="json") || kind==="dashboards" && ext==="json");
}

function validate(path,text) {
  if(!validPath(path) || typeof text!=="string" || !text.endsWith("\n") ||
    text.length>maxArchiveBytes || /[\0\r\uD800-\uDFFF]/u.test(text))
    throw Error("Invalid Git source file. Check the document IDs and text.");
}

const bytes=text=>new TextEncoder().encode(text).length;
const json=value=>JSON.stringify(value,null,2)+"\n";
function code(value){
  const text=value.replace(/\r\n?/g,"\n");
  return text.endsWith("\n")?text:text+"\n";
}

// Each selected definition is independent. Moving a document changes its
// metadata, while reordering identified cells only changes the notebook index.
export function gitFiles(items){
  if(!Array.isArray(items) || items.length>1100) throw Error(tooLarge);
  const files=new Map(),ids=new Set();
  let size=0;
  function unique(id){
    if(!uuid(id) || ids.has(id)) throw Error("Invalid or duplicate Git source ID.");
    ids.add(id);
    return id;
  }
  function add(path,text){
    validate(path,text);
    if(files.has(path)) throw Error("Duplicate Git source file.");
    size+=bytes(text);
    if(size>maxArchiveBytes || files.size>=maxFiles) throw Error(tooLarge);
    files.set(path,text);
  }
  for(const {id,type,source,folder,cellIds} of items){
    unique(id);
    if(typeof folder!=="string" || folder.length>8400) throw Error("Invalid workspace folder.");
    const doc=sourceFor(type,source);
    const meta={format:1,name:doc.title??doc.name,folder,parameters:doc.parameters};
    if(type==="Query"){
      const root="datavibes/queries/"+id;
      add(root+".sql",code(doc.original));
      add(root+".json",json({...meta,querySchema:doc.originalQuerySchema,viz:doc.viz}));
    }else if(type==="Notebook"){
      if(cellIds!==undefined && (!Array.isArray(cellIds) || cellIds.length!==doc.cells.length))
        throw Error("Check the notebook cell IDs.");
      const root="datavibes/notebooks/"+id+"/";
      const cells=doc.cells.map(({type,source,title,viz},i)=>{
        const key=cellIds?unique(cellIds[i]):String(i+1).padStart(3,"0");
        const file=key+"."+extensions[type];
        add(root+file,code(source));
        return {file,title,viz};
      });
      add(root+"notebook.json",json({...meta,cells}));
    }else{
      const {source,widgets,filters,pages,datasets,calculations,applyMode}=doc;
      add("datavibes/dashboards/"+id+".json",json({...meta,source,widgets,filters,pages,datasets,calculations,applyMode}));
    }
  }
  return new Map([...files].sort(([a],[b])=>a<b?-1:a>b?1:0));
}

// Include the whole old file so local preflight can compare every byte.
// Each deletion has its own explicit file header and removed lines.
function hunk(path,before,after){
  const a="a/"+path,b="b/"+path;
  const range=count=>count?"1,"+count:"0,0";
  const count=text=>text?text.split("\n").length-1:0;
  const old=count(before),next=count(after);
  const header=["diff --git "+a+" "+b];
  if(!old) header.push("new file mode 100644");
  if(!next) header.push("deleted file mode 100644");
  header.push("--- "+(old?a:"/dev/null"),"+++ "+(next?b:"/dev/null"),
    "@@ -"+range(old)+" +"+range(next)+" @@");
  const lines=(prefix,values)=>values.length?prefix+values.join("\n"+prefix)+"\n":"";
  const start=header.join("\n")+"\n";
  if(!old) return start+"+"+after.slice(0,-1).replaceAll("\n","\n+")+"\n";
  if(!next) return start+"-"+before.slice(0,-1).replaceAll("\n","\n-")+"\n";
  const [[head,removed,tail],[,added]]=changedSpan(before.slice(0,-1),after.slice(0,-1));
  return start+lines(" ",head)+lines("-",removed)+lines("+",added)+lines(" ",tail);
}

export function gitChanges(base,current){
  for(const files of [base,current]){
    if(!(files instanceof Map) || files.size>maxFiles) throw Error(tooLarge);
    let size=0;
    for(const [path,text] of files){
      validate(path,text);
      size+=bytes(text);
      if(size>maxArchiveBytes) throw Error(tooLarge);
    }
  }
  const changes=[];
  for(const path of [...new Set([...base.keys(),...current.keys()])].sort()){
    const before=base.get(path),after=current.get(path);
    if(before===after) continue;
    const status=before===undefined?"Added":after===undefined?"Deleted":"Modified";
    changes.push({path,before,after,status,patch:hunk(path,before,after)});
  }
  return changes;
}

export function gitPatch(changes){
  const paths=new Set();
  let previous=0,current=0;
  if(changes.length>maxGitChanges) throw Error(tooLarge);
  return changes.map(({path,before,after,patch})=>{
    if(before!==undefined) validate(path,before);
    if(after!==undefined) validate(path,after);
    previous+=before?bytes(before):0;
    current+=after?bytes(after):0;
    if(previous>maxArchiveBytes || current>maxArchiveBytes) throw Error(tooLarge);
    if(paths.has(path) || before===after || patch!==hunk(path,before,after))
      throw Error("Git changes no longer match the review.");
    paths.add(path);
    return patch;
  }).join("");
}
