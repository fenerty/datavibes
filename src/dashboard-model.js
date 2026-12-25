import { numeric } from "./dashboard-sql.js";

// Only copy design settings. Exact choices are allowed exclusively in
// explicitly saved exports. Never persist result rows or filter menus.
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

function pageIndex(index, pages) {
  check(Number.isInteger(index) && index >= 0 && index < pages.length);
  return index;
}

// Positions always refer to the dashboard's complete widget list, even
// when the export or currently visible page uses only some of the widgets.
function targets(indices, widgets, key, included, driver) {
  check(Array.isArray(indices) && indices.length && indices.length <= widgets.length);
  const seen = new Set();
  return Array.from(indices, index => {
    check(Number.isInteger(index) && index >= 0 && index < widgets.length && index !== driver);
    check(!seen.has(index) && widgets[index].source === key && (!included || included.has(index)));
    seen.add(index);
    return index;
  });
}

function readWidget(widget, pages) {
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
  const item = {title:label(widget.title, 120), source:source(widget.source), kind, measure, group, op, sort, limit, width, color};
  if (widget.page !== undefined) item.page = pageIndex(widget.page, pages);
  return item;
}

// Strings are the worker's exact group labels, including empty text, spaces
// and leading zeroes. A missing value is distinct from every string.
function exactChoice(value) {
  check(value === null || (typeof value === "string" && value.length <= 4096 && !value.includes("\0")));
  return value;
}

export function readExportSettings(value, widgets) {
  check(value && typeof value === "object" && !Array.isArray(value));
  check(Array.isArray(value.widgets) && value.widgets.length >= 1 && value.widgets.length <= 16);
  check(Array.isArray(value.groups) && value.groups.length <= 6);
  check(Array.isArray(value.filters) && value.filters.length <= 64);
  const included = new Set();
  const sources = new Set();
  const selected = Array.from(value.widgets, item => {
    const index = item?.index;
    check(Number.isInteger(index) && index >= 0 && index < widgets.length && !included.has(index));
    const widget = widgets[index];
    check(["counter","bar","line"].includes(widget.kind));
    included.add(index);
    sources.add(widget.source);
    return {index, title:label(item.title, 120)};
  });
  const groups = Array.from(value.groups, exactChoice);
  const driver = value.driver;
  if (driver === null) check(!groups.length && value.driverTargets === undefined);
  else {
    check(included.has(driver) && widgets[driver].kind !== "counter");
    check(selected.some(({index}) => index !== driver && widgets[index].source === widgets[driver].source));
    check(groups.length && new Set(groups).size === groups.length);
  }
  const fields = new Set();
  const filters = Array.from(value.filters, filter => {
    const key = source(filter?.source);
    const name = column(filter.column);
    const field = key+"\0"+name;
    check(sources.has(key) && !fields.has(field));
    fields.add(field);
    const item = {source:key, column:name, value:exactChoice(filter.value)};
    if (filter.targets !== undefined) item.targets = targets(filter.targets, widgets, key, included);
    return item;
  });
  const settings = {title:label(value.title, 120), widgets:selected, driver, groups, filters};
  if (value.driverTargets !== undefined)
    settings.driverTargets = targets(value.driverTargets, widgets, widgets[driver].source, included, driver);
  return settings;
}

function readBoard(board) {
  check(Array.isArray(board?.widgets) && board.widgets.length <= 16);
  check(Array.isArray(board.filters) && board.filters.length <= 4);
  let pages = [];
  if (board.pages !== undefined) {
    check(Array.isArray(board.pages) && board.pages.length >= 1 && board.pages.length <= 8);
    pages = Array.from(board.pages, value => label(value, 60));
    check(new Set(pages.map(name => name.normalize("NFC").toLowerCase())).size === pages.length);
  } else check(board.page === undefined);
  const widgets = Array.from(board.widgets, w => readWidget(w, pages));
  const filters = Array.from(board.filters, f => {
    const item = {source:source(f?.source), column:column(f.column)};
    if (f.targets !== undefined) item.targets = targets(f.targets, widgets, item.source);
    return item;
  });
  for (const f of filters) {
    // A legacy board can repeat a global dropdown. A scoped dropdown
    // must be the only control for its source and column.
    if (f.targets) check(!filters.some(g => g !== f && g.source === f.source && g.column === f.column));
  }
  const design = {name:label(board.name, 80), source:source(board.source), widgets, filters};
  if (pages.length) {
    design.pages = pages;
    design.page = board.page === undefined ? 0 : pageIndex(board.page, pages);
  }
  if (board.folder!==undefined) {
    check(Number.isSafeInteger(board.folder) && board.folder>=0);
    if (board.folder) design.folder=board.folder;
  }
  if (board.exportSettings !== undefined) design.exportSettings = readExportSettings(board.exportSettings, widgets);
  return design;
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
    // A chart selection can restrict a field without a dashboard dropdown.
    for (const filter of board.exportSettings?.filters || []) requireColumn(filter.source, filter.column);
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
