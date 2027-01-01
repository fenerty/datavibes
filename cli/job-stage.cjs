const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {createHash} = require("node:crypto");
const {isDeepStrictEqual} = require("node:util");
const files = require("./files.cjs");
const manifest = require("./manifest.cjs");
const {validProfile} = require("./dbt-build.cjs");
const {maxProjectBytes, validateName} = require("../src/project.js");
const {projectName} = require("../src/workspace.js");

const config = "datavibes.job.json";
const maxData = 256_000_000;

function shape(item, fields) {
  if (!item || typeof item !== "object" || Array.isArray(item) ||
      Object.keys(item).some(key => !fields.includes(key))) throw Error("Unexpected local job settings.");
}
function list(items, min, max, label) {
  if (!Array.isArray(items) || items.length < min || items.length > max ||
      new Set(items).size !== items.length) throw Error("Expected "+min+" to "+max+" distinct "+label+".");
  return items;
}
function safe(file, pattern) {
  const parts = files.parts(file);
  if (!pattern.test(file) || parts.some(part => part.startsWith(".")) ||
      /^(target|logs|dbt_packages)$/i.test(parts[0]) || /[\u202a-\u202e\u2066-\u2069]/.test(file))
    throw Error("Unexpected local job file. Use only explicit source files.");
  return file;
}
function parse(bytes, file) {
  try { return JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(bytes)); }
  catch { throw Error("Expected UTF-8 JSON in "+file+"."); }
}

function settings(doc) {
  shape(doc, ["version","name","python","dbt","data"]);
  if (![1,2].includes(doc.version)) throw Error("Expected local job version 1 or 2.");
  if (doc.python === undefined && doc.dbt === undefined)
    throw Error("Declare at least one Python step or a dbt build.");
  const name = projectName(doc.name);
  const outputs = new Map();
  const steps = doc.version === 2 && doc.python === undefined ? [] : list(doc.python, 1, 16, "Python steps");
  const python = steps.map(task => {
    shape(task, ["file","table","format","inputs"]);
    const {file, table, format, inputs=[]} = task;
    if (typeof table !== "string" || !table.startsWith("bronze.") ||
        !["csv","parquet"].includes(format) || outputs.has(table))
      throw Error("Use distinct Bronze outputs and a csv or parquet format.");
    const alias = table.slice(7);
    validateName(alias);
    const output = "data/python/"+alias+"."+format;
    files.parts(output);
    outputs.set(table, {name:alias, file:output});
    safe(file, /\.py$/);
    list(inputs, 0, 32, "Python inputs");
    return Object.freeze({file,table,format,inputs:Object.freeze(inputs)});
  });
  const dbt = doc.version === 2 && doc.dbt === undefined ? undefined : dbtSettings(doc.dbt);
  const data = list(doc.data === undefined ? [] : doc.data, 0, 128, "extra data files");
  return {version:doc.version, name, python:Object.freeze(python), dbt, data:Object.freeze(data), outputs};
}

function dbtSettings(config) {
  shape(config, ["profile","files"]);
  const {profile,files:dbtFiles} = config;
  if (!validProfile(profile)) throw Error("Invalid local dbt profile name.");
  list(dbtFiles, 2, 256, "dbt files");
  if (!dbtFiles.includes("dbt_project.yml") || !dbtFiles.includes("dbt.json"))
    throw Error("Include dbt_project.yml and dbt.json in dbt.files.");
  for (const file of dbtFiles)
    safe(file, /^(?:dbt_project\.yml|dbt\.json|(?:models|tests|macros)\/.+\.(?:sql|ya?ml))$/);
  return Object.freeze({profile, files:Object.freeze(dbtFiles)});
}

// For new plans the native build and SQL replay must agree on the file
// behind a literal read_parquet call. A separate data file isn't a binding.
function checkMappings(doc, inputs) {
  shape(doc, ["sources","models","parquet"]);
  const bronze = new Map(inputs.map(({name,file})=>["bronze."+name,file]));
  const {sources={},parquet={}} = doc;
  if (!sources || typeof sources !== "object" || Array.isArray(sources) ||
      !parquet || typeof parquet !== "object" || Array.isArray(parquet) ||
      !(Object.keys(sources).length || Object.keys(parquet).length) ||
      Object.values(sources).some(name=>!bronze.has(name)) ||
      Object.entries(parquet).some(([file,name])=>!/\.parquet$/i.test(file) || bronze.get(name)!==file))
    throw Error("Map dbt sources and literal Parquet paths to their declared Bronze inputs.");
}

