import {catalogKey,dashboardLabel,isCatalogSource} from "./dashboard-source.js";
import {isRelationName} from "./schemas.js";
import { numeric } from "./dashboard-sql.js";
import {bindings,dashboardTables,datasetFor,readDatasetDeclarations,readDatasets} from "./dashboard-data.js";
import {calculationSQL,readCalculations} from "./dashboard-calculations.js";
import {dateField,readChoice,valueMode} from "./dashboard-choices.js";

// Only copy authored settings, including fixed restrictions and defaults.
// Never persist result rows, filter menus or temporary choices.
function check(valid) {
  if (!valid) throw Error("Invalid dashboard settings. Check the dashboard and widget definitions.");
}

function label(value, max) {
  check(typeof value === "string" && value.trim() && value.length <= max && !/[\x00-\x1f\x7f]/.test(value));
  return value.trim();
}

function source(value) {
  check(typeof value === "string" && isRelationName(catalogKey(value)));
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
    check(!seen.has(index) && widgets[index].kind!=="text" &&
      (Array.isArray(key)?key.includes(widgets[index].source):widgets[index].source===key) &&
      (!included || included.has(index)));
    seen.add(index);
    return index;
  });
}

function readWidget(widget, pages, boardSource) {
  check(widget && typeof widget === "object" && !Array.isArray(widget));
  const {kind, op, sort, limit, width, color, measure, group} = widget;
  check(["counter","bar","line","table","pivot","scatter","text"].includes(kind));
  check(["count","distinct","sum","avg","min","max","calculated"].includes(op));
  if(op==="calculated") check(["counter","bar","line","pivot"].includes(kind));
  check(["value","label","recent"].includes(sort));
  check(Number.isInteger(limit) && limit >= 1 && limit <= 100);
  check(["third","half","full"].includes(width));
  check(["blue","teal","purple","orange","rose"].includes(color));
  if (measure !== null) column(measure);
  if (group !== null) column(group);
  check(kind === "table" || op === "count" || measure !== null);
  check(!["bar","line","pivot","scatter"].includes(kind) || group !== null);
  const item = {title:label(widget.title, 120), source:source(widget.source), kind, measure, group, op, sort, limit, width, color};
  if (kind === "text") {
    check(group === null && measure === null && op === "count");
    check(typeof widget.text === "string" && widget.text.length <= 2000 && !widget.text.includes("\0"));
    // Notes belong to the canvas. A previous source selection must never
    // keep a query or secondary source in use after converting to text.
    item.source = boardSource;
    item.text = widget.text;
  }
  if (kind === "pivot") {
    item.split = column(widget.split);
    check(group !== item.split);
  }
  if (kind === "scatter") check(measure !== null && measure !== group && op === "count");
  if (widget.secondMeasure !== undefined) {
    check(["bar","line"].includes(kind) && ["sum","avg","min","max"].includes(op));
    item.secondMeasure = column(widget.secondMeasure);
    check(item.secondMeasure !== measure);
  }
  if (widget.format !== undefined) {
    check(kind !== "table" && kind !== "text" && ["usd","eur","gbp","percent"].includes(widget.format));
    item.format = widget.format;
  }
  if (widget.fixedFilter !== undefined) {
    const filter=widget.fixedFilter;
    check(kind!=="text" && filter && typeof filter==="object" && !Array.isArray(filter) &&
      Object.keys(filter).every(key=>key==="column" || key==="value"));
    item.fixedFilter={column:column(filter.column),value:readChoice(filter.value)};
  }
  if (widget.page !== undefined) item.page = pageIndex(widget.page, pages);
  return item;
}

// Strings are the worker's exact group labels, including empty text, spaces
// and leading zeroes. A missing value is distinct from every string.
function exactChoice(value) {
  check(value === null || (typeof value === "string" && value.length <= 4096 && !value.includes("\0")));
  return value;
}

export const shareable=w=>["counter","bar","line"].includes(w.kind) && !w.secondMeasure && !w.format;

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
    check(shareable(widget));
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
    // Exports pin approved widgets. A live page could change their scope.
    check(filter.page === undefined);
    const name = column(filter.column);
    const field = key+"\0"+name;
    check(sources.has(key) && !fields.has(field));
    fields.add(field);
    const item = {source:key, column:name};
    try {item.value=readChoice(filter.value);} catch {check(false);}
    if (filter.targets !== undefined) item.targets = targets(filter.targets, widgets, key, included);
    return item;
  });
  const settings = {title:label(value.title, 120), widgets:selected, driver, groups, filters};
  if (value.driverTargets !== undefined)
    settings.driverTargets = targets(value.driverTargets, widgets, widgets[driver].source, included, driver);
  return settings;
}

