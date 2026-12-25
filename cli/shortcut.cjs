const fs = require("node:fs");
const path = require("node:path");
const files = require("./files.cjs");
const {interpreter} = require("./python-process.cjs");
const {localJob} = require("./local-job.cjs");

const windows = process.platform === "win32";

function quote(file) {
  if (windows) {
    // cmd.exe expands percent expressions even inside double quotes.
    // A narrow character set also avoids code-page dependent conversions.
    if (!/^[a-z]:[\\/][a-z0-9._ ()\\/-]+$/i.test(file) || /[\\/]$/.test(file))
      throw Error("Use simple local Windows paths for the shortcut, project and executables.");
    return '"' + file + '"';
  }
  if (/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(file))
    throw Error("Remove control characters from shortcut paths.");
  return "'" + file.replaceAll("'", "'\\''") + "'";
}

function outside(root, file) {
  const relative = path.relative(root, file);
  return relative === ".." || relative.startsWith(".."+path.sep) || path.isAbsolute(relative);
}

function createShortcut(opts) {
  if (opts.trust !== true) throw Error("Review the job and supply --trust to create a shortcut.");
  const ext = windows ? ".cmd" : ".command";
  const {out} = opts;
  if (typeof out !== "string" || !out.endsWith(ext) ||
      !/^[a-z0-9][a-z0-9 _-]{0,79}$/i.test(out.slice(0,-ext.length)))
    throw Error('Choose a simple shortcut filename with --out "Start orders'+ext+'".');
  const dist = path.resolve(__dirname,"../dist");
  if (!fs.lstatSync(dist,{throwIfNoEntry:false})?.isDirectory())
    throw Error("Run pnpm build in a trusted checkout with a regular dist directory.");
  const output = files.output(dist,out,ext,false,[]);
  const dir = files.directory(opts.dir);
  const root = fs.realpathSync(dir);
  const python = interpreter(dir,opts.python);
  const node = process.execPath;
  const cli = path.join(__dirname,"datavibes.cjs");
  for (const file of [python,node,cli,dist]) {
    if (!outside(dir,file) || !outside(root,fs.realpathSync(file)))
      throw Error("Keep the interpreter and datavibes checkout outside the job directory.");
  }
  const {fingerprint} = localJob({...opts,dir,python});
  const command = quote(node)+" "+quote(cli)+" launch "+quote(root)+
    " --trust --python "+quote(python)+" --pin "+fingerprint;
  if (windows && command.length > 8191) throw Error("Shorten the Windows shortcut paths.");
  const script = windows ?
    "@echo off\r\nsetlocal DisableDelayedExpansion\r\n"+command+"\r\nif not errorlevel 1 exit /b 0\r\npause\r\nexit /b 1\r\n" :
    "#!/bin/sh\nexec "+command+"\n";
  if (windows) files.publish(output,script,false);
  else {
    // Grant execute permission only to the completed file we just created.
    const fd = fs.openSync(output,"wx",0o600);
    try {
      fs.writeFileSync(fd,script);
      fs.fchmodSync(fd,0o700);
    } finally { fs.closeSync(fd); }
  }
  return {output};
}

module.exports = {createShortcut};