// Python validates its candidate manifest after every task. Give it just
// the inputs available at that step. Restore all SQL and checks together
// once every declared output exists, before dbt import and SQL validation.
function bindings(doc, outputs, python) {
  const inputs = list(doc?.inputs, 0, 1024, "Bronze inputs");
  const existing = new Set(), original = [];
  for (const item of inputs) {
    shape(item, ["name","file"]);
    manifest.bareInput(item.name);
    const key = "bronze."+item.name;
    if (existing.has(key)) throw Error("Duplicate Bronze input.");
    existing.add(key);
    if (!outputs.has(key)) original.push(item);
    else if (item.file !== outputs.get(key).file)
      throw Error("A generated table conflicts with an existing Bronze mapping.");
  }
  const available = new Set(original.map(item => "bronze."+item.name));
  for (const {table,inputs} of python) {
    if (inputs.some(key => !available.has(key)))
      throw Error("Use only existing Bronze tables or earlier Python outputs as inputs.");
    available.add(table);
  }
  const initial = {version:1,name:doc.name,inputs:original};
  const expected = {...initial,inputs:[...original,...outputs.values()]};
  const result = {...doc,inputs:[...inputs]};
  for (const [key,output] of outputs) if (!existing.has(key)) result.inputs.push(output);
  const complete = JSON.stringify(result,null,2)+"\n";
  if (available.size > 1024 || Buffer.byteLength(complete) > maxProjectBytes)
    throw Error("Keep the complete manifest within 2 MB and 1,024 Bronze inputs.");
  return {initial,expected,complete};
}

function scratch(root) {
  const base = fs.realpathSync(os.tmpdir());
  const relative = path.relative(root,base);
  if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".."+path.sep))
    throw Error("Use a temporary directory outside the project.");
  const dir = fs.mkdtempSync(path.join(base,"dv-local-job-"));
  const original = fs.lstatSync(dir,{bigint:true});
  let disposed = false;
  function dispose() {
    if (disposed) return;
    const entry = fs.lstatSync(dir,{bigint:true,throwIfNoEntry:false});
    if (entry) {
      if (!entry.isDirectory() || entry.dev !== original.dev || entry.ino !== original.ino)
        throw Error("Temporary job directory changed. Check it manually.");
      fs.rmSync(dir,{recursive:true,maxRetries:3});
    }
    disposed = true;
  }
  return {dir,dispose};
}

function target(dir, file) {
  const dest = path.join(dir,file);
  fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
  return dest;
}

// Only the explicitly listed data inputs can change between runs.
// Check their combined size at launch without reading records. Recheck
// before each copy and reject a source changed during the copy.
function stageInputs(root, paths, dir) {
  let remaining = maxData;
  for (const file of paths) {
    const src = files.input(root,file,maxData);
    const info = fs.lstatSync(src,{bigint:true});
    remaining -= Number(info.size);
    if (remaining < 0) throw Error("Keep local job inputs within 256 MB total.");
    if (dir) {
      const dest = target(dir,file);
      fs.copyFileSync(src,dest,fs.constants.COPYFILE_EXCL);
      const after = fs.lstatSync(files.input(root,file,maxData),{bigint:true});
      if (fs.statSync(dest,{bigint:true}).size !== info.size ||
          ["dev","ino","size","mtimeNs","ctimeNs"].some(key => info[key] !== after[key]))
        throw Error("A local job input changed during staging. Retry with stable files.");
    }
  }
}

