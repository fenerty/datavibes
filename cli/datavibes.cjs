#!/usr/bin/env node
const path = require("node:path");
const {parseArgs} = require("node:util");
const {init} = require("./init.cjs");
const files = require("./files.cjs");
const manifest = require("./manifest.cjs");
const evaluation = require("./eval.cjs");
const {withSession} = require("./runner.cjs");
const {keyOf} = require("../src/project.js");
const {schemaNames} = require("../src/schemas.js");
const {relation} = require("../src/transforms.js");
const {runQuality, qualitySQL, validateKeys, runKeyCheck} = require("../src/catalog-model.js");
const {catalogMatches} = require("../src/catalog-search.js");
const {catalogImpact} = require("../src/catalog-impact.js");
const {runProfile} = require("../src/catalog-profile.js");

const commands = {
  init:      {flags:["example"], description:"Create a new directory. Try --example rides, high-street, nyc-taxi (bring both CSVs), jobs, python-job or dbt-job."},
  exercise:  {flags:["example","init","table"], description:"Use --example high-street, parcel-run, or daylight. Or --init on your solved project."},
  pack:      {flags:["out"], description:"Write only learner materials to a new --out directory."},
  grade:     {flags:["submission"], description:"Compare --submission FILE or DIR with the private exercise."},
  shortcut:  {flags:["trust","python","out"], description:"Create a launcher in dist/ with --out NAME.cmd (Windows) or NAME.command (POSIX), --trust and optional --python PATH."},
  launch:    {flags:["trust","python","pin"], description:"Open Jobs for one reviewed datavibes.job.json with --trust and optional --python PATH."},
  notebook:  {flags:["trust","python"], description:"Open an offline Python notebook window. Use notebook --trust --python ABSOLUTE_PATH without a project directory."},
  python:    {flags:["file","table","trust","python","format","replace","input"], description:"Run a reviewed --file SCRIPT with --trust and publish --table bronze.name. See docs/PYTHON.md."},
  dbt:       {flags:["target","file"], description:"Import compiled SQL from --target target with optional --file dbt.json."},
  run:       {flags:["out","replace"], description:"Run local SQL tasks and write a workspace with checks and history. Optional --out name.datavibes.json."},
  runs:      {flags:["id"], description:"Read datavibes.runs.json. Optional --id RUN_ID."},
  eval:      {flags:["init","input","table","file","case","list"], description:"Run evals.json. Use --init to start, --list to see cases, or --case NAME."},
  catalog:   {flags:["table","schema","tag","search"], description:"List metadata. Combine --schema NAME, --table schema.name, --tag LABEL (exact) and --search TEXT (substring)."},
  "check-keys": {flags:["table"], description:"Check declared keys and report counts. Optional --table schema.name includes incoming and outgoing links."},
  profile:   {flags:["table","column","show-values"], description:"Count rows, nulls and distinct values for --table gold.name --column field. Add --show-values for minimum, maximum and frequent values."},
  annotate:  {flags:["table","column","file","clear","replace"], description:"Edit --table gold.name [--column field] with --file note.json or --clear."},
  lineage:   {flags:["table","column"], description:"Trace inputs, views, expectations and charts for --table gold.name [--column field]."},
  quality:   {flags:["table","show-sql"], description:"Count expectation failures. Optional --table gold.name and --show-sql."},
  query:     {flags:["sql","file"], description:"Preview up to 200 rows with --sql SELECT or --file query.sql."},
  validate:  {flags:[], description:"Scan views, validate dashboards, and run expectations and SQL checks."},
  build:     {flags:["out","replace"], description:"Validate and write a browser project. Optional --out name.datavibes.json."},
  export:    {flags:["table","out","replace"], description:"Write a complete table with --table gold.name --out name.parquet."}
};
const help = ["datavibes · local SQL workspace",
  "node cli/datavibes.cjs <command> <directory> [options] [--json]", "",
  ...Object.entries(commands).map(([name,{description}]) => "  " + name.padEnd(11) + description),
  "", "Use --replace to overwrite an existing output or a whole target annotation.",
  "Try eval DIR --init --table gold.results --input bronze.events for replay and reverse cases.",
  "See docs/TRAINING.md for training packages and automatic grading.",
  "Use eval DIR --file suite.json to run a separate suite. See docs/EVALS.md and docs/CLI.md."].join("\n");

