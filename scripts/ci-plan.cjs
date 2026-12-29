const {execFileSync}=require("node:child_process");

// Only prose with no runtime, build or test consumers is eligible. For
// example, DATASETS.md supplies SQL and the training briefs ship to learners.
const prose=new Set([
  "AGENTS.md","CONTRIBUTING.md","README.md","SECURITY.md",".github/pull_request_template.md",
  ...["ARCHITECTURE","CLI","DASHBOARD-CHARTS","DBT","EVALS","JOBS-EXAMPLE","LAUNCHER",
    "LOCAL-JOBS","PLATFORM","PRODUCT","PYTHON-NOTEBOOKS","PYTHON","TRAINING",
    "WORKSPACE-LAUNCHER"].map(name=>"docs/"+name+".md")
]);

function proseOnly(raw){
  // git diff --raw -z --no-renames --no-abbrev gives a header and path per change.
  const fields=raw.split("\0");
  if(fields.pop()!=="" || !fields.length || fields.length%2)return false;
  for(let i=0;i<fields.length;i+=2){
    if(!/^:100644 100644 [0-9a-f]{40} [0-9a-f]{40} M$/.test(fields[i]) ||
      !prose.has(fields[i+1]))return false;
  }
  return true;
}

function git(...args){
  return execFileSync("git",args,{encoding:"utf8",stdio:["ignore","pipe","pipe"]});
}

function select({GITHUB_EVENT_NAME:event,GITHUB_SHA:sha,BASE_SHA:base,PR_HEAD:head},read=git){
  if(!["push","pull_request"].includes(event) || !/^[a-f0-9]{40}$/.test(base) || /^0+$/.test(base))return "full";
  try{
    const parents=read("rev-list","--parents","-1","HEAD").trim().split(" ");
    if(parents[0]!==sha || parents[1]!==base)return "full";
    if(event==="pull_request" ? parents.length!==3 || parents[2]!==head : parents.length!==2)return "full";
    const raw=read("diff","--raw","--no-renames","--no-abbrev","-z",base,"HEAD","--");
    if(proseOnly(raw))return "prose";
  }catch{
    if(require.main===module)console.error("Cannot verify a prose-only diff. Running the full suite.");
  }
  return "full";
}

if(require.main===module)console.log("mode="+select(process.env));
module.exports={select,proseOnly};
