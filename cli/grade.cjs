const fs = require("node:fs");
const path = require("node:path");
const files = require("./files.cjs");
const {maxProjectBytes,maxProjectVersion,validateName} = require("../src/project.js");
const {readExercise,sameSchema} = require("./exercise.cjs");
const {compare} = require("./compare.cjs");

// A submitted directory is never a trusted project. Read its declared SQL
// files only. Single-file handoffs must carry the SQL, never local paths.
function readSubmission(arg) {
  const location = files.directory(arg);
  const stat = fs.lstatSync(location,{throwIfNoEntry:false});
  if (!stat || (!stat.isDirectory() && !stat.isFile()))
    throw Error("Choose a regular submission JSON file or CLI directory.");
  const directory = stat.isDirectory();
  const root = directory ? location : path.dirname(location);
  const file = directory ? "datavibes.json" : path.basename(location);
  if (!/\.json$/i.test(file)) throw Error("Select a JSON submission or an unpacked project directory.");
  let doc;
  try { doc = JSON.parse(files.text(root,file,maxProjectBytes)); }
  catch { throw Error("Cannot read submission. Use an unlinked UTF-8 JSON file up to 2 MB."); }
  if (!Array.isArray(doc?.views) || doc.views.length > 1024 ||
      !Number.isInteger(doc.version) || doc.version < 1 || doc.version > maxProjectVersion ||
      (directory && doc.version!==1))
    throw Error("Expected a versioned submission with up to 1,024 saved views.");
  const seen = new Set();
  let bytes = 0;
  return doc.views.map((entry,i)=>{
    try {
      let {name,layer,sql} = entry;
      if (layer === undefined && typeof name === "string" && name.split(".").length===2)
        [layer,name] = name.split(".");
      if (layer!=="silver" && layer!=="gold") throw Error();
      validateName(name);
      const id = layer + "." + name;
      if (seen.has(id)) throw Error();
      seen.add(id);
      if (directory) sql = files.sql(root,entry.file);
      else if ("file" in entry) throw Error();
      if (typeof sql!=="string" || !sql.trim() || sql.length>16000 || sql.includes("\0")) throw Error();
      bytes += Buffer.byteLength(sql);
      if (bytes>maxProjectBytes) throw Error();
      return {layer,name,sql};
    } catch {
      throw Error("Check submission view " + (i+1) +
        ". Use unique Silver or Gold names, up to 16,000 SQL characters per view and 2 MB in total. " +
        (directory ? "Choose a regular project-relative .sql file." : "Include inline SQL or submit the CLI directory."));
    }
  });
}

function score({title,outputs},rounds) {
  if (!outputs.length || rounds.length < 2 || rounds.some(round=>round.length !== outputs.length))
    throw Error("Incomplete grading result. Run the exercise again.");
  const tables = outputs.map(({table,points},i)=>{
    const statuses = rounds.map(result=>{
      if (result[i]?.table !== table || !["passed","wrong_schema","missing_output","wrong_rows","submission_error"]
        .includes(result[i].status)) throw Error("Incomplete grading result. Run the exercise again.");
      return result[i].status;
    });
    const passed = statuses.filter(status=>status==="passed").length;
    const heldOut = statuses.slice(1);
    return {table,points,earned:Math.round(100 * points * passed / statuses.length)/100,
      sample:statuses[0], privatePassed:heldOut.filter(s=>s==="passed").length,
      passed:passed === statuses.length};
  });
  const ok = tables.every(t=>t.passed);
  const earned = Math.round(tables.reduce((sum,t)=>sum+t.earned,0)*100)/100;
  return {ok,title,score:earned,possible:100,privateDatasets:rounds.length-1,tables,
    ...(!ok && {error:"Some required outputs did not pass on every dataset."})};
}

async function grade({dir,submission}) {
  const spec = readExercise(dir);
  const candidate = readSubmission(submission);
  const inspectReference = sameSchema();
  const rounds = [];
  for (const sources of spec.rounds) {
    rounds.push(await compare({sources,candidate,reference:spec.reference,outputs:spec.outputs,inspectReference}));
  }
  return score(spec,rounds);
}

function format({title,score,tables,privateDatasets}) {
  const status = {passed:"passed",missing_output:"missing view",wrong_schema:"check columns and types",
    wrong_rows:"check values and duplicates",submission_error:"could not run the submitted SQL"};
  const lines = [title + " · " + score + "/100",""];
  for (const t of tables) {
    lines.push((t.passed ? "PASS   " : "REVIEW ") + t.table + " · " + t.earned + "/" + t.points +
      " · sample " + status[t.sample] + " · private " + t.privatePassed + "/" + privateDatasets);
  }
  return lines.join("\n");
}

module.exports = {readSubmission,score,grade,format};