function parse(args) {
  const opts = {help:{type:"boolean", short:"h"}};
  for (const name of ["trust","json","clear","replace","show-sql","show-values","init","list"]) opts[name] = {type:"boolean"};
  for (const name of ["python","pin","target","format","id","example","file","sql","table","column","out","input","case","submission",
    "schema","tag","search"]) opts[name] = {type:"string"};
  const {values, positionals, tokens} = parseArgs({args, options:opts, allowPositionals:true, tokens:true});
  const [command, folder] = positionals;
  if (values.help || !args.length || command === "help") return {help:true};
  if (!Object.hasOwn(commands, command) || positionals.length !== (command==="notebook"?1:2))
    throw Error("Expected a command and directory. Run --help for usage.");
  const used = new Set();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    const {name} = token;
    if (used.has(name) || (name !== "json" && !commands[command].flags.includes(name)))
      throw Error("Unexpected or repeated --" + name + " for " + command + ".");
    used.add(name);
  }
  if(command==="notebook") return {command,...values};
  if (["launch","shortcut"].includes(command) && !values.trust)
    throw Error("Review the job, Python and dbt files before launching with --trust.");
  if (command==="python" && (!values.trust || !values.file || !values.table))
    throw Error("Review the script first. Python needs --file SCRIPT --table bronze.name --trust.");
  if (command==="dbt" && !values.target?.trim()) throw Error("Choose a local dbt artifact directory with --target.");
  if (command === "query" && used.has("file") === used.has("sql"))
    throw Error("Choose exactly one of --sql and --file.");
  if (command === "exercise" && (used.has("init") === used.has("example") ||
      (used.has("example") && (!values.example || used.has("table")))))
    throw Error("Use exercise DIR --example NAME or exercise DIR --init [--table gold.name].");
  if (command === "pack" && !values.out?.trim()) throw Error("Choose a new learner directory with --out.");
  if (command === "grade" && !values.submission?.trim()) throw Error("Use --submission with a project JSON file or CLI directory.");
  if (command === "eval") {
    if (values.init && (values.list || used.has("case") || used.has("file")))
      throw Error("Use --init alone or with --table and --input.");
    if (!values.init && (used.has("table") || used.has("input")))
      throw Error("Use --table or --input only with eval --init.");
    if (values.list && used.has("case")) throw Error("Use --list or --case, one at a time.");
    if (["case","input","file"].some(key=>used.has(key) && !values[key].trim()))
      throw Error("Provide nonempty evaluation options.");
  }
  if (command === "export" && (!values.table || !values.out))
    throw Error("Export needs --table and --out.");
  if ((used.has("table") && !values.table) || (used.has("column") && !values.column))
    throw Error("Provide a nonempty table or column name.");
  for (const key of ["schema","tag","search"])
    if (used.has(key) && !values[key].trim()) throw Error("Provide a nonempty value for --"+key+".");
  if (command === "lineage" && !values.table)
    throw Error("Lineage needs --table. Use --column to follow a field.");
  if (command === "profile" && (!values.table || !values.column))
    throw Error("Profile needs --table and --column.");
  if (command === "annotate" && (!values.table || used.has("file") === used.has("clear") || (values.clear && values.replace)))
    throw Error("Annotate needs --table and either --file [--replace] or --clear.");
  return {command, dir:files.directory(folder), ...values};
}

function report(checks, quality) {
  const errors = [];
  const failed = checks.filter(c => !c.passed);
  if (failed.length) errors.push("Failed checks: " + failed.map(c => c.name).join(", "));
  for (const rule of quality) {
    if (rule.passed) continue;
    const key = rule.column === undefined ? rule.table : rule.table + "." + rule.column;
    errors.push(rule.type === "nonempty" ? key + " is empty" :
      key + " failed " + rule.type + " (" + rule.failed + " of " + rule.total + " rows)");
  }
  return errors.length ? {ok:false, error:errors.join(". ")} : {};
}

