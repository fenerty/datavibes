const fs = require("node:fs");
const path = require("node:path");
const files = require("./files.cjs");
const {relationKey, translate} = require("./dbt-sql.cjs");
const {isRelationName, sourceKey} = require("../src/schemas.js");

function object(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Expected a dbt JSON object.");
  return data;
}

function read(dir, file, maxBytes) {
  const text = files.text(dir, file, maxBytes);
  try { return object(JSON.parse(text)); }
  catch { throw Error("Expected a valid JSON object in the dbt artifact or mapping file."); }
}

function modelName(name) {
  if (typeof name !== "string" || !/^(silver|gold)\.[a-z_][a-z0-9_]{0,62}$/.test(name))
    throw Error("Map models to silver.name or gold.name in the dbt mapping file.");
  return name;
}

function mappings(dir, file, project) {
  if (file !== undefined && (typeof file !== "string" || !file.endsWith(".json"))) throw Error("Use a JSON mapping file.");
  const data = file === undefined ? {} : read(dir,file,1_000_000);
  if (Object.keys(data).some(k=>!["sources","models","parquet"].includes(k)))
    throw Error("Supported dbt mappings are sources, models and parquet.");
  const {sources={}, models={}, parquet={}} = data;
  const inputs = new Set(project.sources.map(sourceKey));
  for (const map of [sources,parquet]) {
    for (const name of Object.values(object(map))) {
      if (!isRelationName(name)) throw Error("Map each dbt input to a qualified file table.");
      if (!inputs.has(name)) throw Error("Declare " + name + " in datavibes.json first.");
    }
  }
  for (const name of Object.values(object(models))) modelName(name);
  return {sources,models,parquet};
}

function verifyRun(dir, target, metadata, nodes, report) {
  const resultsFile = target+"/run_results.json";
  // The adjacent manifest path has already passed the parent directory checks.
  if (!fs.lstatSync(path.join(dir,resultsFile),{throwIfNoEntry:false})) return false;
  const run = read(dir,resultsFile,16_000_000);
  if (!metadata.invocation_id || run.metadata?.invocation_id !== metadata.invocation_id ||
      run.metadata.dbt_version !== metadata.dbt_version || !["build","compile"].includes(run.args?.which) ||
      !Array.isArray(run.results) || run.results.length !== nodes.length)
    throw Error("Use the manifest and complete run results from the same dbt build or compile.");
  const results = new Map(run.results.map(r=>[r?.unique_id,r]));
  let rejected = false;
  for (const node of nodes) {
    const test = node.resource_type === "test";
    const row = results.get(node.unique_id);
    const passed = test && run.args.which === "build" ?
      row?.status === "pass" && row.failures === 0 : row?.status === "success";
    if (passed) continue;
    rejected = true;
    report({name:node.name.slice(0,63),kind:test?"test":"dbt",status:"failed",durationMs:0,
      detail:"The source dbt run did not confirm a successful result."});
  }
  if (rejected) throw Error("Resolve missing, skipped or failed dbt results before importing.");
  return true;
}

function compatible(node) {
  const config = object(node.config);
  if (node.language !== "sql" || node.compiled !== true || typeof node.compiled_code !== "string" ||
      !node.compiled_code.trim() || node.compiled_code.length > 16000 || !Array.isArray(node.depends_on?.nodes) ||
      node.depends_on.nodes.length > 2048)
    throw Error("Compile all SQL models and tests first. Each needs 1 to 16,000 characters of SQL.");
  if (config["pre-hook"]?.length || config["post-hook"]?.length || config.pre_hook?.length ||
      config.post_hook?.length || config.sql_header || config.contract?.enforced)
    throw Error("Run models with hooks, SQL headers or enforced contracts in dbt.");
  if (node.resource_type === "model") {
    if (!["view","table"].includes(config.materialized)) throw Error("Only dbt table and view models are supported.");
  } else if (config.materialized !== "test" || !/^error$/i.test(config.severity) ||
      !/^count\(\s*\*\s*\)$/i.test(config.fail_calc) ||
      [config.error_if,config.warn_if].some(v=>!/^(!=|<>)\s*0$/.test(v)) ||
      config.limit != null || config.store_failures || config.store_failures_as != null) {
    throw Error("Use standard zero-failure data tests. Run tests with custom failure settings in dbt.");
  }
}

