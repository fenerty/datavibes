// The build prepends DuckDB's blocking browser bindings. This worker owns one
// immutable set of sources and views. A change or Stop creates a new worker.
(() => {
  "use strict";
  let db, connection, parser;
  let status = "new";
  const catalog = new Map();
  const output = "result.parquet";
  const previewSize = 200;
  const previewWidth = 150;
  const catalogWidth = 1024;
  const statusNames = ["accepted", "repeat", "conflict", "invalid_measure", "missing_key"];
  const quote = name => '"' + name.replaceAll('"', '""') + '"';
  const relation = (schema, name) => quote(schema) + "." + quote(name);
  const scalar = result => result.getChildAt(0).get(0);
  const wasmURL = bytes => URL.createObjectURL(new Blob([bytes], {type:"application/wasm"}));

  async function loadEngine({core, parquet, json}) {
    const stream = new Blob([core]).stream().pipeThrough(new DecompressionStream("gzip"));
    const mainModule = wasmURL(await new Response(stream).arrayBuffer());
    const extensions = new Map([["parquet", wasmURL(parquet)], ["json", wasmURL(json)]]);
    try {
      db = await duckdb.createDuckDB({base:{mainModule, mainWorker:""}},
        new duckdb.VoidLogger(), duckdb.BROWSER_RUNTIME);
      await db.instantiate(() => {});
      db.open({maximumThreads:1, spill:false});
      connection = db.connect();

      // This build loads signed extensions over synchronous XHR. Only resolve
      // those two names, to our embedded bytes. Shut that route before input.
      const open = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function(method, url, ...rest) {
        const match = /\/(parquet|json)\.duckdb_extension\.wasm$/.exec(url);
        if (method !== "GET" || !match) throw Error("Unexpected module request.");
        return open.call(this, method, extensions.get(match[1]), ...rest);
      };
      connection.query("LOAD parquet; LOAD json");
    } finally {
      for (const url of [mainModule, ...extensions.values()]) URL.revokeObjectURL(url);
      self.fetch = XMLHttpRequest.prototype.open = () => { throw Error("Network unavailable."); };
    }
  }

  function lockEngine(paths) {
    // These are generated virtual paths only. Neither local filenames nor
    // project aliases enter the path list. Reusing the export path requires
    // a fresh file length and bytes each time.
    connection.query([
      "SET threads=1", "SET memory_limit='256MB'", "SET max_temp_directory_size='0B'",
      "SET max_expression_depth=200", "SET enable_external_file_cache=false",
      "SET autoinstall_known_extensions=false", "SET autoload_known_extensions=false",
      "SET allow_community_extensions=false",
      "SET allowed_paths=[" + [...paths, output].map(path => "'" + path + "'").join(",") + "]",
      "SET enable_external_access=false", "SET lock_configuration=true",
      "CREATE SCHEMA bronze", "CREATE SCHEMA silver", "CREATE SCHEMA gold"
    ].join(";\n"));
    parser = connection.prepare(
      "SELECT json_serialize_sql(?::VARCHAR, skip_empty:=true, skip_null:=true)::VARCHAR");
  }

  // Use a positive list for calls, including functions that DuckDB emits
  // for ordinary operators. No dynamic SQL, file access, or system functions.
  const functions = new Set(`
    + - * / // % ^ ** || ~~ !~~ ~~* !~~* & | # << >> ~
    abs ceil ceiling floor round round_even trunc sign greatest least sqrt cbrt
    exp ln log log2 log10 power pow mod pi degrees radians sin cos tan asin acos atan atan2
    isnan isinf isfinite is_null if ifnull nullif coalesce try typeof
    trim ltrim rtrim length len char_length lower upper lcase ucase left right
    replace concat concat_ws substr substring starts_with ends_with contains
    strpos position split_part string_split split lpad rpad reverse repeat
    regexp_matches regexp_full_match regexp_replace regexp_extract regexp_extract_all
    like_escape ilike_escape not_like_escape not_ilike_escape format printf
    count count_star count_if countif sum avg mean median mode min max first last
    any_value arg_min arg_max min_by max_by bool_and bool_or string_agg group_concat
    list array_agg product quantile quantile_cont quantile_disc percentile_cont percentile_disc
    approx_count_distinct approx_quantile stddev stddev_pop stddev_samp variance var_pop var_samp
    corr covar_pop covar_samp grouping grouping_id
    row_number rank dense_rank percent_rank cume_dist ntile lead lag first_value last_value nth_value
    date_part datepart date_trunc datetrunc date_diff datediff date_add date_sub datesub
    year quarter month day dayofmonth dayofweek dayofyear weekday dow doy week weekofyear
    isodow isoyear monthname dayname last_day hour minute second epoch epoch_ms
    strftime strptime try_strptime make_date make_timestamp to_timestamp time_bucket
    current_date current_timestamp today now
    range generate_series unnest list_value list_extract list_contains list_distinct
    array_length array_extract array_slice struct_pack struct_extract row
    json_extract json_extract_string json_value json_valid json_type to_json -> ->>
  `.trim().split(/\s+/));
  const tableFunctions = new Set(["range", "generate_series", "unnest"]);
  const queryNodes = new Set(["SELECT_NODE", "SET_OPERATION_NODE", "RECURSIVE_CTE_NODE", "CTE_NODE"]);
  const statementHint = "Run one read-only SELECT or WITH query.";

  function validate(input, layer = "gold") {
    if (typeof input !== "string" || input.includes("\0")) throw Error(statementHint);
    if (input.length > 16000) throw Error("Use up to 16,000 characters of SQL.");

    // DuckDB token offsets count UTF-8 bytes. Ignore comments while locating
    // the optional final terminator. Never split quoted text at semicolons.
    const tokens = db.tokenize(input);
    const offsets = tokens.offsets.filter((_, i) => tokens.types[i] !== duckdb.TokenType.COMMENT);
    const bytes = new TextEncoder().encode(input);
    const decode = new TextDecoder();
    if (!offsets.length || !/^(select|with)\b/i.test(decode.decode(bytes.subarray(offsets[0]))))
      throw Error(statementHint);
    const end = offsets.at(-1);
    if (offsets.some(pos => pos !== end && bytes[pos] === 59)) throw Error(statementHint);
    const sql = bytes[end] === 59 ? decode.decode(bytes.subarray(0, end)) : input;
    const parsed = JSON.parse(scalar(parser.query(sql)));
    if (parsed.error) throw Error(parsed.error_message || statementHint);
    if (parsed.statements?.length !== 1) throw Error(statementHint);
    const root = parsed.statements[0].node;
    if (!queryNodes.has(root?.type)) throw Error(statementHint);

    const depends = new Set();
    function visit(node, scope) {
      if (node === null || typeof node !== "object") return;
      // A CTE is local to its query. It never creates an edge in the catalog.
      if (Array.isArray(node.cte_map?.map)) {
        scope = new Set(scope);
        for (const entry of node.cte_map.map) {
          if (!/^[a-z_][a-z0-9_]*$/i.test(entry.key))
            throw Error("Use letters, numbers, and underscores in WITH names.");
          scope.add(entry.key.toLowerCase());
        }
      }
      if (node.type === "BASE_TABLE") {
        const schema = node.schema_name?.toLowerCase(), name = node.table_name.toLowerCase();
        const key = schema + "." + name;
        if (node.catalog_name || !(schema ? catalog.has(key) : scope.has(name)))
          throw Error("Use a table from the catalog with its layer, such as bronze.rides, or a WITH name.");
        if (schema === "gold" && layer === "silver")
          throw Error("Silver views can use only Bronze and earlier Silver tables.");
        if (schema) depends.add(key);
      }
      if (node.type === "TABLE_FUNCTION" && !tableFunctions.has(node.function?.function_name?.toLowerCase()))
        throw Error("Use catalog tables. File readers and dynamic SQL are disabled.");
      if (node.class === "FUNCTION" || node.class === "WINDOW") {
        if (node.catalog || (node.schema && node.schema.toLowerCase() !== "main") ||
            !functions.has(node.function_name?.toLowerCase()))
          throw Error("Function " + (node.function_name || "call") + " is unavailable in this workspace.");
      }
      for (const child of Object.values(node)) visit(child, scope);
    }
    visit(root, new Set());
    return {sql, depends:[...depends]};
  }

  function describe(sql, limit, inputName) {
    const meta = connection.query("DESCRIBE " + sql);
    if (meta.numRows > limit) {
      if (inputName) changed(inputName, "extra columns exceed the " + limit + " column limit");
      throw Error("Choose up to " + limit + " columns.");
    }
    const names = meta.getChildAt(0), types = meta.getChildAt(1);
    return Array.from({length:meta.numRows}, (_, i) => [names.get(i), types.get(i)]);
  }

  function inspect(input, limit) {
    const {sql, depends} = validate(input);
    const from = " FROM (\n" + sql + "\n)";
    return {sql, depends, from, allColumns:describe("SELECT *" + from, limit)};
  }

  function addView(layer, name, sql, depends) {
    if (typeof name !== "string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(name))
      throw Error("Use a lowercase table name of up to 63 letters, numbers, and underscores.");
    const key = layer + "." + name;
    if (catalog.has(key)) throw Error("A table named " + key + " already exists.");
    const table = relation(layer, name);
    connection.query("CREATE VIEW " + table + " AS\n" + sql + "\n");
    // A wide dataset can be catalogued without previewing all of its fields.
    const columns = describe("SELECT * FROM " + table, catalogWidth);
    catalog.set(key, {layer, name, columns, depends});
  }

  function changed(name, detail) {
    throw Error("Input changed for bronze." + name + ": " + detail +
      ". Choose a file matching the saved format, column names, and types.");
  }

  function expectedSchemas(sources, expected) {
    // Project open requires a complete mapping. Subsequent worker restarts
    // can also contain new imports, which have no previous schema yet.
    if (expected === undefined) return sources.map(s => s.columns);
    if (!Array.isArray(expected)) throw Error("Invalid project inputs.");
    const byName = new Map();
    for (const input of expected) {
      if (byName.has(input.name)) changed(input.name, "duplicate project input");
      if (!Array.isArray(input.columns)) changed(input.name, "missing saved schema");
      byName.set(input.name, input);
    }
    const schemas = sources.map(({name, format}) => {
      const spec = byName.get(name);
      if (!spec) changed(name, "extra or duplicate input");
      if (spec.format !== format) changed(name, "expected " + spec.format + ", received " + format);
      byName.delete(name);
      return spec.columns;
    });
    if (byName.size) changed(byName.keys().next().value, "missing input");
    return schemas;
  }

  function bronzeQuery(name, reader, expected) {
    const from = " FROM " + reader;
    if (expected === undefined) return "SELECT *" + from;
    if (!Array.isArray(expected) || !expected.length || expected.length > catalogWidth ||
        expected.some(pair => !Array.isArray(pair) || pair.length !== 2 ||
          pair.some(s => typeof s !== "string" || !s || s.includes("\0"))))
      changed(name, "invalid saved columns");
    const wanted = new Map(expected);
    if (wanted.size !== expected.length) changed(name, "duplicate saved column");
    const actual = describe("SELECT *" + from, catalogWidth, name);
    const found = new Map(actual);
    const short = s => s.length > 60 ? s.slice(0, 59) + "…" : s;
    const missing = expected.filter(([key]) => !found.has(key));
    const extra = actual.filter(([key]) => !wanted.has(key));
    const types = expected.filter(([key, type]) => found.has(key) && found.get(key) !== type);
    const details = [];
    const list = pairs => pairs.slice(0, 3).map(([key]) => short(key)).join(", ") + (pairs.length > 3 ? "…" : "");
    if (missing.length) details.push("missing " + list(missing));
    if (extra.length) details.push("extra " + list(extra));
    if (types.length) {
      const [key, type] = types[0];
      details.push("type of " + short(key) + " expected " + short(type) + ", found " + short(found.get(key)));
    }
    if (details.length) changed(name, details.join(" · "));
    // UNION ALL, ORDER BY position, and SELECT * must see the saved order.
    // Only names confirmed against DuckDB's metadata enter this projection.
    return "SELECT " + expected.map(([key]) => quote(key)).join(", ") + from;
  }

  async function start(data) {
    const {sources, views, expected} = data;
    const schemas = expectedSchemas(sources, expected);
    await loadEngine(data);
    const paths = sources.map(({file, format}, i) => {
      if (!(file instanceof File) || !["csv", "parquet"].includes(format))
        throw Error("Select a CSV or Parquet file.");
      if (!file.size) throw Error("A selected file is empty.");
      const path = "input_" + i + "." + format;
      db.registerFileHandle(path, file, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true);
      return path;
    });
    lockEngine(paths);
    sources.forEach(({name, format}, i) => {
      const reader = format === "csv"
        ? "read_csv('" + paths[i] + "', header=true, all_varchar=true, parallel=false, strict_mode=true)"
        : "read_parquet('" + paths[i] + "', hive_partitioning=false)";
      addView("bronze", name, bronzeQuery(name, reader, schemas[i]), []);
    });
    for (const {layer, name, sql:input} of views) {
      if (!["silver", "gold"].includes(layer)) throw Error("Save a view in Silver or Gold.");
      const {sql, depends} = validate(input, layer);
      addView(layer, name, sql, depends);
    }
    return {version:scalar(connection.query("SELECT version()")), catalog:[...catalog.values()]};
  }

  function display(text, type) {
    if (text === null) return null;
    if (type === "BOOLEAN") return text === "true";
    if (/^U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)$/.test(type) && Number.isSafeInteger(Number(text)))
      return Number(text);
    if ((type === "FLOAT" || type === "DOUBLE") && Number.isFinite(Number(text))) return Number(text);
    return text;
  }

  function guidedPreview(from, allColumns, filter, inspectChecks) {
    // Give every position an internal name so no input header enters SQL.
    // Keep the original metadata in SQL order for subsequent projection.
    const aliases = allColumns.map((_, i) => "dv_col_" + i);
    const source = from + " AS dv_input(" + aliases.join(",") + ")";
    const names = allColumns.map(([name]) => name);
    const index = names.indexOf("dv_status");
    const tracked = inspectChecks && index !== -1 && ["dv_source", "dv_row", "dv_value"].every(name => names.includes(name));
    if (filter !== undefined && !tracked) throw Error("Check repeats before filtering by status.");
    const predicates = tracked
      ? statusNames.map(key => aliases[index] + "::VARCHAR = '" + key + "'") : [];

    // Count the complete, validated result, including any explicit SQL LIMIT.
    // Neither the display filter nor the preview cap changes this denominator.
    const counts = ["count(*)", ...predicates.map(test => "count(*) FILTER (WHERE " + test + ")")];
    const summary = connection.query("SELECT " + counts.join(",") + source);
    const count = i => Number(summary.getChildAt(i).get(0));
    const total = count(0);
    if (!Number.isSafeInteger(total)) throw Error("Too many rows to count exactly. Narrow the query.");
    const statuses = tracked ? {other: total} : null;
    if (tracked) statusNames.forEach((key, i) => {
      statuses[key] = count(i + 1);
      statuses.other -= statuses[key];
    });

    const first = tracked ? [index, names.indexOf("dv_source")] : [];
    const rest = allColumns.map((_, i) => i).filter(i => !first.includes(i));
    const input = rest.indexOf(names.indexOf("dv_input"));
    if (tracked && input>=0) rest.push(...rest.splice(input,1));
    const visible = [...first, ...rest].slice(0, previewWidth);
    const where = filter === undefined ? "" : " WHERE " + predicates[statusNames.indexOf(filter)];
    return {
      columns:visible.map(i => allColumns[i]),
      query:"SELECT " + visible.map(i => "left(" + aliases[i] + "::VARCHAR, 100001)").join(",") + source + where,
      stats:{total, statuses}
    };
  }

  function run({sql:input, guided = false, status:filter, inspectChecks = false}) {
    const start = performance.now();
    if (filter !== undefined && (guided !== true || !statusNames.includes(filter)))
      throw Error("Choose a valid status for the guided preview.");
    const {sql, depends, from, allColumns} = inspect(input, guided === true ? catalogWidth : previewWidth);
    const preview = guided === true ? guidedPreview(from, allColumns, filter, inspectChecks===true) : null;
    const columns = preview?.columns ?? allColumns;
    const fields = columns.map(([name]) => name), types = columns.map(([, type]) => type);
    // Let DuckDB render exact decimals, timestamps, and nested types. Avoid
    // passing them through Arrow's JS numbers before the user sees them.
    const query = preview?.query ?? "SELECT left(COLUMNS(*)::VARCHAR, 100001)" + from;
    const result = connection.query(query + " LIMIT " + (previewSize + 1));
    const vectors = fields.map((_, i) => result.getChildAt(i));
    let length = 0;
    const rows = Array.from({length:Math.min(previewSize, result.numRows)}, (_, row) =>
      vectors.map((vector, i) => {
        const text = vector.get(row);
        if (text !== null && (text.length > 100000 || (length += text.length) > 2000000))
          throw Error("This preview is too large. Select fewer or shorter values.");
        return display(text, types[i]);
      }));
    const reply = {fields, types, rows, more:result.numRows > previewSize,
      ms:Math.round(performance.now() - start), depends};
    if (preview) Object.assign(reply, {canonicalSql:sql, allColumns, stats:preview.stats});
    return reply;
  }

  function profile(input) {
    const {sql} = validate(input);
    const start = performance.now();
    const report = connection.query("EXPLAIN (ANALYZE, FORMAT JSON) SELECT * FROM (\n" +
      sql + "\n) LIMIT " + (previewSize + 1));
    const raw = report.getChildAt(1)?.get(0);
    if (typeof raw !== "string" || raw.length > 2000000) throw Error("Plan unavailable or too large.");
    let plan = JSON.parse(raw).operator?.[0];
    // 2.0 wraps the measured query in collection and profiling operators.
    while (["RESULT_COLLECTOR","EXPLAIN_ANALYZE"].includes(plan?.name))
      plan = plan.children?.[0];
    if (!plan?.name)
      throw Error("No operator profile returned.");
    return {plan,ms:Math.round(performance.now()-start)};
  }

  function exportParquet(input) {
    const {sql} = validate(input);
    // Export the original, full, typed query. The display projection and
    // preview limit never enter COPY. Drop the write buffer even on failure.
    try {
      connection.query("COPY (\n" + sql + "\n) TO '" + output + "' (FORMAT PARQUET)");
      return {bytes:db.copyFileToBuffer(output)};
    } finally {
      db.dropFile(output);
    }
  }

  self.onmessage = async ({data}) => {
    try {
      if (status === "new" && data.op === "start") {
        status = "starting";
        const result = await start(data);
        status = "ready";
        postMessage(result);
      } else if (status === "ready" && data.op === "run") {
        postMessage(run(data));
      } else if (status === "ready" && data.op === "describe") {
        const {sql, allColumns} = inspect(data.sql, catalogWidth);
        postMessage({canonicalSql:sql, allColumns});
      } else if (status === "ready" && data.op === "profile") {
        postMessage(profile(data.sql));
      } else if (status === "ready" && data.op === "export") {
        const result = exportParquet(data.sql);
        postMessage(result, [result.bytes.buffer]);
      } else {
        throw Error("The worker isn't ready for that operation.");
      }
    } catch (err) {
      postMessage({error:String(err.message || err).slice(0, 1200)});
    }
  };
})();