function readBoard(board,readSources) {
  check(Array.isArray(board?.widgets) && board.widgets.length <= 16);
  check(Array.isArray(board.filters) && board.filters.length <= 4);
  let pages = [];
  if (board.pages !== undefined) {
    check(Array.isArray(board.pages) && board.pages.length >= 1 && board.pages.length <= 8);
    pages = Array.from(board.pages, value => label(value, 60));
    check(new Set(pages.map(name => name.normalize("NFC").toLowerCase())).size === pages.length);
  } else check(board.page === undefined);
  const widgets = Array.from(board.widgets, w => readWidget(w, pages, board.source));
  const filters = Array.from(board.filters, f => {
    const item = {source:source(f?.source), column:column(f.column)};
    if(f.mode!==undefined){
      check(["multi","range"].includes(f.mode));
      item.mode=f.mode;
    }
    if(f.initial!==undefined) item.initial=readChoice(f.initial,item.mode || "single");
    if(f.mappings!==undefined){
      check(Array.isArray(f.mappings) && f.mappings.length>0 && f.mappings.length<16);
      item.mappings=Array.from(f.mappings,m=>({source:source(m?.source),column:column(m.column)}));
    }
    const keys=bindings(item).map(b=>b.source);
    check(new Set(keys).size===keys.length);
    if (f.page !== undefined) {
      // The page can temporarily have no compatible widgets.
      check(f.targets === undefined);
      item.page = pageIndex(f.page, pages);
    } else if (f.targets !== undefined) {
      item.targets = targets(f.targets, widgets, keys);
      check(keys.every(key=>item.targets.some(i=>widgets[i].source===key)));
    }
    return item;
  });
  for (const f of filters) {
    // A legacy board can repeat a global dropdown. A scoped dropdown
    // must be the only control for its source and column.
    if (f.page!==undefined || f.targets || f.mappings || f.mode || f.initial!==undefined)
      for(const b of bindings(f)) check(!filters.some(g=>g!==f &&
        bindings(g).some(c=>c.source===b.source && c.column===b.column)));
  }
  const design = {name:label(board.name, 80), source:source(board.source), widgets, filters};
  check(!design.source.startsWith("dataset."));
  if (board.applyMode !== undefined) {
    if (board.applyMode !== "manual") throw Error('Use "manual" for dashboard applyMode or omit it for immediate filtering.');
    design.applyMode = board.applyMode;
  }
  if(board.datasets!==undefined) design.datasets=readSources(board.datasets);
  if(board.calculations!==undefined) design.calculations=readCalculations(board.calculations);
  for(const item of [...widgets,...filters.flatMap(bindings),...(design.calculations || [])])
    if(item.source.startsWith("dataset.")) check(datasetFor(design,item.source));
  for(const widget of widgets) if(widget.op==="calculated" && !design.calculations?.some(c=>
    c.kind==="measure" && c.source===widget.source && c.name===widget.measure))
    throw Error("Choose a calculated measure for “"+widget.title+"” on its data source.");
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

export const readBoardDeclarations=value=>readBoardList(value,readDatasetDeclarations);
export const readBoards=value=>readBoardList(value,readDatasets);

function readBoardList(value,readSources) {
  check(Array.isArray(value?.items) && value.items.length >= 1 && value.items.length <= 12);
  const {active, items} = value;
  check(Number.isInteger(active) && active >= 0 && active < items.length);
  return {active, items:Array.from(items, board=>readBoard(board,readSources))};
}

// Check every dashboard against the candidate catalog, including inactive
// widgets and filters. A saved view's columns are known only after binding.
export function validateBoards(boards, catalog) {
  if (boards === undefined) return;
  const design = readBoards(boards);
  const sources = new Map(catalog.filter(isCatalogSource).map(t => [t.layer+"."+t.name, t]));
  for (const board of design.items) {
    // Parsed SQL dependencies always name real objects, even if the schema
    // and relation names coincide with a private dashboard dataset.
    for(const d of board.datasets || []) for(const key of d.depends)
      if(!sources.has(key)) throw Error("Dashboard “"+board.name+"” needs the table or view "+key+".");
    const tables=new Map(dashboardTables(catalog,board).map(t=>[t.layer+"."+t.name,t]));
    function requireSource(key) {
      const table = tables.get(key);
      if (!table) throw Error("Dashboard “"+board.name+"” needs the table or view "+dashboardLabel(key)+".");
      return table;
    }
    for(const key of new Set(board.calculations?.map(c=>c.source))){
      const table=requireSource(key);
      calculationSQL(table,new Map(table.baseColumns),numeric);
    }
    function requireColumn(key, name) {
      const field = requireSource(key).columns.find(([label]) => label === name);
      if (!field) throw Error("Dashboard “"+board.name+"” needs column “"+name+"” in "+dashboardLabel(key)+".");
      return field[1];
    }
    requireSource(board.source);
    function validateField(filter,mode){
      const type=requireColumn(filter.source,filter.column);
      if(mode==="range" && !dateField(type))
        throw Error("Use a date or timestamp field for “"+filter.column+"”.");
    }
    for (const filter of board.filters) for(const field of bindings(filter)) validateField(field,filter.mode);
    // A chart selection can restrict a field without a dashboard dropdown.
    for (const filter of board.exportSettings?.filters || []) validateField(filter,valueMode(filter.value));
    for (const widget of board.widgets) {
      const {source, group, measure, op, kind} = widget;
      requireSource(source);
      function axis(name, number) {
        const type = requireColumn(source, name);
        if (number && !numeric(type))
          throw Error("Widget “"+widget.title+"” needs a numeric column for “"+name+"” in "+dashboardLabel(source)+".");
      }
      if (group !== null) axis(group, kind === "scatter");
      if (measure !== null && op!=="calculated")
        axis(measure, kind === "scatter" || (kind !== "table" && op !== "count" && op !== "distinct"));
      if (widget.split !== undefined) requireColumn(source, widget.split);
      if (widget.secondMeasure !== undefined) axis(widget.secondMeasure, true);
      if (widget.fixedFilter)
        validateField({source,column:widget.fixedFilter.column},valueMode(widget.fixedFilter.value));
    }
  }
}
