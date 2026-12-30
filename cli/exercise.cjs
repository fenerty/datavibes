const fs = require("node:fs");
const path = require("node:path");
const files = require("./files.cjs");
const manifest = require("./manifest.cjs");
const {keyOf, recipe, parseRecipe} = require("../src/project.js");
const {inputFormat} = require("../src/input-options.js");
const {projectName} = require("../src/workspace.js");

const json = value => JSON.stringify(value,null,2) + "\n";
const inputFile = ({name,format},folder="data")=>files.parts(folder + "/" + name + "." + format).join("/");
const existing = dir=>fs.lstatSync(dir,{throwIfNoEntry:false});

// Handouts carry public inputs and required outputs only. Never copy a
// private schema registry into a starter or silently strip its namespaces.
function exerciseProject(dir) {
  const project = manifest.read(dir,undefined,{bareInputs:true});
  if (project.schemas !== undefined)
    throw Error("Training exercises currently require a manifest without a schemas list.");
  return project;
}

function newDirectory(dir) {
  if (existing(dir)) throw Error("Choose a new directory. Existing work will not be replaced.");
  fs.mkdirSync(path.dirname(dir),{recursive:true});
  fs.mkdirSync(dir);
}

const examples = {
  "high-street": dir=>require("./training/high-street.cjs").highStreet(dir),
  "parcel-run": dir=>require("./training/parcel-run.cjs").parcelRun(dir),
  daylight: dir=>require("./training/daylight.cjs").daylight(dir)
};

function exercise({dir,example,table}) {
  if (example) {
    if (!Object.hasOwn(examples,example)) throw Error("Choose a training example from " + Object.keys(examples).join(", ") + ".");
    newDirectory(dir);
    examples[example](dir);
  } else {
    const project = exerciseProject(dir);
    const names = project.views.map(keyOf);
    let selected = table ? [table] : names.filter(n=>n.startsWith("gold."));
    if (!selected.length) selected = names.slice(-1);
    if (!selected.length || selected.length > 32 || !selected.every(n=>names.includes(n)))
      throw Error("Choose a saved view with --table. An exercise supports 1 to 32 outputs.");
    const outputs = selected.map((name,i)=>({table:name,
      points:Math.floor(100/selected.length) + Number(i < 100 % selected.length)}));
    const inputs = Object.fromEntries(project.sources.map(s=>[s.name,inputFile(s,"private")]));
    const spec = {version:1,title:project.name,outputs,datasets:[{name:"Second sample",inputs}]};
    const brief = "# " + project.name + "\n\n" +
      "Describe the question, what each input row means, and which records to include.\n\n" +
      selected.map(name=>"## " + name + "\n\nDefine the grain, calculations, and edge cases for this output.").join("\n\n") + "\n";
    const config = path.join(dir,"exercise.json"), prompt = path.join(dir,"BRIEF.md");
    if (existing(config) || existing(prompt)) throw Error("Exercise files already exist. Review exercise.json and BRIEF.md.");
    fs.writeFileSync(prompt,brief,{flag:"wx"});
    fs.writeFileSync(config,json(spec),{flag:"wx"});
  }
  return {instructor:dir,next:example ? "Keep this directory private. Run pack with --out pointing to a new learner directory." :
    "Edit BRIEF.md and exercise.json, supply the private inputs, and review the public sample before packing."};
}

function shape(value,keys,label) {
  if (!value || typeof value!=="object" || Array.isArray(value) ||
    Object.keys(value).length!==keys.length || !keys.every(key=>Object.hasOwn(value,key)))
    throw Error("Expected " + label + " fields: " + keys.join(", ") + ".");
}

// Only the instructor's manifest supplies data, reference queries and points.
// Each hidden round binds all aliases, including any unchanged lookup tables.
function readExercise(dir) {
  const project = exerciseProject(dir);
  let spec;
  try { spec = JSON.parse(files.text(dir,"exercise.json",256000)); }
  catch { throw Error("Read exercise.json from a trusted instructor directory. Check its path and JSON."); }
  shape(spec,["version","title","outputs","datasets"],"exercise");
  const {version,outputs,datasets}=spec;
  if (version!==1) throw Error("Expected exercise version 1.");
  const title = projectName(spec.title);
  if (!Array.isArray(outputs) || !outputs.length || outputs.length>32)
    throw Error("Choose 1 to 32 exercise outputs.");
  const available = new Set(project.views.map(keyOf));
  let points = 0;
  for (const output of outputs) {
    shape(output,["table","points"],"output");
    if (!available.delete(output.table)) throw Error("Each output must name a distinct saved view.");
    if (!Number.isInteger(output.points) || output.points<1) throw Error("Use positive integer points.");
    points += output.points;
  }
  if (points!==100) throw Error("Distribute exactly 100 points across outputs.");
  if (!Array.isArray(datasets) || !datasets.length || datasets.length>8)
    throw Error("Supply 1 to 8 private datasets in exercise.json.");
  const rounds = [project.sources];
  const names = new Set();
  for (const dataset of datasets) {
    shape(dataset,["name","inputs"],"dataset");
    const name = projectName(dataset.name);
    if (names.has(name)) throw Error("Use a unique name for each private dataset.");
    names.add(name);
    shape(dataset.inputs,project.sources.map(s=>s.name),"dataset input");
    const sources = project.sources.map(({name,format})=>{
      const file = dataset.inputs[name];
      if (inputFormat(file)!==format)
        throw Error("Match the public file format for bronze."+name+".");
      return {name,format,path:files.input(dir,file,Number.MAX_SAFE_INTEGER)};
    });
    if (rounds.some(round=>round.every((s,i)=>fs.realpathSync(s.path)===fs.realpathSync(sources[i].path))))
      throw Error("Each private round needs at least one different input file.");
    rounds.push(sources);
  }
  return {title,outputs,rounds,reference:project.views};
}

