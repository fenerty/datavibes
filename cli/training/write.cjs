const fs = require("node:fs");
const path = require("node:path");
const files = require("../files.cjs");

// Trusted built-ins only. Do not discover templates from a directory or
// follow references in an instructor or learner project.
function writeExercise(dir, example, csv) {
  const source = path.join(__dirname, example);
  const {views} = JSON.parse(fs.readFileSync(path.join(source,"datavibes.json"),"utf8"));
  for (const folder of ["data","private","silver","gold"])
    fs.mkdirSync(path.join(dir,folder));
  for (const file of ["BRIEF.md","datavibes.json","exercise.json",...views.map(v=>v.file)]) {
    const from = files.input(source,file,2_000_000);
    fs.copyFileSync(from,path.join(dir,file),fs.constants.COPYFILE_EXCL);
  }
  for (const [file,contents] of Object.entries(csv))
    fs.writeFileSync(path.join(dir,...files.parts(file)),contents,{flag:"wx"});
}

module.exports = {writeExercise};
