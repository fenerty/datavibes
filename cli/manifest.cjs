const {validateName, recipe, parseRecipe, queryOf, keyOf, maxProjectBytes} = require("../src/project.js");
const {inputFormat} = require("../src/input-options.js");
const {isRelationName, schemaNames, sourceKey} = require("../src/schemas.js");
const {projectName} = require("../src/workspace.js");
const {readBoardDeclarations, readBoards, validateBoards} = require("../src/dashboard-model.js");
const {datasetBindings, datasetKey} = require("../src/dashboard-data.js");
const {dashboardKey,catalogKey} = require("../src/dashboard-source.js");
const {validateDashboard, validateCheck} = require("../src/job-runner.js");
const {readAnnotations, validateAnnotations, validateKeys} = require("../src/catalog-model.js");
const files = require("./files.cjs");

function shape(value, fields, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Expected a " + label + " object.");
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) throw Error("Unknown " + label + " field: " + key);
  }
}

function list(items, limit, label, min = 0) {
  if (!Array.isArray(items) || items.length > limit || items.length < min)
    throw Error("Expected " + min + " to " + limit + " " + label + ".");
  return items;
}

// Dotted names always denote catalog relations, even in a schema called
// "dataset". Only explicit, local references can select dashboard SQL.
function dashboardSource(key,schemas,datasets) {
  if (typeof key === "string" && key.startsWith("dataset:")) {
    const dataset = datasets?.find(d => d.name === key.slice("dataset:".length));
    if (!dataset) throw Error("Use a declared dataset on this dashboard. Its default source must be a catalog table or view.");
    return datasetKey(dataset);
  }
  if (!isRelationName(key)) throw Error("Name each dashboard source schema.table or schema.view.");
  const [layer,name]=key.split(".");
  if (!schemas.includes(layer)) throw Error("Name each dashboard source using a declared schema.");
  return dashboardKey({layer,name});
}

function board({name, source, filters = [], widgets, pages, page, applyMode, datasets, calculations}, schemas) {
  if (datasets !== undefined) for (const dataset of list(datasets, 8, "dashboard datasets", 1)) {
    shape(dataset, ["name","sql","parameters"], "dataset");
    if (dataset.parameters !== undefined)
      for (const param of list(dataset.parameters, 32, "dataset parameters", 1))
        shape(param, ["name","type","initial"], "dataset parameter");
  }
  if (calculations !== undefined) for (const c of list(calculations, 16, "dashboard calculations", 1)) {
    shape(c, ["source","kind","name","column","threshold","below","otherwise","op","left","right"], "calculation");
    c.source=dashboardSource(c.source,schemas,datasets);
  }
  const design = list(widgets, 16, "widgets", 1).map(w => {
    shape(w, ["title","source","kind","measure","group","op","sort","limit","width","color","page",
      "secondMeasure","format","split","text","fixedFilter"], "widget");
    const {kind} = w;
    if (w.fixedFilter !== undefined) {
      if (kind === "text") throw Error("A text widget cannot use a fixed filter.");
      shape(w.fixedFilter, ["column","value"], "fixed filter");
      const {value} = w.fixedFilter;
      if (value && typeof value === "object" && !Array.isArray(value))
        shape(value, ["from","to"], "date range");
    }
    if (!["table","scatter","text"].includes(kind) && !w.op) throw Error("Specify an op for " + w.title + ".");
    if (kind !== "pivot" && w.split !== undefined) throw Error("Only a pivot table uses split.");
    if (kind !== "text" && w.text !== undefined) throw Error("Only text widgets use text.");
    if (kind === "text" && (w.op !== undefined || w.group !== undefined || w.measure !== undefined ||
        (w.source !== undefined && w.source !== source)))
      throw Error("A text widget has no query. Omit op, group, measure and source.");
    if (kind === "scatter" && w.op !== undefined) throw Error("Scatter shows individual rows. Omit op.");
    if (["pivot","scatter"].includes(kind) && w.sort === "value") throw Error("Use label or recent for this chart.");
    if (kind === "table" && (w.op !== undefined || w.measure !== undefined))
      throw Error("A table shows rows. Omit op and measure.");
    if (w.op === "count" && w.measure != null) throw Error("Count counts rows. Omit measure.");
    if (kind === "counter" && w.group != null) throw Error("A counter has no group.");
    return {
      source, group:null, measure:null, op:"count", color:"blue",
      sort:kind === "bar" ? "value" : kind === "line" ? "recent" : "label",
      width:kind === "counter" ? "third" : ["table","text","pivot"].includes(kind) ? "full" : "half",
      limit:kind === "table" ? 25 : kind === "line" ? 30 : ["pivot","scatter"].includes(kind) ? 100 : 10, ...w
    };
  });
  const dropdowns = list(filters, 4, "filters").map(filter => {
    if (typeof filter === "string") return {source, column:filter};
    shape(filter, ["source","column","page","targets","mode","mappings","initial"], "filter");
    if (filter.mappings !== undefined)
      for (const mapping of list(filter.mappings,15,"filter mappings",1))
        shape(mapping, ["source","column"], "mapping");
    if (filter.mode === "range" && filter.initial !== undefined)
      shape(filter.initial, ["from","to"], "date range");
    return {source, ...filter};
  });
  const fields = new Set();
  for (const filter of dropdowns) for (const f of [filter,...(filter.mappings || [])]) {
    if (!design.some(w => w.kind !== "text" && w.source === f.source)) throw Error("A filter must target a widget's table or view.");
    const key = JSON.stringify([f.source, f.column]);
    if (fields.has(key)) throw Error("Duplicate dashboard filter.");
    fields.add(key);
  }
  for (const item of [...design,...dropdowns,...dropdowns.flatMap(f=>f.mappings || [])])
    item.source=dashboardSource(item.source,schemas,datasets);
  return {name, source:dashboardSource(source,schemas), widgets:design, filters:dropdowns, pages, page, applyMode, datasets, calculations};
}

