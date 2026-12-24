import { numeric } from "./dashboard-sql.js";

// Only copy design settings. Queries, results, filter choices, and selected
// values belong to the current session, even when a project supplies them.
function check(valid) {
  if (!valid) throw Error("Invalid dashboard settings. Check the dashboard and widget definitions.");
}

function label(value, max) {
  check(typeof value === "string" && value.trim() && value.length <= max && !/[\x00-\x1f\x7f]/.test(value));
  return value.trim();
}

function source(value) {
  check(typeof value === "string" && /^gold\.[a-z_][a-z0-9_]{0,62}$/.test(value));
  return value;
}

function column(value) {
  check(typeof value === "string" && value.length && value.length <= 16000 && !value.includes("\0"));
  return value;
}

function readWidget(widget) {
  check(widget && typeof widget === "object" && !Array.isArray(widget));
  const {kind, op, sort, limit, width, color, measure, group} = widget;
  check(["counter","bar","line","table"].includes(kind));
  check(["count","distinct","sum","avg","min","max"].includes(op));
  check(["value","label","recent"].includes(sort));
  check(Number.isInteger(limit) && limit >= 1 && limit <= 100);
  check(["third","half","full"].includes(width));
  check(["blue","teal","purple","orange","rose"].includes(color));
  if (measure !== null) column(measure);
  if (group !== null) column(group);
  check(kind === "table" || op === "count" || measure !== null);
  check((kind !== "bar" && kind !== "line") || group !== null);
  return {title:label(widget.title, 120), source:source(widget.source), kind, measure, group, op, sort, limit, width, color};
}

function readBoard(board) {
  check(Array.isArray(board?.widgets) && board.widgets.length <= 16);
  check(Array.isArray(board.filters) && board.filters.length <= 4);
  const widgets = Array.from(board.widgets, readWidget);
  const filters = Array.from(board.filters, f => ({source:source(f?.source), column:column(f.column)}));
  return {name:label(board.name, 80), source:source(board.source), widgets, filters};
}

export function readBoards(value) {
  check(Array.isArray(value?.items) && value.items.length >= 1 && value.items.length <= 12);
  const {active, items} = value;
  check(Number.isInteger(active) && active >= 0 && active < items.length);
  return {active, items:Array.from(items, readBoard)};
}

// Check every dashboard against the candidate catalog, including inactive
// widgets and filters. A saved Gold view's columns are known only after binding.
export function validateBoards(boards, catalog) {
  if (boards === undefined) return;
  const design = readBoards(boards);
  const gold = new Map(catalog.filter(t => t.layer === "gold").map(t => ["gold."+t.name, t]));
  for (const board of design.items) {
    function requireSource(key) {
      const table = gold.get(key);
      if (!table) throw Error("Dashboard “"+board.name+"” needs the saved view "+key+".");
      return table;
    }
    function requireColumn(key, name) {
      const field = requireSource(key).columns.find(([label]) => label === name);
      if (!field) throw Error("Dashboard “"+board.name+"” needs column “"+name+"” in "+key+".");
      return field[1];
    }
    requireSource(board.source);
    for (const filter of board.filters) requireColumn(filter.source, filter.column);
    for (const widget of board.widgets) {
      const {source, group, measure, op, kind} = widget;
      requireSource(source);
      if (group !== null) requireColumn(source, group);
      if (measure === null) continue;
      const type = requireColumn(source, measure);
      if (kind !== "table" && op !== "count" && op !== "distinct" && !numeric(type))
        throw Error("Widget “"+widget.title+"” needs a numeric column for “"+measure+"” in "+source+".");
    }
  }
}
