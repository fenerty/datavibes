const {validateName, recipe, parseRecipe, queryOf, keyOf, maxProjectBytes} = require("../src/project.js");
const {projectName} = require("../src/workspace.js");
const {readBoards, validateBoards} = require("../src/dashboard-model.js");
const {dashboardSQL, optionsSQL} = require("../src/dashboard-sql.js");
const {readAnnotations, validateAnnotations} = require("../src/catalog-model.js");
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

function board({name, source, filters = [], widgets}) {
  const design = list(widgets, 16, "widgets", 1).map(w => {
    shape(w, ["title","source","kind","measure","group","op","sort","limit","width","color"], "widget");
    const {kind} = w;
    if (kind !== "table" && !w.op) throw Error("Specify an op for " + w.title + ".");
    if (kind === "table" && (w.op !== undefined || w.measure !== undefined))
      throw Error("A table shows rows. Omit op and measure.");
    if (w.op === "count" && w.measure != null) throw Error("Count counts rows. Omit measure.");
    if (kind === "counter" && w.group != null) throw Error("A counter has no group.");
    return {
      source, group:null, measure:null, op:"count", color:"blue",
      sort:kind === "bar" ? "value" : kind === "line" ? "recent" : "label",
      width:kind === "counter" ? "third" : kind === "table" ? "full" : "half",
      limit:kind === "table" ? 25 : kind === "line" ? 30 : 10, ...w
    };
  });
  const dropdowns = list(filters, 4, "filters").map(filter => {
    if (typeof filter === "string") return {source, column:filter};
    shape(filter, ["source","column"], "filter");
    return {source, ...filter};
  });
  const fields = new Set();
  for (const f of dropdowns) {
    if (!design.some(w => w.source === f.source)) throw Error("A filter must target a widget's Gold view.");
    const key = JSON.stringify([f.source, f.column]);
    if (fields.has(key)) throw Error("Duplicate dashboard filter.");
    fields.add(key);
  }
  return {name, source, widgets:design, filters:dropdowns};
}

function source(dir) {
  try { return files.text(dir, "datavibes.json", maxProjectBytes); }
  catch (e) { throw Error("Cannot read datavibes.json. " + e.message); }
}

function read(dir, text = source(dir)) {
  let doc;
  try { doc = JSON.parse(text); }
  catch (e) { throw Error("Cannot read datavibes.json. " + e.message); }
  shape(doc, ["version","name","inputs","views","checks","dashboards","annotations"], "manifest");
  if (doc.version !== 1) throw Error("Expected manifest version 1.");
  const name = projectName(doc.name);
  const seen = new Set();
  function unique(key) {
    if (seen.has(key)) throw Error("Duplicate name: " + key);
    seen.add(key);
  }
  const sources = list(doc.inputs, 1024, "Bronze inputs", 1).map(item => {
    shape(item, ["name","file"], "input");
    validateName(item.name);
    unique("bronze." + item.name);
    const format = typeof item.file === "string" && /\.(csv|parquet)$/i.exec(item.file)?.[1].toLowerCase();
    if (!format) throw Error("Map each input to a CSV or Parquet file.");
    return {name:item.name, format, path:files.input(dir, item.file, Number.MAX_SAFE_INTEGER)};
  });
  const {views:definitions = [], checks:assertions = [], dashboards = []} = doc;
  const views = list(definitions, 1024, "views").map(item => {
    shape(item, ["name","file"], "view");
    const match = typeof item.name === "string" && /^(silver|gold)\.([a-z_][a-z0-9_]{0,62})$/.exec(item.name);
    if (!match) throw Error("Name each view silver.name or gold.name.");
    unique(item.name);
    return {layer:match[1], name:match[2], sql:files.sql(dir, item.file)};
  });
  const checks = list(assertions, 64, "checks").map(item => {
    shape(item, ["name","file"], "check");
    const name = projectName(item.name);
    unique("check." + name);
    return {name, sql:files.sql(dir, item.file)};
  });
  const items = list(dashboards, 12, "dashboards").map(item => {
    shape(item, ["name","source","filters","widgets"], "dashboard");
    unique("dashboard." + projectName(item.name));
    return board(item);
  });
  const boards = items.length ? readBoards({active:0, items}) : undefined;
  const annotations = readAnnotations(doc.annotations);
  return {name, sources, views, boards, checks, annotations};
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
    shape(data, ["description","tags","expectations"], "annotation");
    const target = column === undefined ? {table} : {table, column};
    const [annotation] = validateAnnotations([{...target, ...data}], catalog);
    if (!annotation) throw Error("Add a description, tag, or expectation. Use --clear to remove an annotation.");
    next[index < 0 ? next.length : index] = annotation;
  }
  return readAnnotations(next);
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
// arbitrary query. The first board, or the final view, opens in the browser.
function serialize(project, catalog) {
  const {boards} = project;
  const selected = boards ? boards.items[0].source : keyOf(catalog.at(-1));
  const table = catalog.find(t => keyOf(t) === selected);
  const sql = queryOf(table);
  const draft = {title:"Query " + selected, target:selected, sql, original:sql,
    layer:table.layer === "bronze" ? "silver" : "gold"};
  const spec = recipe(project, catalog, {drafts:[draft], active:0, selected, panel:boards ? "dashboard" : "editor",
    pipeline:null, others:[], chart:null, boards});
  const json = JSON.stringify(spec, null, 2) + "\n";
  parseRecipe(json);
  return json;
}

async function validate(project, {catalog, request}) {
  validateBoards(project.boards, catalog);
  for (const layout of project.boards?.items ?? []) {
    const table = item => catalog.find(t => keyOf(t) === item.source);
    for (const f of layout.filters) await request({op:"run", sql:optionsSQL(table(f), f.column)});
    for (const w of layout.widgets) await request({op:"run", sql:dashboardSQL(table(w), w)});
  }
  const checks = [];
  for (const {name, sql} of project.checks) {
    let reply;
    try { reply = await request({op:"run", sql}); }
    catch (error) { throw Error("Check “" + name + "” failed to run. " + error.message); }
    const {fields, types, rows, more} = reply;
    if (fields.length !== 1 || rows.length !== 1 || more || types[0] !== "BOOLEAN")
      throw Error("Check “" + name + "” must return exactly one BOOLEAN.");
    checks.push({name, passed:rows[0][0] === true});
  }
  return checks;
}

module.exports = {source, read, edit, writeAnnotations, serialize, validate};
