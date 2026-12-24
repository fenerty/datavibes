#!/usr/bin/env node
const path = require("node:path");
const {parseArgs} = require("node:util");
const {init} = require("./init.cjs");
const files = require("./files.cjs");
const manifest = require("./manifest.cjs");
const {withSession} = require("./runner.cjs");
const {keyOf} = require("../src/project.js");
const {relation} = require("../src/transforms.js");

const commands = {
  init:      {flags:["example"], description:"Create a new directory. Use --example rides for a complete exercise."},
  catalog:   {flags:[], description:"List columns, types, and direct table dependencies."},
  query:     {flags:["sql","file"], description:"Preview up to 200 rows with --sql SELECT or --file query.sql."},
  validate:  {flags:[], description:"Scan views, validate dashboards, and run Boolean checks."},
  build:     {flags:["out","replace"], description:"Validate and write a browser project. Optional --out name.datavibes.json."},
  export:    {flags:["table","out","replace"], description:"Write a complete table with --table gold.name --out name.parquet."}
};
const help = ["datavibes · local SQL workspace",
  "node cli/datavibes.cjs <command> <directory> [options] [--json]", "",
  ...Object.entries(commands).map(([name,{description}]) => "  " + name.padEnd(10) + description),
  "", "Use --replace with build or export only to overwrite an existing output.",
  "See docs/CLI.md for the manifest, examples, and data access boundaries."].join("\n");

function parse(args) {
  const opts = {json:{type:"boolean"}, help:{type:"boolean", short:"h"}, replace:{type:"boolean"}};
  for (const name of ["example","file","sql","table","out"]) opts[name] = {type:"string"};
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
  return {command, dir:files.directory(folder), ...values};
}

async function run(args) {
  const opts = parse(args);
  if (opts.help) return {help};
  const {dir, command, replace} = opts;
  if (command === "init") return init(dir, opts.example);
  const project = manifest.read(dir);
  const {sources, views, boards} = project;
  const checkViews = !["catalog","query"].includes(command);
  let dest, sql;
  if (command === "query") sql = opts.sql ?? files.sql(dir, opts.file);
  if (command === "build") dest = files.output(dir, opts.out ?? path.basename(dir) + ".datavibes.json",
    ".datavibes.json", replace, sources);
  if (command === "export") dest = files.output(dir, opts.out, ".parquet", replace, sources);

  const result = await withSession({sources, views, checkViews}, async session => {
    const {catalog, version, request} = session;
    if (command === "catalog") return {version, catalog};
    if (command === "query") return {version, ...await request({op:"run", sql})};
    const checks = await manifest.validate(project, session);
    const failed = checks.filter(c => !c.passed);
    if (failed.length) return {ok:false, checks, error:"Failed checks: " + failed.map(c => c.name).join(", ")};
    const json = manifest.serialize(project, catalog);
    const summary = {version, inputs:sources.length, views:views.length, dashboards:boards?.items.length ?? 0, checks};
    if (command === "validate") return summary;
    if (command === "build") return {...summary, bytes:json};
    const table = catalog.find(t => keyOf(t) === opts.table);
    if (!table) throw Error("Choose a qualified table from catalog.");
    const {bytes} = await request({op:"export", sql:"SELECT * FROM " + relation(table)});
    return {...summary, bytes};
  });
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
  else if (!response.ok) console.error("datavibes " + JSON.stringify(response.error));
  else console.log(JSON.stringify(response, null, 2));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = {run};