function ordered(raw) {
  const nodes = Object.values(object(raw));
  if (!nodes.some(n=>n?.resource_type === "model") || nodes.length > 1024 ||
      nodes.filter(n=>n?.resource_type === "test").length > 64)
    throw Error("Import at least one model, up to 1,024 views including at most 64 data tests.");
  for (const [key,node] of Object.entries(raw)) {
    if (!["model","test"].includes(node?.resource_type) || node.unique_id !== key ||
        !key.startsWith(node.resource_type+".") || typeof node.name !== "string" ||
        !/^[a-z_][a-z0-9_]{0,1023}$/i.test(node.name) || typeof (node.alias ?? node.name) !== "string")
      throw Error("Use only SQL models and data tests with portable dbt names.");
    compatible(node);
  }
  const order = [], seen = new Set(), stack = new Set();
  function visit(node) {
    if (seen.has(node)) return;
    if (stack.has(node)) throw Error("Circular model dependency in the dbt manifest.");
    stack.add(node);
    for (const id of node.depends_on.nodes) {
      if (typeof id === "string" && id.startsWith("source.")) continue;
      if (typeof id !== "string" || !Object.hasOwn(raw,id) || raw[id].resource_type !== "model")
        throw Error("Missing or unsupported dependency for " + node.name + ".");
      visit(raw[id]);
    }
    order.push(node);
    stack.delete(node);
    seen.add(node);
  }
  for (const node of nodes) if (node.resource_type === "model") visit(node);
  for (const node of nodes) if (node.resource_type === "test") visit(node);
  return order;
}

function artifacts({dir,file,target}, project, report) {
  files.parts(target);
  const data = read(dir,target+"/manifest.json",32_000_000);
  if (data.metadata?.adapter_type !== "duckdb" ||
      !/^https:\/\/schemas\.getdbt\.com\/dbt\/manifest\/v(?:9|10|11|12)\.json$/.test(data.metadata.dbt_schema_version))
    throw Error("Choose a compiled DuckDB dbt manifest, schema v9 through v12.");
  if (Object.keys(object(data.unit_tests ?? {})).length) throw Error("Run dbt unit tests in their original environment.");
  const nodes = ordered(data.nodes);
  const verified = verifyRun(dir,target,data.metadata,nodes,report);
  const map = mappings(dir,file,project);
  const used = new Set(), inputs = new Set(), outputs = new Map();
  const tasks = [];
  for (const node of nodes) {
    const test = node.resource_type === "test";
    const alias = (node.alias || node.name).toLowerCase();
    const output = test ? "gold."+node.name.toLowerCase().slice(0,52)+"_exceptions" :
      modelName(Object.hasOwn(map.models,node.unique_id) ? map.models[node.unique_id] : "silver."+alias);
    const name = test ? node.name.slice(0,63) : output;
    const relations = new Map();
    for (const id of node.depends_on.nodes) {
      const source = id.startsWith("source.");
      if (source && (!Object.hasOwn(map.sources,id) || !Object.hasOwn(data.sources ?? {},id)))
        throw Error("Map each dbt source used by " + node.name + " to a declared file table.");
      const ref = source ? data.sources[id] : data.nodes[id];
      if (ref?.unique_id !== id) throw Error("Missing dbt source metadata.");
      const key = relationKey(ref.relation_name);
      if (relations.has(key)) throw Error("Duplicate relation in the dbt dependencies.");
      relations.set(key,source ? map.sources[id] : outputs.get(id));
      if (source) inputs.add(id);
    }
    const {sql, dependsOn} = translate(node.compiled_code.trim(),relations,map.parquet,used);
    if (sql.length > 16000) throw Error("A mapped model or test exceeds the SQL length limit.");
    outputs.set(node.unique_id,output);
    tasks.push({name,output,dependsOn,kind:test?"test":"dbt",sql,node});
  }
  if (Object.keys(map.models).some(id=>!id.startsWith("model.") || !outputs.has(id)) ||
      Object.keys(map.sources).some(id=>!inputs.has(id)) || Object.keys(map.parquet).some(p=>!used.has(p)))
    throw Error("Remove unused dbt mappings or check their spelling.");
  return {tasks,verified,sources:[...inputs].map(id=>({node:data.sources[id],output:map.sources[id]}))};
}

module.exports = {artifacts};
