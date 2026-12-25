const fs = require("node:fs");
const path = require("node:path");
const {spawn} = require("node:child_process");

const windows = process.platform === "win32";
const missing = "Choose a trusted Python 3 executable outside the project with --python and its absolute path.";
const local = file => path.isAbsolute(file) && !/^[\\/]{2}/.test(file) &&
  (!windows || /^[a-z]:[\\/]/i.test(file));

function inside(dir, file) {
  const rel = path.relative(dir, file);
  return rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
}

// Resolve before changing cwd. In particular, Windows must never search a
// task's working directory for an executable. Preserve virtualenv symlinks.
function interpreter(dir, python) {
  const root = fs.realpathSync(dir);
  const names = windows ? ["python.exe", "python3.exe"] : ["python3", "python"];
  const candidates = python !== undefined ? [python] :
    (process.env.PATH || "").split(path.delimiter).filter(local)
      .flatMap(folder => names.map(name => path.join(folder, name)));
  for (const file of candidates) {
    if (typeof file !== "string" || !local(file) || inside(dir, file)) continue;
    if (windows && (!file.toLowerCase().endsWith(".exe") || /[\\/]Microsoft[\\/]WindowsApps[\\/]/i.test(file))) continue;
    try {
      if (inside(root, fs.realpathSync(file)) || inside(root, fs.realpathSync(path.dirname(file)))) continue;
      if (!fs.statSync(file).isFile()) continue;
      fs.accessSync(file, fs.constants.X_OK);
      return file;
    } catch { /* Continue to the next absolute PATH directory. */ }
  }
  throw Error(missing);
}

// Only a caller-reviewed interpreter and script may enter this path.
// Isolated mode and a small environment prevent accidental imports and
// credential inheritance. Trusted Python still has the caller's privileges.
function execute({dir, executable, script, output, inputs, signal}, timeout = 60000) {
  const env = {};
  for (const key of ["SystemRoot","TEMP","TMP","TMPDIR","LANG","LC_ALL","HOME","USERPROFILE"])
    if (process.env[key]) env[key] = process.env[key];
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ["-I","-B",script,output,...inputs], {
      cwd:dir, env, windowsHide:true, shell:false, stdio:"ignore", signal, timeout, killSignal:"SIGKILL"
    });
    let failed=false;
    child.on("error", () => {failed=true;});
    child.once("close", (code, signal) => {
      if (failed) reject(Error("Could not start Python or execution stopped. " + missing));
      else if (signal === "SIGKILL") reject(Error("Python task exceeded the time limit or was stopped."));
      else if (code !== 0) reject(Error("Python task failed. Check the script and interpreter in a private terminal."));
      else resolve();
    });
  });
}

module.exports = {interpreter, execute};
