import { check, describeFields, fieldType, proposalDashboard, requestScope, responseBody,
  shape, stale, widgetLayout } from "./agent-model.js";
import { validateBoards } from "./dashboard-model.js";
import { numeric } from "./dashboard-sql.js";
import { keyOf } from "./project.js";
import { columnMap, schema } from "./transforms.js";

const bindings = new WeakMap();
const instructions = [
  "Design one pipeline and dashboard for the goal. Return one JSON object under 32 KiB following the example. Copy version, request and source exactly. The user has already chosen the combined input.",
  requestScope,
  "createPipeline needs source, silver, gold and dashboard. In silver, keep all listed fields. Optional conversions is an array of {field,type}, once per field. Use F IDs and types keep (default), trim, text, number, integer, date or timestamp. CSV fields start as category. Convert numeric text to number. Preserve identifiers.",
  "Optional silver.filter is {field,op} with op blank or present on the original field. Optional silver.dedup is {key,measure} with different F IDs. Use it only for a user-identified record key and numeric measure. For the key use keep, text or trim. For the checked measure use keep or number. It checks original rows for identical repeats and conflicts. Gold then uses only accepted rows with valid measures.",
  "gold needs operation (sum, avg, min, max or count). For count omit measure. Otherwise use a numeric F ID as measure, matching dedup.measure if used. Optional group is one F ID. Optional period is none (default), day, month or year. For calendar periods use a date or timestamp group, converting text in silver.",
  "dashboard needs title (up to 80 characters) and widgets (1 to 16). Use only Gold aliases below, never F IDs. Each widget needs title (up to 120 characters), kind (counter, bar or line), op and measure.",
  "For measure metric use op sum for Gold sum or count. Use min for min, max for max, avg for avg. A grouped average may only be shown in a chart. For Gold operations other than count, measure valid counts usable amounts with op sum. Only without silver.dedup and for non-count operations can you use invalid with op sum to count unusable amounts. Never count Gold rows to count input records.",
  "With a Gold grouping, bars and lines require group set to the string group. You may add dashboard.filters as [\"group\"]. Counters omit group. Without a Gold grouping use only counters and no filters.",
  widgetLayout
].join("\n");

export function createPipelineRequest(source, options) {
  check(["single","append","left","inner"].includes(source?.mode) &&
    Number.isSafeInteger(source.count) && source.count > 0, "Choose your Bronze inputs first.");
  const columns = columnMap(source.columns);
  const selectable = new Map(columns);
  if (source.mode === "append") selectable.delete("dv_input");
  const {selected, description} = describeFields(selectable, options);
  const request = crypto.randomUUID();
  // The example uses only the public descriptions. Never infer a unique key.
  const group = description.fields.find(f => f.type === "date") ||
    description.fields.find(f => f.type === "category" && !f.unit && !/\b(id|identifier|key)\b/i.test(f.description));
  const gold = {operation:"count"};
  const widgets = [{title:"Total records", kind:"counter", op:"sum", measure:"metric"}];
  if (group) {
    gold.group = group.id;
    widgets.push({title:"Records by group", kind:"bar", op:"sum", measure:"metric", group:"group"});
  }
  const packet = {
    version:1, request, source:"B1", ...description, instructions,
    example:{version:1, request, createPipeline:{
      source:"B1", silver:{conversions:[]}, gold, dashboard:{title:"Overview", widgets}
    }}
  };
  bindings.set(packet, {request, source, mode:source.mode, count:source.count, columns, selected});
  return packet;
}

const numericInput = type => numeric(type) || type === "VARCHAR";
const dateInput = type => fieldType(type) === "date" || type === "VARCHAR";