async function run(args) {
  const opts = parse(args);
  if (opts.help) return {help};
  const {dir, command, replace} = opts;
  if (command==="shortcut") return require("./shortcut.cjs").createShortcut(opts);
  if (command==="launch") return require("./launcher.cjs").launchJob(opts);
  if (command==="notebook") return require("./notebook-window.cjs").launchNotebook(opts);
  if (command==="runs") return require("./jobs.cjs").runs(opts);
  if (["run","dbt","python"].includes(command)) return require("./jobs.cjs").job(opts);
  if (command === "init") return init(dir, opts.example);
  if (command === "exercise") return require("./exercise.cjs").exercise(opts);
  if (command === "pack") return require("./exercise.cjs").pack(opts);
  if (command === "grade") return require("./grade.cjs").grade(opts);
  const original = manifest.source(dir);
  const project = manifest.read(dir, original);
  const {sources, views, annotations, schemas} = project;
  if (opts.schema && !schemaNames(project).includes(opts.schema))
    throw Error("Choose a declared schema from catalog.");
  const checkViews = ["build","validate","export","eval"].includes(command);
  if (command === "eval" && opts.init) return evaluation.scaffold(opts,project);
  const suite = command === "eval" ? evaluation.load(opts) : null;
  if (opts.list) return evaluation.list(suite);
  let dest, sql;
  if (command === "query") sql = opts.sql ?? files.sql(dir, opts.file);
  if (command === "build") dest = files.output(dir, opts.out ?? path.basename(dir) + ".datavibes.json",
    ".datavibes.json", replace, sources);
  if (command === "export") dest = files.output(dir, opts.out, ".parquet", replace, sources);

  // A failed cast can expose source values in a worker error.
  const result = await withSession({sources, views, schemas, checkViews, redactErrors:!!suite || command === "profile" || command === "check-keys"}, async session => {
    const {catalog, version, request} = session;
    if (command === "annotate") return {version, annotations:manifest.edit(opts, annotations, catalog)};
    const selected = opts.table ? catalog.filter(t => keyOf(t) === opts.table) : catalog;
    if (!selected.length) throw Error("Choose a qualified table from catalog.");
    const notes = opts.table ? annotations.filter(a => a.table === opts.table) : annotations;
    if (command === "catalog") {
      const report={version, schemas:schemaNames(project), catalog:selected, annotations:notes};
      if (!opts.schema && !opts.tag && !opts.search) return report;
      const hits=catalogMatches({project,catalog:selected},opts.search,opts);
      report.catalog=hits.map(hit=>hit.t);
      const keys=new Set(report.catalog.map(keyOf));
      report.annotations=notes.filter(note=>keys.has(note.table));
      if (opts.tag) report.tagMatches=hits.flatMap(hit=>hit.tagMatches);
      return report;
    }
    if (command === "check-keys") {
      validateKeys(annotations,catalog);
      const checks = [];
      const parents = new Set(notes.flatMap(a=>a.foreignKeys?.map(k=>k.source) ?? []));
      for (const {table,primaryKey,foreignKeys=[]} of annotations) {
        const local = !opts.table || table===opts.table;
        if (primaryKey && (local || parents.has(table)))
          checks.push({table,primaryKey,...await runKeyCheck(table,primaryKey,request)});
        for (const key of foreignKeys) if (local || key.source===opts.table)
          checks.push({table,foreignKey:key,...await runKeyCheck(table,key,request)});
      }
      return {version, checks, passed:checks.length ? checks.every(check=>!check.failed) : null};
    }
    if (command === "profile") {
      const {table,column} = opts;
      const profile = await runProfile(selected[0],column,request);
      const {total,missing,distinct} = profile;
      return {version,table,column,profile:opts["show-values"] ? profile : {total,missing,distinct}};
    }
    if (command === "lineage") {
      const {table, column} = opts;
      await manifest.bindDashboards(project, request, {checkRows:false});
      return {version, table, column, lineage:catalogImpact({catalog,annotations,boards:project.boards},table,column)};
    }
    if (command === "query") return {version, ...await request({op:"run", sql})};
    // Exports check the entire project just like builds. Only an explicit
    // table-scoped quality command narrows the expectation scan.
    const rules = command === "quality" ? notes : annotations;
    const quality = await runQuality(rules, catalog, request);
    if (command === "quality") {
      if (opts["show-sql"]) {
        for (const result of quality) {
          const {table,column,total,failed,passed,...rule} = result;
          const relation = catalog.find(t => keyOf(t) === result.table);
          result.sql = qualitySQL(result, rule, relation);
          if (result.column !== undefined) result.exceptionsSql = qualitySQL(result, rule, relation, true);
        }
      }
      return {version, quality, ...report([], quality)};
    }
    const checks = await manifest.validate(project, session);
    if (suite) {
      manifest.serialize(project, catalog);
      return evaluation.evaluate(suite,project,session,quality,checks);
    }
    const status = report(checks, quality);
    if (status.ok === false) return {version, checks, quality, ...status};
    const json = manifest.serialize(project, catalog);
    const summary = {version, inputs:sources.length, views:views.length, dashboards:project.boards?.items.length ?? 0, checks, quality};
    if (command === "validate") return summary;
    if (command === "build") return {...summary, bytes:json};
    const {bytes} = await request({op:"export", sql:"SELECT * FROM " + relation(selected[0])});
    return {...summary, bytes};
  });
  if (command === "annotate") {
    manifest.writeAnnotations(dir, original, result.annotations);
    const {table, column} = opts;
    const annotation = result.annotations.find(a => a.table === table && a.column === column);
    return {version:result.version, table, column, annotation:annotation ?? null};
  }
  if (dest && result.ok !== false) {
    files.publish(dest, result.bytes, replace);
    delete result.bytes;
    result.output = dest;
  }
  return result;
}

async function main(args) {
  const json = args.includes("--json");
  let response;
  try { response = {ok:true, ...await run(args)}; }
  catch (e) { response = {ok:false, error:e.message}; }
  if (!response.ok) process.exitCode = 1;
  if (json) console.log(JSON.stringify(response));
  else if (response.tables && response.possible) console.log(require("./grade.cjs").format(response));
  else if (response.summary && response.baseline) console.log(evaluation.format(response));
  else if (response.help) console.log(response.help);
  else if (!response.ok) console.error(response.quality?.length ?
    JSON.stringify(response, null, 2) : "datavibes " + JSON.stringify(response.error));
  else console.log(JSON.stringify(response, null, 2));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = {run};
