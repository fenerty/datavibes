const fs = require("node:fs");
const path = require("node:path");
const {randomUUID} = require("node:crypto");
const files = require("./files.cjs");
const manifest = require("./manifest.cjs");
const {interpreter, execute} = require("./python-process.cjs");
const {withSession, QueryError} = require("./runner.cjs");
const {maxProjectBytes} = require("../src/project.js");
const {runQuality} = require("../src/catalog-model.js");

function outputFolder(dir, create) {
  const data = path.join(dir, "data");
  const folder = path.join(data, "python");
  if (!fs.lstatSync(data, {throwIfNoEntry:false})?.isDirectory())
    throw Error("Use the regular data directory created by init.");
  if (create && !fs.existsSync(folder)) fs.mkdirSync(folder, {mode:0o700});
  if (!fs.lstatSync(folder).isDirectory())
    throw Error("Expected a regular data/python directory.");
  return folder;
}

function stamp(file) {
  const {dev, ino, size, mtimeNs, ctimeNs} = fs.lstatSync(file, {bigint:true});
  return [dev, ino, size, mtimeNs, ctimeNs].join(":");
}

function plan({dir, file, table, python, input, format = "csv", replace = false}) {
  if (!/^bronze\.[a-z_][a-z0-9_]{0,62}$/.test(table) || !["csv","parquet"].includes(format))
    throw Error("Choose --table bronze.name and --format csv or parquet.");
  if (typeof file !== "string" || !file.endsWith(".py")) throw Error("Choose a trusted .py script with --file.");
  const script = files.input(dir, file, 1_000_000);
  if (fs.readFileSync(script).includes(0)) throw Error("Choose a Python source file.");
  const executable = interpreter(dir, python);
  const original = manifest.source(dir);
  const {sources} = manifest.read(dir, original, {bareInputs:true,allowEmpty:true,generatedInputs:[table]});
  const doc = JSON.parse(original);
  const name = table.slice(7);
  const filename = name + "." + format;
  const relative = "data/python/" + filename;
  files.parts(relative);
  const previous = doc.inputs.find(s => s.name === name);
  if (previous && (!replace || previous.file !== relative))
    throw Error("Only refresh the same data/python mapping and format using --replace.");
  if (!previous && replace) throw Error("Use --replace only to refresh an existing Python mapping.");
  const dependsOn = input === undefined ? [] : input.split(",");
  if (new Set(dependsOn).size !== dependsOn.length || dependsOn.includes(table))
    throw Error("Choose distinct Bronze dependencies other than the output.");
  const inputs = dependsOn.map(key => {
    const source = sources.find(s => "bronze." + s.name === key);
    if (!source) throw Error("Choose --input from the project's existing Bronze tables.");
    return source.path;
  });
  const folder = outputFolder(dir, true);
  const others = sources.filter(s => s.name !== name);
  const destination = () => files.output(outputFolder(dir, false), filename, "." + format, replace, others);
  const dest = destination();
  const prior = previous ? stamp(dest) : null;
  const mapping = previous || {name, file:relative};
  if (!previous) doc.inputs.push(mapping);
  const updated = JSON.stringify(doc, null, 2) + "\n";
  if (!previous && Buffer.byteLength(updated) > maxProjectBytes) throw Error("Keep datavibes.json within 2 MB.");

  // Validate the complete candidate with the stage as its sole new binding.
  const stage = "data/python/.dv-" + randomUUID() + "." + format;
  mapping.file = stage;
  return {dir, table, format, original, updated, relative, dest, destination, prior,
    candidate:JSON.stringify(doc), stage, output:path.join(dir, stage), folder,
    inputs, initial:inputs.map(stamp), dependsOn, script, executable};
}