function steps(silver, gold, selected) {
  shape(silver, ["conversions","filter","dedup"], "silver");
  shape(gold, ["operation","measure","group","period"], "gold");
  function field(id) {
    check(selected.has(id), "Use only field IDs from this pipeline request.");
    return selected.get(id);
  }
  const conversions = new Map();
  const {conversions:changes = []} = silver;
  check(Array.isArray(changes) && changes.length <= selected.size, "Use at most one conversion per field.");
  for (const change of changes) {
    shape(change, ["field","type"], "A conversion");
    const {name, type} = field(change.field);
    check(!conversions.has(name), "Use at most one conversion per field.");
    const target = change.type;
    check(["keep","trim","text"].includes(target) ||
      (["number","integer"].includes(target) && numericInput(type)) ||
      (["date","timestamp"].includes(target) && dateInput(type)), "Choose a supported conversion for this field.");
    conversions.set(name, target);
  }
  for (const {name} of selected.values()) if (!conversions.has(name)) conversions.set(name, "keep");

  function amount(id) {
    const {name, type} = field(id);
    check(numericInput(type) && ["keep","number","integer"].includes(conversions.get(name)),
      "Use a numeric measure or convert numeric text to a number.");
    return name;
  }
  let filter = null, dedup = null;
  if (silver.filter !== undefined) {
    shape(silver.filter, ["field","op"], "The Silver filter");
    const {op} = silver.filter;
    check(["blank","present"].includes(op), "Filter only by blank or present.");
    filter = {name:field(silver.filter.field).name, op, value:""};
  }
  if (silver.dedup !== undefined) {
    shape(silver.dedup, ["key","measure"], "The repeat check");
    const key = field(silver.dedup.key).name, measure = amount(silver.dedup.measure);
    check(key !== measure, "Choose different fields for the record key and measure.");
    // The check uses original IDs and decimals before the Silver projection.
    // Keep leading zeroes and avoid displaying a fractional amount as NULL.
    check(["keep","text","trim"].includes(conversions.get(key)), "Use keep, text or trim for the record key.");
    check(["keep","number"].includes(conversions.get(measure)), "Use keep or number for the checked measure.");
    dedup = {key, measure};
  }

  const {operation, period = "none"} = gold;
  check(["sum","avg","min","max","count"].includes(operation), "Choose a supported Gold calculation.");
  check(operation !== "count" || !Object.hasOwn(gold,"measure"), "Omit measure for a count of records.");
  const measure = operation === "count" ? "" : amount(gold.measure);
  check(!measure || !dedup || measure === dedup.measure, "Use the checked measure for Gold.");
  const group = gold.group === undefined ? "" : field(gold.group).name;
  check(["none","day","month","year"].includes(period), "Choose a supported Gold period.");
  if (period !== "none") {
    const type = conversions.get(group);
    check(group && (["date","timestamp"].includes(type) || (type === "keep" && fieldType(field(gold.group).type) === "date")),
      "Choose a date or timestamp group for a calendar period. Convert text dates in Silver.");
  }
  return {conversions, filter, dedup, gold:{operation,measure,group,period}};
}

// Validate the design before a worker is started. These aliases describe
// the fixed shape of summarySQL. No local column name can act as an ID.
function dashboard(design, {gold,dedup}) {
  shape(design, ["title","widgets","filters"], "dashboard");
  const columns = [["metric","DOUBLE"]];
  if (gold.group) columns.push(["group","VARCHAR"]);
  if (gold.operation !== "count") columns.push(["valid","BIGINT"],["invalid","BIGINT"]);
  const aliases = new Map(columns.map(([name,type]) => [name,{name,type}]));
  const board = proposalDashboard(design, {layer:"gold",name:"summary",columns}, aliases);
  check(board.filters.every(f => f.column === "group"), "Only the Gold grouping can be a dashboard filter.");
  for (const w of board.widgets) {
    check(!dedup || w.measure !== "invalid",
      "The Silver repeat check excludes invalid amounts from Gold. Remove the invalid widget and review exceptions in Silver.");
    check(w.kind === "counter" || w.group === "group", "Use the Gold grouping for charts.");
    check(w.measure && w.measure !== "group", "Choose a Gold metric instead of counting summary rows.");
    const op = w.measure === "metric" && gold.operation !== "count" ? gold.operation : "sum";
    check(w.op === op, "Use "+op+" for the "+w.measure+" measure.");
    check(!(gold.group && w.kind === "counter" && op === "avg"),
      "Show group averages in a chart. An average of averages can misstate the overall result.");
  }
  return board;
}

export function compilePipelineProposal(input, packet, source) {
  const local = bindings.get(packet);
  check(local && local.source === source && local.mode === source.mode && local.count === source.count, stale);
  const columns = columnMap(source.columns);
  // A repeat check compares unselected original columns as well.
  check(columns.size === local.columns.size, stale);
  for (const [name,type] of local.columns) check(columns.get(name) === type, stale);
  const proposal = responseBody(input, local.request, "createPipeline");
  shape(proposal, ["source","silver","gold","dashboard"], "createPipeline");
  check(proposal.source === "B1", "Use the source ID B1.");
  const plan = steps(proposal.silver, proposal.gold, local.selected);
  return {...plan, dashboard:dashboard(proposal.dashboard, plan)};
}

// Bind to the worker's described output. A group named like a summary
// column is renamed group_value by the native SQL generator.
export function bindPipelineDashboard({dashboard:board, gold}, table) {
  const mismatch = "The Gold output changed. Preview the pipeline again.";
  check(table?.layer === "gold", mismatch);
  const columns = schema(table);
  const metric = {sum:"total",avg:"average",min:"minimum",max:"maximum",count:"row_count"}[gold.operation];
  const fields = new Map([["metric",metric]]);
  if (gold.operation !== "count") {
    fields.set("valid","valid_count");
    fields.set("invalid","invalid_count");
  }
  for (const name of fields.values()) check(numeric(columns.get(name)), mismatch);
  if (gold.group) {
    const group = table.columns[0][0];
    check(group === gold.group || group === "group_value", mismatch);
    fields.set("group",group);
  }
  check(fields.size === columns.size, mismatch);
  const source = keyOf(table);
  const bound = {name:board.name, source,
    filters:board.filters.map(f => ({source, column:fields.get(f.column)})),
    widgets:board.widgets.map(w => ({...w, source, measure:fields.get(w.measure), group:w.group && fields.get(w.group)}))
  };
  validateBoards({active:0,items:[bound]}, [table]);
  return bound;
}
