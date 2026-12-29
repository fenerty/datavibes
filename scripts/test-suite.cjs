const {readdirSync}=require("node:fs");
const {spawnSync}=require("node:child_process");

// Approximate seconds for longer files from six full Linux runs. Estimates
// only affect ordering. A new file always joins the full suite automatically.
const weights=new Map(Object.entries({
  objects:138,"remembered-browser":102,"saving-browser":95,"input-options-browser":82,
  "pipeline-files":82,"catalog-cli":70,"catalog-browser":66,engine:59,"sql-editor":57,
  training:50,"dashboard-refresh":45,notebooks:44,"pipeline-branches":44,eval:42,cli:41,
  "connected-workspace":37,resume:37,"active-statement-browser":33,compare:32,
  "pipeline-inputs":32,"chart-dashboard":31,python:31,"version-history":27,
  "query-tabs-browser":26,"notebook-replace-browser":25,"folder-browser":24,
  "project-browser":24,"dashboard-browser":21,"dashboard-pages-browser":21,
  "job-repair-browser":21,"multiple-measures":21,"editor-iteration":20,workspace:20,
  "import-preview":19,"folder-project":18,"editor-shortcuts":16
}).map(([name,cost])=>[name+".test.cjs",cost]));

const smoke=["checks","license","pages","workflow-results"].map(name=>name+".test.cjs");

function groups(files){
  const lanes=Array.from({length:3},()=>({time:0,files:[]}));
  const cost=file=>weights.get(file)??8;
  // Sort names first so a tie never depends on filesystem enumeration order.
  for(const file of [...files].sort().sort((a,b)=>cost(b)-cost(a))){
    // The first main job also stages the site and offline file. Its own
    // copy must pass all packaging checks before either can be uploaded.
    const target=smoke.includes(file)?lanes[0]:lanes.reduce((a,b)=>a.time<=b.time?a:b);
    target.files.push(file);
    target.time+=cost(file);
  }
  return lanes.map(l=>l.files);
}

function choose(lane,files=readdirSync("tests").filter(file=>file.endsWith(".test.cjs")).sort()){
  if(lane==="all")return files;
  if(lane==="prose")return smoke;
  if(!["1","2","3"].includes(lane))throw Error("Expected all, prose, 1, 2 or 3");
  return groups(files)[Number(lane)-1];
}

if(require.main===module){
  const lane=process.argv[2];
  const files=choose(lane);
  if(!files.length)throw Error("No test files selected");
  console.log("Suite",lane,"·",files.length,"files");
  const result=spawnSync(process.execPath,[
    "--test","--test-reporter=spec","--test-reporter-destination=stdout",
    "--test-reporter=./scripts/timings.cjs","--test-reporter-destination=stderr",
    ...files.map(file=>"tests/"+file)
  ],{stdio:"inherit"});
  if(result.error)throw result.error;
  process.exitCode=result.status??1;
}
module.exports={groups,choose};