function sameSchema() {
  let schema;
  return current=>{
    const next = JSON.stringify(current);
    if (schema && schema!==next)
      throw Error("All datasets must have the same input and reference output schemas.");
    schema=next;
  };
}

function instructions({title,outputs,inputs}) {
  return [
    "# " + title, "",
    "Read **BRIEF.md** for the assignment. Work on your own copy. You may use any additional Silver or Gold views.",
    "", "## Use the workspace", "",
    "1. Open **datavibes.html** locally. Choose **Project → Open project**, select **Starter.datavibes.json**, and choose **Review project**.",
    "2. Connect each Bronze table to its matching file below and choose **Open and run**.",
    ...inputs.map(s=>"   - **bronze."+s.name+"** → **"+s.file+"**"),
    "3. In **SQL editor**, run a SELECT. Choose **Save as view** and use the required layer and name. Repeat in dependency order.",
    "4. Choose **Save → Saved views and schemas only → Download project**. If you added annotations, the option includes them too. Send that JSON to your instructor. Only saved views count. Leave out private drafts and unrelated notes.",
    "", "## Required results", "",
    ...outputs.flatMap(out=>["**"+out.table+"** · "+out.points+" points","",
      ...out.columns.map(([name,type])=>"- "+name+" ("+type+")"),""]),
    "Names and capitalization must match. Column order and row order can differ. Repeated rows count. Use exact numeric types for money. Points for each table are divided evenly across the sample and additional private datasets.",
    "", "## Submit with an agent", "",
    "Use only these materials. Read assignment.json for column names and types. Produce one UTF-8 submission.json with a version and an ordered list of views. For example, a single helper view would look like this.",
    "", "~~~json",
    json({version:1,views:[{name:"silver.example",sql:"SELECT * FROM bronze."+inputs[0].name}]}).trim(),
    "~~~", "",
    "Include your actual solution and any helpers in dependency order. Each SQL string is one DuckDB SELECT or WITH query, up to 16,000 characters. Use qualified table names. No CREATE, external files, or scripts. Silver may read Bronze and earlier Silver views. Gold may also read earlier Gold views.",
    "", "If you already have a suitable datavibes CLI, datavibes.json is an empty starting manifest. You can return a built project instead. Never send the original input files or a whole checkout.", ""
  ].join("\n");
}

// Build from an explicit list. Even a valid instructor snapshot or manifest
// could contain solutions, filters, notes and literal answers.
async function pack({dir,out}) {
  const {title,outputs,rounds,reference} = readExercise(dir);
  const dest = files.directory(out);
  if (existing(dest)) throw Error("Choose a new learner directory for --out.");
  const brief = files.text(dir,"BRIEF.md",128000);
  if (!brief.trim()) throw Error("Write the assignment in BRIEF.md before packing.");
  const app = path.resolve(__dirname,"../dist/datavibes.html");
  if (!fs.existsSync(app)) throw Error("Run pnpm build to prepare the offline workspace.");
  const {referenceSchema} = require("./compare.cjs");
  const verify = sameSchema();
  let sample;
  for (const sources of rounds) {
    const schema = await referenceSchema({sources,reference,outputs});
    verify(schema);
    sample ??= schema;
  }
  // DuckDB can use the entire SQL expression, including literals, as the
  // default header. Publish only simple identifiers or plain labels.
  if (sample.outputs.some(o=>o.columns.some(([name])=>!/^[_\p{L}][_ \p{L}\p{N}]*$/u.test(name))))
    throw Error("Choose public column names with AS. Use letters, digits, spaces or underscores, starting with a letter or underscore.");
  const inputs = rounds[0].map(s=>({name:s.name,file:inputFile(s)}));
  const starter = recipe({sources:rounds[0],views:[]},sample.inputs.map(s=>({...s,layer:"bronze"})));
  parseRecipe(json(starter));
  const assignment = {version:1,title,inputs,outputs:outputs.map(o=>({...o,
    columns:sample.outputs.find(t=>t.table===o.table).columns}))};
  newDirectory(dest);
  const write = (file,value)=>fs.writeFileSync(path.join(dest,file),value,{flag:"wx"});
  const copy = (file,from)=>fs.copyFileSync(from,path.join(dest,file),fs.constants.COPYFILE_EXCL);
  fs.mkdirSync(path.join(dest,"data"));
  for (const source of rounds[0]) copy(inputFile(source),source.path);
  copy("datavibes.html",app);
  write("BRIEF.md",brief);
  write("assignment.json",json(assignment));
  write("datavibes.json",json({version:1,name:title,inputs,views:[]}));
  write("Starter.datavibes.json",json(starter));
  write("START-HERE.md",instructions(assignment));
  write("START-HERE.html",require("./handout.cjs").handout(assignment,brief));
  return {learner:dest,outputs:outputs.length,inputs:inputs.length,
    next:"Review the brief and sample files, then distribute only this learner directory."};
}

module.exports = {exercise,readExercise,sameSchema,pack};
