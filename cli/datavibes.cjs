#!/usr/bin/env node
const path = require("node:path");
const {parseArgs} = require("node:util");
const {init} = require("./init.cjs");
const files = require("./files.cjs");
const manifest = require("./manifest.cjs");
const {withSession} = require("./runner.cjs");
const {keyOf} = require("../src/project.js");
const {relation} = require("../src/transforms.js");
const {lineageFor, runQuality, qualitySQL} = require("../src/catalog-model.js");

const commands = {
  init:      {flags:["example"], description:"Create a new directory. Use --example rides for a complete exercise."},
  catalog:   {flags:["table"], description:"List schemas, annotations and dependencies. Optional --table gold.name."},
  annotate:  {flags:["table","column","file","clear","replace"], description:"Edit --table gold.name [--column field] with --file note.json or --clear."},
  lineage:   {flags:["table","column"], description:"Trace value sources and uses for --table gold.name --column field."},
  quality:   {flags:["table","show-sql"], description:"Count expectation failures. Optional --table gold.name and --show-sql."},
  query:     {flags:["sql","file"], description:"Preview up to 200 rows with --sql SELECT or --file query.sql."},
  validate:  {flags:[], description:"Scan views, validate dashboards, and run expectations and SQL checks."},
  build:     {flags:["out","replace"], description:"Validate and write a browser project. Optional --out name.datavibes.json."},
  export:    {flags:["table","out","replace"], description:"Write a complete table with --table gold.name --out name.parquet."}
};
const help = ["datavibes · local SQL workspace",
  "node cli/datavibes.cjs <command> <directory> [options] [--json]", "",
  ...Object.entries(commands).map(([name,{description}]) => "  " + name.padEnd(10) + description),
  "", "Use --replace to overwrite an existing output or a whole target annotation.",
  "See docs/CLI.md for the manifest, examples, and data access boundaries."].join("\n");

function parse(args) {
  const opts = {help:{type:"boolean", short:"h"}};
  for (const name of ["json","clear","replace","show-sql"]) opts[name] = {type:"boolean"};
  for (const name of ["example","file","sql","table","column","out"]) opts[name] = {type:"string"};
  const {values, positionals, tokens} = parseArgs({args, options:opts, allowPositionals:true, tokens:true});
  const [command, folder] = positionals;
  if (values.help || !args.length || command === "help") return {help:true};
  if (!Object.hasOwn(commands, command) || positionals.length !== 2)
    throw Error("Expected a command and directory. Run --help for usage.");
  const used = new Set();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    const {name} = token;
    if (used.has(name) || (name !== "json" && !commands[command].flags.includes(name)))
      throw Error("Unexpected or repeated --" + name + " for " + command + ".");
    used.add(name);
  }
  if (command === "query" && used.has("file") === used.has("sql"))
    throw Error("Choose exactly one of --sql and --file.");
  if (command === "export" && (!values.table || !values.out))
    throw Error("Export needs --table and --out.");
  if ((used.has("table") && !values.table) || (used.has("column") && !values.column))
    throw Error("Provide a nonempty table or column name.");
  if (command === "lineage" && (!values.table || !values.column))
    throw Error("Lineage needs --table and --column.");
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
  if (command === "init") return init(dir, opts.example);
  const original = manifest.source(dir);
  const project = manifest.read(dir, original);
  const {sources, views, boards, annotations} = project;
  const checkViews = ["build","validate","export"].includes(command);
  let dest, sql;
  if (command === "query") sql = opts.sql ?? files.sql(dir, opts.file);
  if (command === "build") dest = files.output(dir, opts.out ?? path.basename(dir) + ".datavibes.json",
    ".datavibes.json", replace, sources);
  if (command === "export") dest = files.output(dir, opts.out, ".parquet", replace, sources);

  const result = await withSession({sources, views, checkViews}, async session => {
    const {catalog, version, request} = session;
    if (command === "annotate") return {version, annotations:manifest.edit(opts, annotations, catalog)};
    const selected = opts.table ? catalog.filter(t => keyOf(t) === opts.table) : catalog;
    if (!selected.length) throw Error("Choose a qualified table from catalog.");
    const notes = opts.table ? annotations.filter(a => a.table === opts.table) : annotations;
    if (command === "catalog") return {version, catalog:selected, annotations:notes};
    if (command === "lineage") {
      const {table, column} = opts;
      return {version, table, column, lineage:lineageFor(catalog, table, column)};
    }
    if (command === "query") return {version, ...await request({op:"run", sql})};
    // Exports check the entire project just like builds. Only an explicit
    // table-scoped quality command narrows the expectation scan.
    const rules = command === "quality" ? notes : annotations;
    const quality = await runQuality(rules, catalog, request);
    if (command === "quality") {
      if (opts["show-sql"]) {
        for (const result of quality) {
          const {type, min, max} = result;
          const rule = type === "range" ? {type, min, max} : {type};
          const relation = catalog.find(t => keyOf(t) === result.table);
          result.sql = qualitySQL(result, rule, relation);
          if (result.column !== undefined) result.exceptionsSql = qualitySQL(result, rule, relation, true);
        }
      }
      return {version, quality, ...report([], quality)};
    }
    const checks = await manifest.validate(project, session);
    const status = report(checks, quality);
    if (status.ok === false) return {version, checks, quality, ...status};
    const json = manifest.serialize(project, catalog);
    const summary = {version, inputs:sources.length, views:views.length, dashboards:boards?.items.length ?? 0, checks, quality};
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
  else if (response.help) console.log(response.help);
  else if (!response.ok) console.error(response.quality?.length ?
    JSON.stringify(response, null, 2) : "datavibes " + JSON.stringify(response.error));
  else console.log(JSON.stringify(response, null, 2));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = {run};