function source(dir) {
  try { return files.text(dir, "datavibes.json", maxProjectBytes); }
  catch (e) { throw Error("Cannot read datavibes.json. " + e.message); }
}

// Native plans and assignment bundles still address files by bare alias.
// Reject qualified declarations before deriving paths or exposing any files.
function bareInput(name) {
  if (isRelationName(name))
    throw Error("Native jobs, Python and training exercises require bare Bronze input names, such as orders.");
  validateName(name);
}

function read(dir, text = source(dir), {allowEmpty=false,generatedInputs=[],bareInputs=false}={}) {
  let doc;
  try { doc = JSON.parse(text); }
  catch (e) { throw Error("Cannot read datavibes.json. " + e.message); }
  shape(doc, ["version","name","schemas","inputs","views","checks","dashboards","annotations"], "manifest");
  if (doc.version !== 1) throw Error("Expected manifest version 1.");
  const name = projectName(doc.name);
  const schemas = schemaNames(doc);
  const seen = new Set();
  function unique(key) {
    if (seen.has(key)) throw Error("Duplicate name: " + key);
    seen.add(key);
  }
  const sources = list(doc.inputs, 1024, bareInputs?"Bronze inputs":"file inputs", allowEmpty ? 0 : 1).map(item => {
    shape(item, ["name","file"], "input");
    const qualified=isRelationName(item.name);
    if (bareInputs || !qualified) bareInput(item.name);
    const [layer,name]=qualified?item.name.split("."):["bronze",item.name];
    if (!schemas.includes(layer)) throw Error("Name each input schema.name using a declared schema.");
    const identity=layer==="bronze"?{name}:{layer,name};
    unique(sourceKey(identity));
    const format = inputFormat(item.file);
    if (!format) throw Error("Map each input to a CSV, TSV (.tsv or .tab), Parquet or JSON Lines (.jsonl or .ndjson) file.");
    return {...identity,format,path:files.input(dir, item.file, Number.MAX_SAFE_INTEGER)};
  });
  // Native steps may refresh an input or create one. Reserve the approved
  // outputs before accepting any views, even if the files don't exist yet.
  for (const key of generatedInputs) seen.add(key);
  const {views:definitions = [], checks:assertions = [], dashboards = []} = doc;
  const views = list(definitions, 1024, "views").map(item => {
    shape(item, ["name","file"], "view");
    const [layer,name] = isRelationName(item.name) ? item.name.split(".") : [];
    if (!schemas.includes(layer) || (doc.schemas === undefined && layer === "bronze"))
      throw Error(doc.schemas === undefined ? "Name each view silver.name or gold.name." :
        "Name each view schema.name using a declared schema.");
    unique(item.name);
    return {layer, name, sql:files.sql(dir, item.file)};
  });
  const checks = list(assertions, 64, "checks").map(item => {
    shape(item, ["name","file"], "check");
    const name = projectName(item.name);
    unique("check:" + name);
    return {name, sql:files.sql(dir, item.file)};
  });
  const items = list(dashboards, 12, "dashboards").map(item => {
    shape(item, ["name","source","filters","widgets","pages","page","applyMode","datasets","calculations"], "dashboard");
    unique("dashboard:" + projectName(item.name));
    return board(item,schemas);
  });
  const boards = items.length ? readBoardDeclarations({active:0, items}) : undefined;
  const annotations = readAnnotations(doc.annotations);
  return {name, sources, views, boards, checks, annotations, schemas:doc.schemas};
}

