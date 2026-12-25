// A published dashboard contains only presentation settings and visible
// aggregates. Reconstruct every object and row, including on serialization.
const maxBytes = 2 * 1024 * 1024;
const tooLarge = "Dashboard exceeds 2 MiB. Include fewer groups, widgets, or linked views.";

function check(valid, message = "Check the selected dashboard widgets and linked views.") {
  if (!valid) throw Error(message);
}

function publicTitle(value) {
  check(typeof value === "string" && value.trim() && value.length <= 120 && !/[\x00-\x1f\x7f]/.test(value),
    "Give the dashboard and each shared widget a public title of up to 120 characters.");
  return value.trim();
}

function number(value) {
  if (value === null || Number.isFinite(value)) return value;
  // DuckDB returns exact decimals and large integers as strings. Validate
  // the numeric syntax without replacing the string with a rounded double.
  check(typeof value === "string" && value.length <= maxBytes &&
    /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) && Number.isFinite(Number(value)),
    "Share only finite numeric values or missing values.");
  return value;
}

function copyRows(rows, counter) {
  return Array.from(rows, row => {
    check(Array.isArray(row) && row.length === (counter ? 1 : 2), "Unexpected dashboard result columns.");
    if (counter) return [number(row[0])];
    const label = row[0];
    check(label === null || typeof label === "string", "Invalid group label.");
    return [label, number(row[1])];
  });
}

function presentation(widget, title, order) {
  const {kind, width, color} = widget || {};
  check(["counter","bar","line"].includes(kind), "Only counters and grouped charts can be shared.");
  check(["third","half","full"].includes(width));
  check(["blue","teal","orange","rose","purple"].includes(color));
  check(["value","recent","label"].includes(order));
  return {kind, width, color, title:publicTitle(title), order};
}

export function projectWidget(widget, result, title) {
  const style = presentation(widget, title, widget?.sort);
  const {limit} = widget;
  check(Number.isInteger(limit) && limit >= 1 && limit <= 100);
  check(result && result.error === undefined && typeof result.more === "boolean" &&
    Array.isArray(result.rows) && result.rows.length <= 200, "Refresh the dashboard before sharing this widget.");
  const counter = style.kind === "counter";
  if (counter) check(result.rows.length === 1 && !result.more, "A counter needs exactly one result.");
  else check(result.rows.length || !result.more);
  const rows = copyRows(result.rows, counter).slice(0, limit);
  if (style.order === "recent") rows.reverse();
  return {...style, rows, clipped:result.more || result.rows.length > limit};
}

function readWidget(widget) {
  const style = presentation(widget, widget?.title, widget?.order);
  for (const flag of ["filtered","linked"]) {
    if (widget[flag]===undefined) continue;
    check(typeof widget[flag]==="boolean");
    style[flag]=widget[flag];
  }
  const {rows, clipped} = widget;
  const counter = style.kind === "counter";
  check(Array.isArray(rows) && rows.length <= 100 && typeof clipped === "boolean");
  check(counter ? rows.length === 1 && !clipped : rows.length || !clipped);
  return {...style, rows:copyRows(rows, counter), clipped};
}

function sameLayout(a, b) {
  return a.kind === b.kind && a.width === b.width && a.color === b.color &&
    a.title === b.title && a.order === b.order && a.filtered===b.filtered && a.linked===b.linked;
}

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function inertJSON(snapshot) {
  // A script element ends at a literal closing tag even for application/json.
  return JSON.stringify(snapshot).replace(/[<>&\u2028\u2029]/g, char =>
    "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
}

export function makeSnapshot(value) {
  const {title, created, filtered, views, driver, choices} = value || {};
  check(typeof created === "string" &&
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(created) &&
    Number.isFinite(Date.parse(created)) && new Date(created.slice(0,10)).toISOString().startsWith(created.slice(0,10)),
    "Choose a valid snapshot date and time.");
  check(typeof filtered === "boolean");
  check(Array.isArray(views) && views.length >= 1 && views.length <= 7);
  check(Array.isArray(choices) && choices.length === views.length - 1);
  check(Array.isArray(views[0]) && views[0].length >= 1 && views[0].length <= 16);

  // Bound the input before building one JSON string, then check the actual
  // UTF-8 size including punctuation and all HTML-safe escapes.
  let characters = 0;
  const published = Array.from(views, view => {
    check(Array.isArray(view) && view.length === views[0].length);
    return Array.from(view, input => {
      const widget = readWidget(input);
      for (const row of widget.rows) {
        for (const cell of row) if (typeof cell === "string") characters += cell.length;
        check(characters <= maxBytes, tooLarge);
      }
      return widget;
    });
  });
  const [base, ...linked] = published;
  const indices = Array.from(choices);
  if (!linked.length) check(driver === null);
  else {
    check(Number.isInteger(driver) && driver >= 0 && driver < base.length && base[driver].kind !== "counter");
    const chart = base[driver];
    check(new Set(indices).size === indices.length);
    for (const i of indices) check(Number.isInteger(i) && i >= 0 && i < chart.rows.length);
    for (const view of linked) {
      check(view.every((widget, i) => sameLayout(widget, base[i])));
      const other = view[driver];
      check(other.clipped === chart.clipped && other.rows.length === chart.rows.length &&
        other.rows.every(([k,v], i) => k === chart.rows[i][0] && v === chart.rows[i][1]),
        "Keep the linking chart unchanged in every view.");
    }
  }
  const snapshot = {title:publicTitle(title), created, filtered, views:published, driver, choices:indices};
  const text = inertJSON(snapshot);
  check(text.length <= maxBytes && new TextEncoder().encode(text).byteLength <= maxBytes, tooLarge);
  return freeze(snapshot);
}

export function serializeSnapshot(snapshot) {
  return inertJSON(makeSnapshot(snapshot));
}
