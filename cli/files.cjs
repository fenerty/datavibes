const fs = require("node:fs");
const path = require("node:path");
const {randomUUID} = require("node:crypto");

function directory(arg) {
  if (!arg || /^[\\/]{2}/.test(arg) || /^[a-z]+:\/\//i.test(arg))
    throw Error("Select a local project directory.");
  return path.resolve(arg);
}

// Manifest paths are portable, relative, regular files. Never follow links
// in an untrusted manifest. The caller chooses and controls the root.
function parts(file) {
  if (typeof file !== "string" || !file || file.length > 1024 ||
      /[\\:*?"<>|\x00-\x1f]/.test(file) ||
      file.split("/").some(part => !part || /[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i.test(part)))
    throw Error("Use relative filenames with / and no parent or device paths.");
  return file.split("/");
}

function input(dir, file, maxBytes) {
  let current = dir;
  const segments = parts(file);
  for (const [i, part] of segments.entries()) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current);
    if (i + 1 < segments.length) {
      if (!stat.isDirectory()) throw Error("Expected a project subdirectory for " + file);
    } else {
      if (!stat.isFile() || stat.nlink !== 1) throw Error("Expected a regular unlinked project file for " + file);
      if (!stat.size || stat.size > maxBytes) throw Error("Empty or oversized file: " + file);
    }
  }
  const relative = path.relative(fs.realpathSync(dir), fs.realpathSync(current));
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative))
    throw Error("File outside the project directory.");
  return current;
}

function text(dir, file, limit) {
  return new TextDecoder("utf-8", {fatal:true}).decode(fs.readFileSync(input(dir, file, limit)));
}

function sql(dir, file) {
  if (typeof file !== "string" || !/\.sql$/i.test(file)) throw Error("Choose a .sql file.");
  const value = text(dir, file, 64000);
  if (!value.trim() || value.length > 16000) throw Error(file + " needs 1 to 16,000 characters of SQL.");
  return value;
}

function output(dir, file, extension, replace, sources) {
  if (parts(file).length !== 1 || !file.endsWith(extension) || file.length === extension.length)
    throw Error("Choose a filename ending in " + extension + " in the project root.");
  const dest = path.join(dir, file);
  if (sources.some(s => s.path.toLowerCase() === dest.toLowerCase()))
    throw Error("Cannot replace a Bronze input.");
  const stat = fs.lstatSync(dest, {throwIfNoEntry:false, bigint:true});
  if (stat) {
    if (!replace) throw Error("File already exists. Choose another --out or use --replace.");
    if (!stat.isFile() || stat.nlink !== 1n) throw Error("Cannot replace a linked or non-regular file.");
    for (const {path:source} of sources) {
      const {dev, ino} = fs.statSync(source, {bigint:true});
      if (dev === stat.dev && ino === stat.ino) throw Error("Cannot replace a Bronze input.");
    }
  }
  return dest;
}

function publish(dest, bytes, replace) {
  // Complete the write in the same directory first. An exclusive link
  // also protects a new output from a second simultaneous build.
  const tmp = path.join(path.dirname(dest), ".datavibes-" + randomUUID() + ".tmp");
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    try { fs.writeFileSync(fd, bytes); }
    finally { fs.closeSync(fd); }
    if (replace) fs.renameSync(tmp, dest);
    else fs.linkSync(tmp, dest);
  } finally {
    try { fs.unlinkSync(tmp); }
    catch (e) { if (e.code !== "ENOENT") throw e; }
  }
}

module.exports = {directory, parts, input, text, sql, output, publish};