function prepareJob(directory) {
  const selected = files.directory(directory);
  const origin = fs.lstatSync(selected,{bigint:true});
  if (!origin.isDirectory()) throw Error("Choose a regular project directory.");
  const root = fs.realpathSync(selected);
  const pinned = new Map(), names = new Map();
  function reserve(file) {
    const key = file.toLowerCase();
    if (names.has(key) && names.get(key) !== file) throw Error("Conflicting local job filenames.");
    names.set(key,file);
  }
  let budget = 16_000_000;
  function pin(file, limit = 1_000_000) {
    reserve(file);
    if (pinned.has(file)) return pinned.get(file);
    const bytes = fs.readFileSync(files.input(root,file,limit));
    budget -= bytes.length;
    if (budget < 0) throw Error("Keep local job definitions within 16 MB.");
    pinned.set(file,bytes);
    return bytes;
  }

  const job = settings(parse(pin(config,64000),config));
  const doc = parse(pin("datavibes.json",maxProjectBytes),"datavibes.json");
  const {initial,expected,complete} = bindings(doc,job.outputs,job.python);
  // Validate the ordinary manifest without depending on stale outputs.
  manifest.read(root, JSON.stringify({...doc,inputs:initial.inputs}),
    {bareInputs:true,allowEmpty:job.python.length>0,generatedInputs:job.outputs.keys()});
  for (const {file} of job.python) pin(file);
  if (job.dbt) {
    for (const file of job.dbt.files) pin(file);
    if (job.version === 2)
      checkMappings(parse(pinned.get("dbt.json"),"dbt.json"),expected.inputs);
  }
  for (const {file} of [...(doc.views ?? []), ...(doc.checks ?? [])]) {
    // A manifest path alone must never introduce an extra model or macro
    // into dbt's standard discovery directories.
    if (job.dbt && /^(models|tests|macros|snapshots|analyses)\//i.test(file) && !job.dbt.files.includes(file))
      throw Error("List dbt SQL in dbt.files or move workspace SQL to its own directory.");
    pin(safe(file,/\.sql$/i),64000);
  }
  const inputs = new Set([...initial.inputs.map(item => item.file),...job.data]);
  for (const {file} of job.outputs.values()) {
    if (inputs.has(file)) throw Error("Do not list generated outputs as source data.");
    reserve(file);
  }
  for (const file of inputs) reserve(safe(file,/\.(csv|tsv|tab|parquet|jsonl|ndjson)$/i));
  stageInputs(root,inputs);

  function stage() {
    try {
      const current = fs.lstatSync(root,{bigint:true});
      if (!current.isDirectory() || current.dev !== origin.dev || current.ino !== origin.ino) throw Error();
      for (const [file,bytes] of pinned)
        if (!fs.readFileSync(files.input(root,file,bytes.length)).equals(bytes)) throw Error();
    } catch {
      throw Error("Local job definitions changed or became unavailable. Review the files and restart.");
    }
    const {dir,dispose} = scratch(root);
    try {
      fs.mkdirSync(path.join(dir,"data"),{mode:0o700});
      for (const [file,bytes] of pinned) {
        if (file !== config && file !== "datavibes.json")
          fs.writeFileSync(target(dir,file),bytes,{flag:"wx",mode:0o600});
      }
      stageInputs(root,inputs,dir);
      const dest = path.join(dir,"datavibes.json");
      fs.writeFileSync(dest,JSON.stringify(initial),{flag:"wx",mode:0o600});
      function restoreManifest() {
        if (!isDeepStrictEqual(JSON.parse(manifest.source(dir)), expected))
          throw Error("Python outputs do not match the approved job.");
        manifest.read(dir,complete);
        files.publish(dest,complete,true);
      }
      return {dir,restoreManifest,dispose};
    } catch (error) {
      dispose();
      throw error;
    }
  }
  // A shortcut refers to one reviewed plan. Pin the names as well as
  // the bytes. Data can refresh without changing that authorization.
  const digest = bytes => createHash("sha256").update(bytes).digest("hex");
  const fingerprint = digest(JSON.stringify(Array.from(pinned, ([file,bytes]) => [file,digest(bytes)])));
  const {name,python,dbt,data} = job;
  return Object.freeze({name,python,dbt,data,fingerprint,stage,
    definitions:Object.freeze([...pinned.keys()]),inputs:Object.freeze([...inputs])});
}

module.exports = {prepareJob};
