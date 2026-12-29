const fs = require("node:fs");
const path = require("node:path");
const files = require("./files.cjs");
const {readSuite} = require("../src/eval-spec.js");
const {keyOf} = require("../src/project.js");
const {sourceKey} = require("../src/schemas.js");
const {catalogKey} = require("../src/dashboard-source.js");
const {qualitySQL} = require("../src/catalog-model.js");

const defaultFile = "evals.json";

function scaffold({dir,table,input}, {views,sources,boards}) {
  const tables = [...sources.map(sourceKey), ...views.map(keyOf)];
  const output = table ?? (boards ? catalogKey(boards.items[0].source) : tables.at(-1));
  if (!tables.includes(output)) throw Error("Choose a --table from catalog.");
  if (input && (!input.startsWith("bronze.") || !sources.some(s=>sourceKey(s) === input)))
    throw Error("Choose a Bronze table for --input.");
  const expect = [{unchanged:output}];
  const cases = [{name:"Replay the same files", change:"replay", expect}];
  if (input) cases.push({name:"Reverse input rows",input,change:"reverse",expect});
  if (fs.lstatSync(path.join(dir,defaultFile),{throwIfNoEntry:false}))
    throw Error("evals.json already exists. Edit it or run a separate suite with --file.");
  const dest = files.output(dir, defaultFile, ".json", false, sources);
  files.publish(dest, JSON.stringify({version:1,cases},null,2) + "\n", false);
  return {output:dest, cases:cases.length, table:output,
    next:"Review evals.json, then run eval on this directory. Use the High Street example for more cases."};
}

function load(opts) {
  const file = opts.file ?? defaultFile;
  if (!file.endsWith(".json")) throw Error("Use a project-relative .json file for the evaluation suite.");
  if (!opts.file && !fs.existsSync(path.join(opts.dir,defaultFile)))
    throw Error("No evals.json. Run eval on this directory with --init to create a starter.");
  const text = files.text(opts.dir, file, 256000);
  let doc;
  try { doc = JSON.parse(text); }
  catch { throw Error("Cannot parse evaluation suite. Check the JSON in " + file + "."); }
  const cases = readSuite(doc).filter(item=>!opts.case || item.name === opts.case);
  if (!cases.length) throw Error("No matching case. Use --list for exact names.");
  return cases.map(trial => ({
    trial, assertions:trial.expect.map(e=>e.file ? files.sql(opts.dir,e.file) : null)
  }));
}

function list(suite) {
  return {cases:suite.map(({trial:{name,change,input,expect}})=>({name,change,input,checks:expect.length}))};
}

function ruleInfo({table,column,type,total,failed}) {
  return {table,column,type,total,failed};
}

// Baseline checks can contain fixed answers. Repeat reusable catalog rules
// on every variation, and only the SQL checks selected by that case.
async function evaluate(suite, project, {version,catalog,request}, quality, checks) {
  const failedQuality = quality.filter(r=>!r.passed).map(ruleInfo);
  const failedChecks = checks.filter(r=>!r.passed).map(r=>r.name);
  const baseline = {passed:!failedQuality.length && !failedChecks.length, expectations:quality.length,
    checks:checks.length, failedQuality, failedChecks};
  const queries = [];
  for (const entry of project.annotations) {
    const table = catalog.find(t=>keyOf(t) === entry.table);
    for (const rule of entry.expectations ?? []) queries.push(qualitySQL(entry,rule,table));
  }
  const cases = [];
  for (const {trial,assertions} of suite) {
    const {name,change,input} = trial;
    const item = {name,change,input,passed:false};
    cases.push(item);
    if (!baseline.passed) {
      item.status = "skipped";
      continue;
    }
    try {
      const {results, failures} = await request({op:"trial",trial,assertions,quality:queries});
      item.results = results;
      item.failedQuality = failures.map(({i,failed,total})=>ruleInfo({...quality[i],failed,total}));
      item.passed = !failures.length && results.every(r=>r.passed);
      item.status = item.passed ? "passed" : "failed";
    } catch (error) {
      item.status = "error";
      item.error = error.message;
    }
  }
  const summary = {total:cases.length,passed:0,failed:0,error:0,skipped:0};
  for (const item of cases) summary[item.status]++;
  const ok = summary.passed === summary.total;
  return {ok, version, baseline, cases, summary, ...(!ok && {error:baseline.passed ?
    "Some evaluation cases did not pass." : "Repair the baseline before running variations."})};
}

function reason(result) {
  if (result.file) return "SQL check failed: " + result.file;
  if (result.unchanged) return result.unchanged + " changed (" + result.added + " added, " + result.removed + " removed)";
  return result.table + (result.sum ? "." + result.sum + " sum" : " row count") +
    " expected change " + (result.delta ?? result.rowsDelta) + ", observed " + result.actual;
}

function format({baseline,cases,summary}) {
  const rule = r=>"  " + r.table + (r.column ? "."+r.column : "") + " failed " + r.type +
    " (" + r.failed + " of " + r.total + ")";
  const lines = ["Baseline " + (baseline.passed ? "passed" : "failed") + " · " + baseline.expectations +
    (baseline.expectations === 1 ? " expectation" : " expectations") +
    " · " + baseline.checks + (baseline.checks === 1 ? " SQL check" : " SQL checks"),...baseline.failedQuality.map(rule),
    ...baseline.failedChecks.map(name=>"  Failed check: " + name),""];
  for (const item of cases) {
    lines.push(item.status.toUpperCase().padEnd(8) + " " + item.name);
    if (item.error) lines.push("  " + item.error);
    for (const result of item.results ?? []) if (!result.passed) lines.push("  " + reason(result));
    if (item.failedQuality) lines.push(...item.failedQuality.map(rule));
  }
  lines.push("",summary.passed + "/" + summary.total + (summary.total === 1 ? " case passed" : " cases passed"));
  return lines.join("\n");
}

module.exports = {scaffold, load, list, evaluate, format};