// Explicit edits replace one whole target. Check that target in isolation
// so a renamed column elsewhere never prevents repairing stale annotations.
function edit({dir, table, column, file, clear, replace}, annotations, catalog) {
  const index = annotations.findIndex(a => a.table === table && a.column === column);
  const next = annotations.slice();
  if (clear) {
    if (index < 0) throw Error("There is no annotation to clear for this target.");
    next.splice(index, 1);
  } else {
    if (index >= 0 && !replace) throw Error("Annotation already exists. Use --replace to update it.");
    if (!file.endsWith(".json")) throw Error("Choose a .json annotation file.");
    const data = JSON.parse(files.text(dir, file, maxProjectBytes));
    shape(data, ["description","tags","expectations","primaryKey","foreignKeys"], "annotation");
    const target = column === undefined ? {table} : {table, column};
    const [annotation] = validateAnnotations([{...target, ...data}], catalog, {partial:true});
    if (!annotation) throw Error("Add a description, tag, key or expectation. Use --clear to remove an annotation.");
    next[index < 0 ? next.length : index] = annotation;
  }
  const entries = readAnnotations(next);
  validateKeys(entries);
  return entries;
}

function writeAnnotations(dir, original, annotations) {
  const doc = JSON.parse(original);
  doc.annotations = annotations;
  const json = JSON.stringify(doc, null, 2) + "\n";
  if (Buffer.byteLength(json) > maxProjectBytes) throw Error("Keep datavibes.json within 2 MB.");
  const dest = files.input(dir, "datavibes.json", maxProjectBytes);
  if (source(dir) !== original) throw Error("datavibes.json changed during this operation. Retry the edit.");
  files.publish(dest, json, true);
}

// CLI SQL remains editable as saved definitions. Never invent controls for an
// arbitrary query. Keep the author's last declared view as the fallback
// editor target even when the worker binds a different view last.
function serialize(project, catalog) {
  const {boards} = project;
  const model=project.jobs?.runs[0]?.tasks.find(task=>task.kind==="dbt" && task.output);
  const selected = boards ? catalogKey(boards.items[0].source) : model?.output ?? keyOf(project.views.at(-1) ?? catalog.at(-1));
  const table = catalog.find(t => keyOf(t) === selected);
  const sql = queryOf(table);
  const draft = {title:"Query " + selected, target:selected, sql, original:sql,
    layer:project.schemas ? table.layer : table.layer === "bronze" ? "silver" : "gold"};
  const spec = recipe(project, catalog, {drafts:[draft], active:0, selected, panel:boards ? "dashboard" : "editor",
    pipeline:null, others:[], chart:null, boards});
  const json = JSON.stringify(spec, null, 2) + "\n";
  parseRecipe(json);
  return json;
}

// Resolve the complete set before changing the project. Lineage only needs
// metadata. A build must catch failing expressions even in uncharted fields.
async function bindDashboards(project, request, {checkRows=true}={}) {
  if (!project.boards?.items.some(b => b.datasets?.length)) return;
  const items = [];
  for (const board of project.boards.items) {
    if (!board.datasets) {
      items.push(board);
      continue;
    }
    const datasets = [];
    for (const d of board.datasets) {
      try {
        const meta = await request({op:"dashboardDataset",sql:d.sql,parameters:datasetBindings(d),checkRows});
        datasets.push({...d,...meta});
      } catch (error) {
        error.message = "Review dataset “"+d.name+"” in "+board.name+". "+error.message;
        throw error;
      }
    }
    items.push({...board,datasets});
  }
  project.boards = readBoards({...project.boards,items});
}

async function validate(project, {catalog, request}) {
  validateKeys(project.annotations ?? [],catalog);
  await bindDashboards(project, request);
  validateBoards(project.boards, catalog);
  for (const layout of project.boards?.items ?? []) await validateDashboard(layout,catalog,request);
  const checks = [];
  for (const check of project.checks) checks.push(await validateCheck(check,request));
  return checks;
}

module.exports = {source, read, edit, writeAnnotations, serialize, validate, bindDashboards, bareInput};