async function validate({dir, table, candidate},signal) {
  const project = manifest.read(dir, candidate);
  // The worker scans every Silver and Gold value. Include the new Bronze
  // file even when no downstream SQL reads it or only some columns are used.
  const guard = {layer:"silver", name:"dv_scan_" + randomUUID().replaceAll("-",""),
    sql:'SELECT * FROM bronze."' + table.slice(7) + '"'};
  const views = [...project.views, guard];
  return withSession({sources:project.sources, views, schemas:project.schemas, redactErrors:true, signal}, async session => {
    const {catalog, request} = session;
    const clean = catalog.filter(t => t.name !== guard.name || t.layer !== guard.layer);
    const quality = await runQuality(project.annotations, clean, request);
    const checks = await manifest.validate(project, {...session, catalog:clean});
    if ([...quality,...checks].some(item => !item.passed))
      throw Error("The proposed file failed a catalog expectation or SQL check. No output published.");
    manifest.serialize(project, clean);
    const {rows} = await request({op:"run", sql:"SELECT count(*) FROM silver." + guard.name});
    return rows[0][0];
  });
}

function publish(task, checked) {
  const {dir, original, updated, prior, stage, dest, output} = task;
  const manifestPath = files.input(dir, "datavibes.json", maxProjectBytes);
  if (manifest.source(dir) !== original || task.destination() !== dest ||
      task.inputs.some((file,i) => stamp(file) !== task.initial[i]) ||
      (prior && stamp(dest) !== prior) || stamp(files.input(dir, stage, Number.MAX_SAFE_INTEGER)) !== checked)
    throw Error("Project or output changed during the Python task. Review before retrying.");
  if (prior) return fs.renameSync(output, dest);

  // A new destination must still be absent at commit. Keep the old manifest
  // until the complete file exists. Never replace an unrelated output.
  const {dev, ino} = fs.statSync(output, {bigint:true});
  fs.linkSync(output, dest);
  try {
    fs.unlinkSync(output);
    files.publish(manifestPath, updated, true);
  } catch (error) {
    const current = fs.lstatSync(dest, {bigint:true, throwIfNoEntry:false});
    if (current?.dev === dev && current.ino === ino) fs.unlinkSync(dest);
    throw error;
  }
}

async function runPython(opts, report = () => {}) {
  if (opts.trust !== true) throw Error("Review the Python script and interpreter before supplying --trust.");
  const start = Date.now();
  const task = plan(opts);
  const {table, format, relative, dependsOn} = task;
  const record = (status, detail) => report({kind:"python", name:"Prepare " + table, status,
    durationMs:Math.max(0, Date.now() - start), output:table, dependsOn, detail});
  let step = "Python did not finish successfully.";
  let rows;
  try {
    opts.signal?.throwIfAborted();
    await execute({...task,signal:opts.signal});
    opts.signal?.throwIfAborted();
    step = "Check the output file, its schema, downstream views, checks and expectations.";
    let checked;
    try { checked = stamp(files.input(task.dir, task.stage, Number.MAX_SAFE_INTEGER)); }
    catch { throw Error("Write one nonempty regular " + format.toUpperCase() + " file to sys.argv[1]."); }
    rows = await validate(task,opts.signal);
    opts.signal?.throwIfAborted();
    step = "Could not publish the output. Check for concurrent changes and available disk space.";
    publish(task, checked);
  } catch (error) {
    record("failed", step);
    if (error instanceof QueryError) throw Error("Could not validate the Python output. " + step);
    throw error;
  } finally {
    // Remove only a task staging entry in the verified directory. Never
    // recurse into unexpected directories or follow a substituted parent.
    if (outputFolder(task.dir, false) === task.folder) {
      const entry = fs.lstatSync(task.output, {throwIfNoEntry:false});
      if (entry?.isFile() || entry?.isSymbolicLink()) fs.unlinkSync(task.output);
    }
  }
  record("succeeded", "Published " + format.toUpperCase() + " after workspace validation.");
  return {table, format, file:relative, rows};
}

module.exports = {runPython};
