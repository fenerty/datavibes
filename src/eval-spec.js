// Shared by the CLI reader and the worker. An evaluation is data. No field
// of the suite can supply a statement, SQL fragment, or executable hook.
function object(value, keys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Expected a " + label + " object.");
  for (const key of Object.keys(value))
    if (!keys.includes(key)) throw Error("Unknown " + label + " field: " + key);
}

function text(value, label, limit = 16000) {
  if (typeof value !== "string" || !value.trim() || value.length > limit || value.includes("\0"))
    throw Error("Provide a valid " + label + ".");
}

function table(name) {
  if (typeof name !== "string" || !/^(bronze|silver|gold)\.[a-z_][a-z0-9_]{0,62}$/.test(name))
    throw Error("Use a qualified table name such as gold.receipts.");
}

function checkExpectation(item) {
  const has = key => Object.hasOwn(item, key);
  object(item, ["unchanged","file","table","rowsDelta","sum","delta"], "expectation");
  if (has("unchanged")) {
    object(item, ["unchanged"], "unchanged");
    table(item.unchanged);
  } else if (has("file")) {
    object(item, ["file"], "SQL check");
    text(item.file, "check filename", 1024);
  } else if (has("rowsDelta")) {
    object(item, ["table","rowsDelta"], "row count");
    table(item.table);
    if (!Number.isSafeInteger(item.rowsDelta)) throw Error("rowsDelta must be a signed integer.");
  } else {
    object(item, ["table","sum","delta"], "sum");
    table(item.table);
    text(item.sum, "column to sum");
    if (typeof item.delta !== "string" || !/^-?\d{1,38}(\.\d{1,38})?$/.test(item.delta))
      throw Error('Use a decimal string for delta, such as "89.99".');
  }
}

function cells(values, label) {
  const names = Object.keys(values ?? {});
  object(values, names, label);
  if (!names.length || names.length > 64) throw Error("Specify 1 to 64 columns in " + label + ".");
  for (const col of names) {
    text(col, "column name");
    const v = values[col];
    if (v !== null && (typeof v !== "string" || v.length > 4000 || v.includes("\0")))
      throw Error("Use text or null for each " + label + " value.");
  }
}

export function checkCase(item) {
  const {name, change, input, row, match, set, expect} = item ?? {};
  const allowed = ["name","change","expect"];
  text(name, "case name", 100);
  if (name.trim() !== name || /[\x00-\x1f\x7f]/.test(name)) throw Error("Use a single line for the case name.");
  if (!["replay","reverse","duplicate","copy","update"].includes(change))
    throw Error("Use replay, reverse, duplicate, copy, or update for change.");
  if (change !== "replay") {
    allowed.push("input");
    table(input);
    if (!input.startsWith("bronze.")) throw Error("Only Bronze inputs can be varied.");
  }
  if (["duplicate","copy","update"].includes(change)) {
    if (match !== undefined) {
      allowed.push("match");
      cells(match,"match");
    } else {
      allowed.push("row");
      if (!Number.isSafeInteger(row) || row < 1) throw Error("Choose a match or data row starting at 1, excluding the header.");
    }
  }
  if (change === "copy" || change === "update") {
    allowed.push("set");
    cells(set,"set");
  }
  object(item, allowed, change);
  if (!Array.isArray(expect) || !expect.length || expect.length > 16)
    throw Error("Include 1 to 16 checks in expect.");
  expect.forEach(checkExpectation);
}

export function readSuite(doc) {
  object(doc, ["version","cases"], "evaluation suite");
  if (doc.version !== 1) throw Error("Expected evaluation suite version 1.");
  if (!Array.isArray(doc.cases) || !doc.cases.length || doc.cases.length > 32)
    throw Error("Use 1 to 32 evaluation cases.");
  const seen = new Set();
  for (const [i, item] of doc.cases.entries()) {
    try { checkCase(item); }
    catch (error) { throw Error("Case " + (i+1) + ": " + error.message); }
    if (seen.has(item.name)) throw Error("Duplicate evaluation case: " + item.name);
    seen.add(item.name);
  }
  return doc.cases;
}
