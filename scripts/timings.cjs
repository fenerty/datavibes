const {basename}=require("node:path");

// Consume Node's structured events alongside the standard spec reporter.
// Report cumulative time per file, excluding nested events and skipped tests.
module.exports=async function* timings(events){
  const files=new Map();
  for await(const {type,data} of events){
    if(type!=="test:pass" && type!=="test:fail")continue;
    if(data.nesting!==0 || data.skip || !data.file)continue;
    const ms=data.details?.duration_ms;
    if(Number.isFinite(ms))files.set(data.file,(files.get(data.file)||0)+ms);
  }
  yield "\nSlowest files by summed test duration (files run concurrently)\n";
  for(const [file,ms] of [...files].sort((a,b)=>b[1]-a[1]).slice(0,15)){
    yield `  ${(ms/1000).toFixed(2).padStart(8)} s  ${basename(file)}\n`;
  }
};
