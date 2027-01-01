import { runTrial } from "./eval-trial.js";
import { createColumnTracer, sqlReferences } from "./column-lineage.js";
import { parameterPlaceholders, prepareParameters, validName } from "./parameters.js";
import { engineError, locate, preflight, qualifyTables, statementAt } from "./interactive-sql.js";
import { combinedFiles, defaultSeparator, delimitedInput, formatLabel, inputOptions } from "./input-options.js";
import { jsonLinesReader } from "./json-lines.js";
import { isRelationName, isSchemaName, schemaNames, sourceKey, sourceLayer } from "./schemas.js";
import { viewOrder } from "./view-order.js";
import { readRenames } from "./field-map.js";
import { dashboardGold } from "./dashboard-gold.js";
import { isCatalogSource } from "./dashboard-source.js";
import { validateTable, maxColumns, maxRows, maxTableBytes } from "./notebook-table.js";

// The build prepends DuckDB's blocking browser bindings. This worker owns one
// immutable set of sources and views. A change or Stop creates a new worker.
(() => {
  "use strict";
  let db, connection, parser;
  let status = "new";
  const catalog = new Map();
  const sessionViews = new Set();
  const goldDefinitions=new Map(), reusable=new Set();
  const gold = dashboardGold(catalog, sql => connection.query(sql));
  const traceColumns = createColumnTracer(catalog);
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

  function lockEngine(paths, schemas) {
    // These are generated virtual paths only. Neither local filenames nor
    // project aliases enter the path list. Reusing the export path requires
    // a fresh file length and bytes each time.
    connection.query([
      "SET threads=1", "SET memory_limit='256MB'", "SET max_temp_directory_size='0B'",
      "SET max_expression_depth=200", "SET enable_external_file_cache=false",
      "SET autoinstall_known_extensions=false", "SET autoload_known_extensions=false",
      "SET allow_community_extensions=false",
      "SET allowed_paths=[" + [...paths, output].map(path => "'" + path + "'").join(",") + "]",
      "SET errors_as_json=true", "SET enable_external_access=false", "SET lock_configuration=true",
      ...schemas.map(name => "CREATE SCHEMA " + quote(name)), 'CREATE SCHEMA "session"'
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

  function tokenOffsets(input) {
    if (typeof input !== "string" || input.includes("\0")) throw Error(statementHint);
    if (input.length > 16000) throw Error("Use up to 16,000 characters of SQL.");
    const tokens = db.tokenize(input);
    return tokens.offsets.filter((_, i) => tokens.types[i] !== duckdb.TokenType.COMMENT);
  }

  function parseRoot(source) {
    const parsed = JSON.parse(scalar(parser.query(source.sql)));
    if (parsed.error) throw locate(Error(parsed.error_message || statementHint),parsed,source);
    if (parsed.statements?.length !== 1) throw Error(statementHint);
    const root = parsed.statements[0].node;
    if (!queryNodes.has(root?.type)) throw Error(statementHint);
    return root;
  }

  function checkSchema(querySchema) {
    // A new empty schema can be selected before the next worker rebuild.
    // Only a qualified key in the current catalog can authorize a read.
    if (querySchema!==undefined && !isSchemaName(querySchema))
      throw Error("Choose a project schema for this query.");
  }

  function validate(input, options={}, original) {
    const {parameters, interactive, python, available=catalog, explainMissing, querySchema}=options;
    checkSchema(querySchema);
    // DuckDB token offsets count UTF-8 bytes. Ignore comments while locating
    // the optional final terminator. Never split quoted text at semicolons.
    const offsets = tokenOffsets(input);
    const bytes = new TextEncoder().encode(input);
    const decode = new TextDecoder();
    if (!offsets.length || !/^(select|with)\b/i.test(decode.decode(bytes.subarray(offsets[0]))))
      throw Error(statementHint);
    const end = offsets.at(-1);
    if (offsets.some(pos => pos !== end && bytes[pos] === 59)) throw Error(statementHint);
    const statement = bytes[end] === 59 ? decode.decode(bytes.subarray(0, end)) : input;
    const bindings=options.placeholders ? parameterPlaceholders(statement) : parameters;
    const {sql, slots, values, ranges} = prepareParameters(statement, bindings);
    const source = {input,sql,ranges,...original};
    const root = parseRoot(source);

    const depends = new Set(), bound = new Set(), references=new Map();
    const recursiveSteps=new WeakMap();
    function visit(node, scope) {
      if (node === null || typeof node !== "object") return;
      if (recursiveSteps.has(node)) scope=new Set(scope).add(recursiveSteps.get(node));
      if (node.class === "PARAMETER") {
        if (slots.get(node.query_location) !== node.identifier)
          throw Error("Use :name for parameters instead of ? or $ markers.");
        bound.add(node.query_location);
      }
      // CTE bodies see the outer scope and earlier definitions. Only the
      // recursive step sees the CTE itself. Its seed still reads the catalog.
      const ctes=node.cte_map?.map;
      if (Array.isArray(ctes)) {
        scope = new Set(scope);
        for (const {key,value} of ctes) {
          if (!/^[a-z_][a-z0-9_]*$/i.test(key))
            throw Error("Use letters, numbers, and underscores in WITH names.");
          if (value.query_node?.type==="RECURSIVE_CTE_NODE" && value.query_node.right)
            recursiveSteps.set(value.query_node.right,key.toLowerCase());
          visit(value,scope);
          scope.add(key.toLowerCase());
        }
      }
      if (node.type === "BASE_TABLE") {
        let schema = node.schema_name?.toLowerCase();
        const name = node.table_name.toLowerCase();
        if (!schema && !node.catalog_name && !scope.has(name) && querySchema && validName(node.table_name)) {
          schema=querySchema;
          references.set(node.query_location,name);
        }
        const key = schema + "." + name;
        if (options.dashboardDataset && (schema==="session" || schema==="python"))
          throw Error("Dashboard datasets cannot use session views or Python results. Choose a catalog table or saved view.");
        if (schema==="session" && !(interactive && sessionViews.has(key)))
          throw Error("Session views are only available in the current interactive session. Create the view again or use a saved view.");
        if (key==="python.result" && !python)
          throw Error("Publish python.result in this notebook before reading it from a SQL cell.");
        if (node.catalog_name || !(schema ? available.has(key) || (interactive && sessionViews.has(key)) ||
            (python && key==="python.result") : scope.has(name))) {
          if ((explainMissing || querySchema) && !node.catalog_name && schema && isRelationName(key))
            throw Error("Missing dependency. "+key+" is not in the catalog. Check its schema and name.");
          throw Error("Use schema.table from the catalog or a WITH name. In the SQL editor, you can also choose a schema for short names.");
        }
        if (schema) depends.add(key);
      }
      if (node.type === "TABLE_FUNCTION" && !tableFunctions.has(node.function?.function_name?.toLowerCase()))
        throw Error("Use catalog tables. File readers and dynamic SQL are disabled.");
      if (node.class === "FUNCTION" || node.class === "WINDOW") {
        if (node.catalog || (node.schema && node.schema.toLowerCase() !== "main") ||
            !functions.has(node.function_name?.toLowerCase()))
          throw Error("Function " + (node.function_name || "call") + " is unavailable in this workspace.");
      }
      for (const child of Object.values(node)) if (child!==node.cte_map) visit(child,scope);
    }
    visit(root, new Set());
    if (bound.size !== slots.size) throw Error("Use parameters only as scalar values.");
    if (references.size) {
      // Recheck the exact statement we will execute under the regular
      // qualified-only policy. Never change a shared connection setting.
      const {text,insertions}=qualifyTables(source,offsets,references,querySchema);
      return validate(text,{...options,querySchema:undefined},{input,insertions});
    }
    return {sql, statement, depends:[...depends], root, values, source, qualified:input};
  }

  function queryWithValues(sql, values, source) {
    try {
      if (!values?.length) return connection.query(sql);
      const statement = connection.prepare(sql);
      try { return statement.query(...values); }
      finally { statement.close(); }
    } catch (error) { throw engineError(error,source,sql); }
  }

  function describe(sql, limit, input, values, source) {
    const meta = queryWithValues("DESCRIBE " + sql, values, source);
    if (meta.numRows > limit) {
      if (input) changed(input, "extra columns exceed the " + limit + " column limit");
      throw Error("Choose up to " + limit + " columns.");
    }
    const names = meta.getChildAt(0), types = meta.getChildAt(1);
    return Array.from({length:meta.numRows}, (_, i) => [names.get(i), types.get(i)]);
  }

  function inspect(input, limit, options) {
    const parsed = validate(input, options);
    const from = " FROM (\n" + parsed.sql + "\n)";
    const allColumns=describe("SELECT *" + from, limit, undefined, parsed.values, parsed.source);
    return {...parsed, from, allColumns};
  }

  // No user DDL. Only the app can create a view, in this worker's separate
  // schema. Inputs must be saved catalog objects or inline query expressions.
  function sessionView({name,sql,parameters,querySchema}) {
    if (typeof name!=="string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(name))
      throw Error("Use a lowercase view name of up to 63 letters, numbers, and underscores.");
    if (parameters!==undefined && (!Array.isArray(parameters) || parameters.length))
      throw Error("Session views cannot include parameter values.");
    if (sessionViews.size>=32) throw Error("Use up to 32 views per session.");
    const key="session."+name;
    if (sessionViews.has(key)) throw Error(key+" already exists. Choose another name.");
    const parsed=inspect(sql,catalogWidth,{querySchema});
    queryWithValues("CREATE VIEW "+relation("session",name)+" AS\n"+parsed.sql+"\n",[],parsed.source);
    sessionViews.add(key);
    return {view:{kind:"view",layer:"session",name,columns:parsed.allColumns,depends:parsed.depends}};
  }

  // The logical kind describes the project object. A file-backed table can
  // use a DuckDB view internally, while a folder snapshot is materialized.
  function addRelation(kind, layer, name, sql, depends = [], materialize = false) {
    if (typeof name !== "string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(name))
      throw Error("Use a lowercase table name of up to 63 letters, numbers, and underscores.");
    const key = layer + "." + name;
    if (catalog.has(key)) throw Error("A table named " + key + " already exists.");
    const table = relation(layer, name);
    connection.query((materialize ? "CREATE TABLE " : "CREATE VIEW ") + table + " AS\n" + sql + "\n");
    // A wide dataset can be catalogued without previewing all of its fields.
    const columns = describe("SELECT * FROM " + table, catalogWidth);
    const tableInfo = {kind, layer, name, columns, depends};
    catalog.set(key, tableInfo);
    return tableInfo;
  }

  function inputRef(source) {
    const layer=sourceLayer(source);
    return {name:source.name,...(layer==="bronze"?{}:{layer})};
  }

  function changed(source, detail, columns) {
    if (source.fileCount)
      throw Error(detail+". Match the column names and types across all files.");
    const error=Error("Input changed for " + sourceKey(source) + ": " + detail +
      ". Choose a file matching the saved format, column names, and types.");
    if (columns) error.mismatch={...inputRef(source),columns};
    throw error;
  }

  function expectedSchemas(sources, expected, registered) {
    function checkedKey(input) {
      if (!input || !registered.includes(sourceLayer(input)) || typeof input.name!=="string" ||
          !isRelationName(sourceKey(input))) throw Error("Choose an existing project schema and a valid table name.");
      if (!formatLabel(input.format)) throw Error("Select a CSV, TSV, Parquet or JSON Lines file.");
      return sourceKey(input);
    }
    const keys=new Set();
    for (const source of sources) {
      const key=checkedKey(source);
      if (keys.has(key)) throw Error("A table named "+key+" already exists.");
      keys.add(key);
    }
    // Project open requires a complete mapping. Subsequent worker restarts
    // can also contain new imports, which have no previous schema yet.
    if (expected === undefined) return sources.map(s => s.columns);
    if (!Array.isArray(expected)) throw Error("Invalid project inputs.");
    const byKey = new Map();
    for (const input of expected) {
      const key=checkedKey(input);
      if (byKey.has(key)) changed(input, "duplicate project input");
      if (!Array.isArray(input.columns)) changed(input, "missing saved schema");
      byKey.set(key,input);
    }
    const schemas = sources.map(source => {
      const key=sourceKey(source);
      const spec = byKey.get(key);
      if (!spec) changed(source, "extra input");
      if (spec.format !== source.format) changed(source, "expected " + spec.format + ", received " + source.format);
      if (spec.fileCount !== source.fileCount) changed(source, "check the number of selected files");
      byKey.delete(key);
      return spec.columns;
    });
    if (byKey.size) changed(byKey.values().next().value, "missing input");
    return schemas;
  }

  function inputQuery(source, reader, expected, folder) {
    const {renames,csv}=source;
    const from = " FROM " + reader;
    if (expected === undefined && renames === undefined) return "SELECT *" + from;
    if (!Array.isArray(expected) || !expected.length || expected.length > catalogWidth ||
        expected.some(pair => !Array.isArray(pair) || pair.length !== 2 ||
          pair.some(s => typeof s !== "string" || !s || s.includes("\0"))))
      changed(source, "invalid saved columns");
    // Compare the whole file against the explicitly mapped header names,
    // then expose only the original names and order to downstream SQL.
    const saved = expected;
    if (renames !== undefined) {
      let fields;
      try { fields = new Map(readRenames(renames, saved)); }
      catch { changed(source, "invalid field mapping"); }
      expected = saved.map(([key, type]) => [fields.get(key) ?? key, type]);
    }
    // Convert only after matching raw headers. A stored DATE in the
    // logical schema is still a VARCHAR in the selected CSV file.
    if (csv?.types) expected = expected.map(([key]) => [key,"VARCHAR"]);
    const wanted = new Map(expected);
    if (wanted.size !== expected.length) changed(source, "duplicate saved column");
    const actual = describe("SELECT *" + from, catalogWidth, source);
    const found = new Map(actual);
    const short = s => s.length > 60 ? s.slice(0, 59) + "…" : s;
    const missing = expected.filter(([key]) => !found.has(key));
    const extra = actual.filter(([key]) => !wanted.has(key));
    const types = expected.filter(([key, type]) => found.has(key) && found.get(key) !== type);
    const details = [];
    const list = pairs => pairs.slice(0, 3).map(([key]) => short(key)).join(", ") + (pairs.length > 3 ? "…" : "");
    if (missing.length) details.push("missing " + list(missing));
    if (extra.length) {
      if (!folder) details.push("extra " + list(extra));
      else for (const [field,type] of extra) {
        const known=folder.ignored.get(field) ?? folder.additions.get(field);
        if (known!==undefined && known!==type) changed(source,"type of excluded field " + short(field) + " changed");
        if (!known) {
          if (!folder.review) changed(source,"extra " + list(extra));
          folder.additions.set(field,type);
          if (folder.ignored.size + folder.additions.size > 64)
            changed(source,"more than 64 excluded fields");
        }
      }
    }
    if (types.length) {
      const [key, type] = types[0];
      details.push("type of " + short(key) + " expected " + short(type) + ", found " + short(found.get(key)));
    }
    if (details.length) changed(source, details.join(" · "), actual);
    // UNION ALL, ORDER BY position, and SELECT * must see the saved order.
    // Only names confirmed against DuckDB's metadata enter this projection.
    const projection = expected.map(([key], i) => key === saved[i][0] ? quote(key) : quote(key) + " AS " + quote(saved[i][0]));
    return "SELECT " + projection.join(", ") + from;
  }

  // Only explicit conversions can change the CSV text defaults. Check
  // every row before binding, including any values after the preview.
  function typedCSV(source, sql) {
    const {csv}=source;
    if (!csv?.types) return sql;
    const fields = new Map(describe(sql,catalogWidth,source));
    const casts=[], invalid=[];
    for (const [key,kind] of csv.types) {
      if (fields.get(key)!=="VARCHAR") changed(source,"missing text field " + key);
      const col=quote(key), trimmed="trim("+col+")";
      let expression;
      if (kind==="integer" || kind==="decimal") {
        const pattern=kind==="integer"?"[+-]?[0-9]+":"[+-]?([0-9]+([.][0-9]{0,6})?|[.][0-9]{1,6})";
        const type=kind==="integer"?"BIGINT":"DECIMAL(24,6)";
        expression="CASE WHEN regexp_full_match("+trimmed+", '"+pattern+"') THEN TRY_CAST("+trimmed+" AS "+type+") END";
      } else {
        const format={ymd:"%Y-%m-%d",mdy:"%m/%d/%Y",dmy:"%d/%m/%Y"}[kind];
        // STRPTIME accepts a short year such as 26 as year 0026.
        const pattern=kind==="ymd"?"[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}":"[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}";
        expression="CASE WHEN regexp_full_match("+trimmed+", '"+pattern+"') THEN TRY_STRPTIME("+trimmed+", '"+format+"')::DATE END";
      }
      casts.push(expression+" AS "+col);
      invalid.push("count(*) FILTER (WHERE "+col+" IS NOT NULL AND ("+expression+") IS NULL)");
    }
    const from=" FROM ("+sql+") AS csv_source";
    const counts=connection.query("SELECT "+invalid.join(", ")+from);
    for (const [i,[key]] of csv.types.entries()) {
      const n=Number(counts.getChildAt(i).get(0));
      if (n) throw Error("Cannot convert "+n.toLocaleString()+(n===1?" value":" values")+" in "+key+
        (source.fileCount?"":" on "+sourceKey(source))+
        ". Choose another type or keep the column as text.");
    }
    return "SELECT * REPLACE ("+casts.join(", ")+")"+from;
  }

  // A malformed row can make automatic dialect detection skip the header
  // or fall back to one text column. Pin unambiguous header separators and
  // leave quoted commas, embedded newlines and escaped quotes to DuckDB.
  function csvDialect(input, key, folder, {format,csv}) {
    const prefix = new FileReaderSync().readAsText(input.slice(0, 65536));
    const separators = new Set();
    let quoted = false, named = false, complete = input.size <= 65536;
    for (const c of prefix) {
      if (c === '"') quoted = !quoted;
      else if (!quoted && (c === "\r" || c === "\n")) { complete = true; break; }
      else if (!quoted && ",;\t|".includes(c)) separators.add(c);
      else if (c.trim()) named = true;
    }
    if (complete && (!named || quoted))
      throw Error("Check the "+formatLabel(format)+" header for " + key + ". Use a nonempty first row and close any quoted fields.");
    // A standalone export may use another common delimiter. For a mixed
    // or unusually long header keep detection, but reject a collapsed row.
    const delimiter = csv?.delimiter || defaultSeparator(format,folder) ||
      (complete && separators.size <= 1 ? [...separators][0] || "," : null);
    const dialect = ", comment='', skip=0, quote='\"', escape='\"', null_padding=false" +
      (delimiter ? ", delim='" + delimiter + "'" : "") + (folder ? ", allow_quoted_nulls=false" : "");
    // TSV always has a known separator. Other punctuation may be part of
    // a single column name. Preserve the existing CSV ambiguity check.
    return {dialect, multi:format==="tsv"?separators.has(delimiter):separators.size>0};
  }

  function registerInputs(sources, schemas) {
    const paths = [];
    const jsonLines=jsonLinesReader(catalogWidth);
    const readers = sources.map(source => {
      const {format,file,files}=source;
      const key=sourceKey(source);
      const batch = files === undefined ? [file] : files;
      if (!Array.isArray(batch) || !batch.length) throw Error("No files selected for " + key + ".");
      return batch.map((input,index) => {
        if (!(input instanceof File)) throw Error("Select a CSV, TSV, Parquet or JSON Lines file.");
        const path = "input_" + paths.length + "." + format;
        paths.push(path);
        let records;
        if (format==="jsonl") {
          try { records=jsonLines(input); }
          catch (error) {
            // Point the import review to the right selection even when two
            // files have the same name. Never parse the diagnostic text.
            error.invalidSource=key;
            if(source.fileCount) error.message="File "+(index+1)+" · "+error.message;
            throw error;
          }
        }
        if (!input.size) throw Object.assign(Error("A selected file for " + key + " is empty."),{invalidSource:key});
        db.registerFileHandle(path, records?.file ?? input, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true);
        if (records) {
          // Only generated field IDs reach the JSON reader. No inference,
          // source paths or user-supplied SQL. Restore labels by projection.
          const columns=records.fields.map(({id})=>id+":'VARCHAR'").join(",");
          const projection=records.fields.map(({name,id})=>id+" AS "+quote(name)).join(",");
          return {sql:"(SELECT "+projection+" FROM read_json('"+path+"', format='newline_delimited', " +
            "auto_detect=false, records=true, maximum_object_size=4194304, columns={"+columns+"}))"};
        }
        if (format === "parquet") return {sql:"read_parquet('" + path + "', hive_partitioning=false)"};
        let dialect,multi;
        try { ({dialect,multi} = csvDialect(input, key, files !== undefined && !source.fileCount, source)); }
        catch(error){
          if(source.fileCount) error.message="File "+(index+1)+" · "+input.name+" · Check the header and quotes.";
          throw Object.assign(error,{invalidSource:key});
        }
        const csv=header=>"read_csv('" + path + "', header="+header+", all_varchar=true, parallel=false, strict_mode=true" +
          dialect + ")";
        return {sql:csv(true),multi,header:source.fileCount?csv(false):null};
      });
    });
    lockEngine(paths, schemas);
    return readers;
  }

  function addFiles(source, readers, expected, review) {
    const {name,format,recordKey,files,ignoredColumns}=source;
    const layer=sourceLayer(source), table=sourceKey(source);
    const extras=expected && !source.fileCount?{ignored:new Map(ignoredColumns),additions:new Map(),review}:null;
    const direct=!!source.fileCount || (recordKey===null && (readers.length===1 || source.rowMode==="append"));
    const contributions=review ? readers.map(()=>({raw:0,kept:0})) : null;
    function folderCounts(raw,kept) {
      const additions=extras?.additions.size?[...extras.additions]:null;
      return {...inputRef(source),raw,kept,...(additions?{additions}:{}),...(review?{contributions}:{})};
    }
    function credit(sql,field) {
      const counts=connection.query(sql);
      const index=counts.getChildAt(0), rows=counts.getChildAt(1);
      for (let i=0; i<counts.numRows; i++) contributions[index.get(i)][field]=Number(rows.get(i));
    }
    let columns = expected, fields, key, appended=0;
    // Aggregate complete typed records within each file, including nulls.
    // Use internal names so headers cannot collide with the bookkeeping.
    // Loading one file at a time avoids a deep UNION for long histories.
    for (const [i, reader] of readers.entries()) {
      try {
        // DuckDB can invent names for empty or duplicate headers. Compare
        // its parsed first record with the exposed labels before matching
        // any fields, even if another file has those exact generated names.
        if (reader.header) {
          const fields=describe("SELECT * FROM "+reader.sql,catalogWidth,source);
          const raw=connection.query("SELECT * FROM "+reader.header+" LIMIT 1");
          if (!raw.numRows || raw.numCols!==fields.length ||
              fields.some(([name],n)=>!name.trim() || name!==raw.getChildAt(n).get(0)))
            throw Error("Give each column a unique, nonempty header. Check for extra spaces.");
        }
        const sql = typedCSV(source,inputQuery(source,reader.sql,columns,extras));
        if (reader.multi && !columns && describe(sql,catalogWidth,source).length===1)
          throw Error("Invalid Input Error: ambiguous CSV separator.");
        if (direct) {
          // Materialize each file once in the first file's column order.
          // Count the in-memory table, never rescan a source for its size.
          if (!i) columns=addRelation("table",layer,name,sql,[],true).columns;
          else connection.query("INSERT INTO "+relation(layer,name)+" "+sql);
          if (review || i===readers.length-1) {
            const total=Number(scalar(connection.query("SELECT count(*) FROM "+relation(layer,name))));
            if (!Number.isSafeInteger(total)) throw Error("Too many rows to count exactly in "+table+".");
            if (review) contributions[i]={raw:total-appended,kept:total-appended};
            appended=total;
          }
          continue;
        }
        if (i === 0) {
          columns ??= describe(sql, catalogWidth, source);
          fields = columns.map((_, n) => "c" + n);
          key = fields[columns.findIndex(([label]) => label === recordKey)];
          if (recordKey !== null && !key)
            throw Error("Choose an existing record key column for " + table + ".");
        }
        const dest = i === 0 ? "CREATE TEMP TABLE dv_files AS " : "INSERT INTO dv_files ";
        connection.query(dest + "SELECT *, count(*) AS copies" + (review?", "+i+" AS file_index":"") + " FROM (" + sql +
          ") AS records(" + fields.join(",") + ") GROUP BY ALL");
      } catch (error) {
        // DuckDB's full parser diagnostics may echo records and suggest
        // disabling strict mode. Give a correction the user can make instead.
        error=engineError(error);
        if(source.fileCount){
          const reason=/^(Invalid Input|Conversion|IO) Error/i.test(error.message)
            ?"Check the "+formatLabel(format)+" file"+(delimitedInput(format)?", separator, quotes and field counts":"")+"."
            :error.message;
          throw Error("File "+(i+1)+" · "+files[i].name+" · "+reason);
        }
        if (delimitedInput(format) && /^(Invalid Input|Conversion|IO) Error/i.test(error.message))
          throw Error("Could not read " + files[i].name + " for " + table +
            ". Check the "+formatLabel(format)+" header, separator, field counts, quotes, and line endings.");
        if (format === "parquet" && /^(Invalid Input|Conversion|IO) Error/i.test(error.message))
          throw Error("Could not read " + files[i].name + " for " + table + ". Check the Parquet file.");
        if (format === "jsonl" && /^(Invalid Input|Conversion|IO) Error/i.test(error.message))
          throw Error("Could not read " + files[i].name + " for " + table + ". Check the JSON Lines file.");
        throw Error(error.message + " Check " + files[i].name + ".");
      }
    }
    if (direct) return folderCounts(appended,appended);
    // Attribute each retained group to one file only during review. Break
    // ties by the original file order, even if DuckDB groups out of order.
    if (review) credit("SELECT file_index, sum(copies)::BIGINT FROM dv_files GROUP BY file_index","raw");
    const owner=key ? "min(file_index)" : "arg_max(file_index, (copies, -file_index))";
    // For counts [2, 3, 1] keep three copies, or one for a unique key.
    // Each distinct record now occupies one row, so a repeated key here
    // necessarily has different payloads and must block the refresh.
    connection.query("CREATE TEMP TABLE dv_counts AS SELECT " + fields.join(",") +
      ", sum(copies)::BIGINT AS raw, " + (key ? "1" : "max(copies)") + " AS kept" +
      (review?", "+owner+" AS file_index":"") + " FROM dv_files GROUP BY ALL");
    connection.query("DROP TABLE dv_files");
    const checks = key ? ", count(*) FILTER (WHERE " + key + " IS NULL OR regexp_full_match(" +
      key + "::VARCHAR, '[[:space:]\\p{Z}\\x{FEFF}]*')), count(*) - count(DISTINCT " + key + ")" : "";
    const stats = connection.query("SELECT coalesce(sum(raw),0)::BIGINT, coalesce(sum(kept),0)::BIGINT, count(*)" +
      checks + " FROM dv_counts");
    const count = i => Number(stats.getChildAt(i).get(0));
    const raw = count(0), kept = count(1);
    if (!Number.isSafeInteger(raw) || !Number.isSafeInteger(kept))
      throw Error("Too many rows to count exactly in " + table + ".");
    if (key && count(3)) throw Error("Missing or blank record keys in " + table + ". Check the ID column " + quote(recordKey) + ".");
    if (key && count(4)) throw Error("Conflicting records share a key in " + table + ". Check " + quote(recordKey) + " in the source files.");
    if (review) credit("SELECT file_index, sum(kept)::BIGINT FROM dv_counts GROUP BY file_index","kept");

    // Materialize only the kept rows in this worker's in-memory database.
    const projection = columns.map(([label], i) => fields[i] + " AS " + quote(label));
    const repeat = kept > count(2) ? ", LATERAL range(kept)" : "";
    addRelation("table", layer, name, "SELECT " + projection.join(",") + " FROM dv_counts" + repeat, [], true);
    connection.query("DROP TABLE dv_counts");
    return folderCounts(raw,kept);
  }

  function forView(key,work) {
    try { return work(); }
    catch (error) {
      const problem = engineError(error);
      problem.message = "Could not bind "+key+". "+problem.message;
      throw problem;
    }
  }

  function installViews(views) {
    const edges = new Map([...catalog.keys()].map(key=>[key,[]]));
    for (const key of views.keys()) {
      if (catalog.has(key)) throw Error("A table named "+key+" already exists.");
      edges.set(key,[]);
    }
    // Resolve every reference before creating the first view. The catalog
    // itself only ever contains relations that have really been bound.
    const sources = new Map();
    for (const [key,view] of views) {
      const {depends,source} = forView(key,()=>validate(view.sql,{available:edges,explainMissing:true}));
      edges.set(key,depends);
      sources.set(key,source);
    }
    for (const key of viewOrder(edges)) {
      if (!views.has(key)) continue;
      const {layer,name,reuse} = views.get(key);
      const source = sources.get(key), depends = edges.get(key);
      forView(key,()=>{
        const view = addRelation("view",layer,name,source.sql,depends);
        gold.register(key,source.sql,depends);
        if (layer==="gold") {
          goldDefinitions.set(key,source.input);
          if (reuse===true) reusable.add(key);
        }
        // Reparse one statement for lineage instead of retaining every parse
        // tree across the dependency walk for a large project.
        view.lineage = traceColumns(parseRoot(source),view.columns,view);
      });
    }
  }

  async function start(data) {
    const {sources, expected, checkViews} = data;
    const registered = schemaNames(data);
    const views = new Map();
    for (const view of data.views) {
      const {layer,name} = view;
      if (!registered.includes(layer) || (data.schemas === undefined && layer === "bronze"))
        throw Error(data.schemas === undefined ? "Save a view in Silver or Gold." : "Choose an existing project schema.");
      if (typeof name!=="string" || !isRelationName(layer+"."+name)) throw Error("Invalid saved view name.");
      const key = layer+"."+name;
      if (views.has(key)) throw Error("A view named "+key+" already exists.");
      views.set(key,view);
    }
    const schemas = expectedSchemas(sources, expected, registered);
    for (const source of sources) {
      if (source.fileCount!==undefined) {
        if (!Array.isArray(source.files) || source.recordKey!==undefined || source.ignoredColumns!==undefined)
          changed(source,"choose the complete set of files without folder rules");
        combinedFiles(source.files,source.format,source.fileCount);
      }
      if (source.files !== undefined && source.renames !== undefined)
        changed(source, "renamed fields apply only to standalone files");
      if (source.rowMode !== undefined && (source.rowMode!=="append" || source.files===undefined || source.recordKey!==null))
        changed(source, "append mode requires a folder without a record key");
    }
    for (const [i,s] of sources.entries()) inputOptions({...s,columns:schemas[i],pattern:!!s.files});
    await loadEngine(data);
    const readers = registerInputs(sources, registered);
    const folderStats = [];
    sources.forEach((source, i) => {
      if (source.files !== undefined) folderStats.push(addFiles(source, readers[i], schemas[i], !!source.fileCount || data.reviewAdditions===true));
      else {
        const {sql,multi} = readers[i][0];
        try {
          const raw = inputQuery(source,sql,schemas[i]);
          const table = addRelation("table",sourceLayer(source),source.name,typedCSV(source,raw));
          if (multi && table.columns.length===1) throw Error("Invalid Input Error: ambiguous CSV separator.");
        } catch (error) {
          error=engineError(error);
          if (delimitedInput(source.format) && /^(Invalid Input|Conversion|IO) Error/i.test(error.message))
            error=Error("Cannot parse " + sourceKey(source) +
              ". Check the "+formatLabel(source.format)+" header, separators, quoting, column count, and consistent line endings.");
          if (source.format==="tsv") error.invalidSource=sourceKey(source);
          if (source.format === "parquet" && /^(Invalid Input|Conversion|IO) Error/i.test(error.message))
            throw Error("Cannot parse " + sourceKey(source) + ". Check the Parquet file.");
          if (source.format === "jsonl" && /^(Invalid Input|Conversion|IO) Error/i.test(error.message))
            throw Error("Cannot parse " + sourceKey(source) + ". Check the JSON Lines file.");
          throw error;
        }
      }
    });
    installViews(views);
    if (checkViews === true) scanViews();
    return {version:scalar(connection.query("SELECT version()")), catalog:[...catalog.values()], folderStats};
  }

  // Resolve source references with the existing parser and marker policy.
  // Never bind real parameter values, describe, plan or run these reads.
  function impact(items) {
    if(!Array.isArray(items) || items.length>24) throw Error("Review up to 24 sources at once.");
    return items.map(item=>{
      const matches=[];
      try {
        const {sql:input,querySchema}=typeof item==="string"?{sql:item}:item;
        preflight(input,tokenOffsets(input),(sql,{parameters})=>{
          const {root,depends}=validate(sql,{parameters,querySchema});
          matches.push({depends,...sqlReferences(root,catalog)});
        });
        return {matches};
      } catch {
        // A broken statement or an unknown session relation must not
        // prevent reviewing other documents. Do not return diagnostics.
        return {matches,incomplete:true};
      }
    });
  }

  // A count alone can skip expressions such as casts. Consume every
  // value in a scalar aggregate without returning the rows to JS.
  function scanValues(from, values, source) {
    queryWithValues("SELECT bit_xor(hash(*COLUMNS(*)))" + from, values, source);
  }

  // Decisions share one execution, including for volatile queries. Aggregate
  // the entire input in DuckDB and never send its value back to the job UI.
  function compareResult({from,values,source,allColumns},comparisons){
    if(!Array.isArray(comparisons) || !comparisons.length || comparisons.length>31)
      throw Error("Choose valid task comparisons.");
    const type=allColumns[0]?.[1];
    const boolean=type==="BOOLEAN";
    if(allColumns.length!==1 || (!boolean && !/^U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)$/.test(type))){
      scanValues(from,values,source);
      return comparisons.map(()=>allColumns.length===1?"type":"shape");
    }
    const row=queryWithValues("SELECT count(*), first(dv_scalar)::VARCHAR"+from+" AS dv_input(dv_scalar)",values,source);
    if(Number(scalar(row))!==1) return comparisons.map(()=>"shape");
    const raw=row.getChildAt(1).get(0);
    if(raw===null) return comparisons.map(()=>"null");
    const result=boolean?raw==="true":Number(raw);
    if(!boolean && !Number.isSafeInteger(result)) return comparisons.map(()=>"range");
    return comparisons.map(({operator,value})=>{
      if(typeof value!==typeof result || (!boolean && !Number.isSafeInteger(value))) return "type";
      if(operator==="==") return result===value;
      if(operator==="!=") return result!==value;
      if(!boolean){
        if(operator===">") return result>value;
        if(operator===">=") return result>=value;
        if(operator==="<") return result<value;
        if(operator==="<=") return result<=value;
      }
      return "type";
    });
  }

  function scanViews(only) {
    const entries=only===undefined ? catalog.values() : [catalog.get(only)];
    for (const entry of entries) {
      if (!entry) throw Error("Select an existing table to scan.");
      const {kind,layer,name}=entry;
      if (only===undefined && kind==="table") continue;
      try {
        scanValues(" FROM " + relation(layer, name));
      } catch (error) {
        // Parser diagnostics may include the entire offending record.
        if (kind==="table") throw Error("Could not read "+layer+"."+name+
          ". Check the file format and, for CSV or TSV, the separator, field counts, quotes, and line endings.");
        // A failed cast can include the entire value in the engine error.
        const hint=String(engineError(error).message).startsWith("Conversion Error") ?
          "Type conversion failed. Check the input types and casts." :
          "Check the view SQL and its inputs in the SQL editor.";
        throw Error("Could not refresh "+layer+"."+name+". "+hint);
      }
    }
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

  // DuckDB executes the selected statement once, with the caller's bindings.
  // Bound the materialized bytes before copying strings out of the engine.
  function snapshot(parsed, fields, types) {
    validateTable({fields,types,rows:[]});
    const names=fields.map((_,i)=>"c"+i);
    queryWithValues("CREATE TABLE python.snapshot AS SELECT COLUMNS(*)::VARCHAR"+parsed.from+
      " AS dv_input("+names.join(",")+") LIMIT "+(maxRows+1),parsed.values,parsed.source);
    const size=names.map(name=>"coalesce(strlen("+name+"),0)").join("+");
    const summary=connection.query("SELECT count(*),sum("+size+")::BIGINT FROM python.snapshot");
    if (Number(scalar(summary))>maxRows || Number(summary.getChildAt(1).get(0))>maxTableBytes)
      throw Error("Share up to 10,000 rows, 32 columns and 4 MiB with Python.");
    const result=connection.query("SELECT * FROM python.snapshot");
    const vectors=fields.map((_,i)=>result.getChildAt(i));
    const rows=Array.from({length:result.numRows},(_,i)=>vectors.map(v=>v.get(i)));
    return validateTable({fields,types,rows});
  }

  // Nothing from the notebook becomes a catalog entry or session view.
  // Even a failed statement discards the temporary schema and both tables.
  function notebook({op,sql,parameters,table,capture}) {
    const query={sql,parameters,interactive:true};
    const python=op!=="notebook" || table!=null;
    if (!python && !capture) return run(query);
    connection.query("BEGIN");
    try {
      connection.query("CREATE SCHEMA python");
      if (python) {
        const {fields,types,rows}=validateTable(table);
        // Only allowlisted types and quoted identifiers enter SQL. All values
        // travel in one bound JSON array. CAST every row, including unseen ones.
        const columns=fields.map((field,i)=>"r["+(i+1)+"]::"+types[i]+" AS "+quote(field));
        try {
          queryWithValues("CREATE TABLE python.result AS SELECT "+columns.join(",")+
            " FROM (SELECT unnest(?::JSON::VARCHAR[][]) AS r)",[JSON.stringify(rows)]);
        } catch {
          throw Error("A Python value does not fit its declared SQL type.");
        }
        if (op==="validateNotebookTable") return {valid:true};
        if (op==="notebookParquet") {
          // Parquet has no native 128-bit integer. Never let COPY round one.
          if (types.some(type=>type==="HUGEINT" || type==="UHUGEINT"))
            throw Error("Publish 128-bit Python integers as text to keep them exact in Parquet.");
          return copyParquet("python.result");
        }
      }
      return run(query,false,{python,capture:capture===true});
    } finally {
      connection.query("ROLLBACK");
    }
  }

  function requireDashboardSources(depends) {
    if (!depends.length || !depends.every(key=>isCatalogSource(catalog.get(key))))
      throw Error("Choose at least one catalog table or saved view for this dataset.");
  }

  function run({sql:input, guided = false, status:filter, inspectChecks = false, parameters, interactive, querySchema,
    rowLimit=previewSize}, dashboard = false, cell, named, sample=false) {
    const start = performance.now();
    if (filter !== undefined && (guided !== true || !statusNames.includes(filter)))
      throw Error("Choose a valid status for the guided preview.");
    if (guided && parameters?.length) throw Error("Use parameters in the SQL editor or a SQL cell.");
    const widePreview=interactive===true && !guided && !dashboard;
    const limit=cell?.capture?maxColumns:guided===true || widePreview?catalogWidth:previewWidth;
    const parsed = inspect(input,limit,{parameters,interactive:widePreview,python:cell?.python,querySchema});
    const {sql, depends, from, allColumns, values} = parsed;
    if (dashboard) requireDashboardSources(depends);
    const prepared = named ? gold.named(named) : dashboard===true && gold.prepare(parsed);
    const source = prepared ? " FROM (\n" + prepared.sql + "\n)" : from;
    const preview = guided === true ? guidedPreview(source, allColumns, filter, inspectChecks===true) : null;
    const columns = preview?.columns ?? allColumns.slice(0,previewWidth);
    const fields = columns.map(([name]) => name), types = columns.map(([, type]) => type);
    if (cell?.capture) {
      const data=snapshot(parsed,fields,types);
      const rows=data.rows.slice(0,previewSize).map(row=>row.map((v,i)=>display(v,types[i])));
      return {fields,types,rows,more:data.rows.length>previewSize,snapshot:data,
        ms:Math.round(performance.now()-start),depends};
    }
    // Let DuckDB render exact decimals, timestamps, and nested types. Avoid
    // passing them through Arrow's JS numbers before the user sees them.
    let query = preview?.query ?? "SELECT left(COLUMNS(*)::VARCHAR, 100001)" + source;
    if (widePreview && allColumns.length>previewWidth) {
      const aliases=allColumns.map((_,i)=>"dv_col_"+i);
      query="SELECT "+aliases.slice(0,previewWidth).map(alias=>"left("+alias+"::VARCHAR, 100001)").join(",")+
        source+" AS dv_input("+aliases.join(",")+")";
    }
    // Larger editor limits share the original 200 x 150 displayed-cell budget.
    // Look ahead once at the effective limit, without counting the full result.
    const size = Math.min(rowLimit, Math.floor(previewSize * previewWidth / fields.length));
    const result = queryWithValues(query + " LIMIT " + (sample?5:size + 1), values, parsed.source);
    const vectors = fields.map((_, i) => result.getChildAt(i));
    let length = 0;
    const rows = Array.from({length:Math.min(size, result.numRows)}, (_, row) =>
      vectors.map((vector, i) => {
        const text = vector.get(row);
        if (text !== null && (text.length > 100000 || (length += text.length) > 2000000))
          throw Error(widePreview && size>50 && text.length<=100000
            ? "This preview is too large. Choose a smaller preview limit or select fewer columns."
            : "This preview is too large. Select fewer or shorter values.");
        return display(text, types[i]);
      }));
    const reply = {fields, types, rows, more:result.numRows > size,
      ms:Math.round(performance.now() - start), depends};
    if (widePreview && allColumns.length>previewWidth) reply.columnCount=allColumns.length;
    if (preview) Object.assign(reply, {canonicalSql:sql, allColumns, stats:preview.stats});
    if (dashboard || named) reply.materialization = prepared?.materialization ?? {mode:"live"};
    return reply;
  }

  // Requests address one saved result by catalog key. The page cannot pass
  // alternate SQL, an alias or a temporary table through this operation.
  function goldPreview({key,sample=false}){
    if(!reusable.has(key) || typeof sample!=="boolean")
      throw Error("Enable reuse on the saved Gold view first.");
    const options={sql:goldDefinitions.get(key),guided:!sample};
    try{return run(options,false,null,key,sample);}
    catch(error){
      if(!gold.clear()) throw error;
      return {...run(options,false,null,null,sample),materialization:{mode:"live"}};
    }
  }

  function dashboardQuery({sql,parameters}) {
    try { return run({sql,parameters}, true); }
    catch (error) {
      // A different dashboard table may have used memory this query needs,
      // even during binding. Retry once with the whole budget and live SQL.
      if (!gold.clear()) throw error;
      return run({sql,parameters},"live");
    }
  }

  function profile({sql:input, parameters, interactive,querySchema}) {
    const {sql, values, source} = validate(input, {parameters,interactive:interactive===true,querySchema});
    const start = performance.now();
    const report = queryWithValues("EXPLAIN (ANALYZE, FORMAT JSON) SELECT * FROM (\n" +
      sql + "\n) LIMIT " + (previewSize + 1), values, source);
    const raw = report.getChildAt(1)?.get(0);
    if (typeof raw !== "string" || raw.length > 2000000) throw Error("Plan unavailable or too large.");
    let plan = JSON.parse(raw).operator?.[0];
    // Prepared statements add an EXECUTE wrapper around the measured query.
    while (["RESULT_COLLECTOR","EXPLAIN_ANALYZE","EXECUTE"].includes(plan?.name?.trim()) &&
           plan.children?.length===1)
      plan = plan.children?.[0];
    if (!plan?.name)
      throw Error("No operator profile returned.");
    return {plan,ms:Math.round(performance.now()-start)};
  }

  function exportParquet({sql:input, parameters, interactive,querySchema}) {
    const {sql, values, source} = validate(input, {parameters,interactive:interactive===true,querySchema});
    return copyParquet("(\n" + sql + "\n)", values, source);
  }

  // Copy only a validated query or the fixed typed Python table. The preview
  // limit never enters COPY. Drop the write buffer even on failure.
  function copyParquet(relationSQL, values, source) {
    try {
      queryWithValues("COPY " + relationSQL + " TO '" + output + "' (FORMAT PARQUET)", values, source);
      return {bytes:db.copyFileToBuffer(output)};
    } finally {
      db.dropFile(output);
    }
  }

  self.onmessage = async ({data}) => {
    try {
      if (data.rowLimit !== undefined && (data.op !== "run" || data.interactive !== true ||
          data.guided || data.workflow || ![50, previewSize, 1000].includes(data.rowLimit)))
        throw Error("Choose a preview limit of 50, 200 or 1,000 rows in the SQL editor.");
      // Give other workloads the worker's full memory budget.
      if (!["dashboard","dashboardDataset","goldPreview","reuse","dependencies","qualify"].includes(data.op))
        gold.clear(data.op==="run" && !data.interactive ? reusable : null);
      if (status === "new" && data.op === "start") {
        status = "starting";
        const result = await start(data);
        status = "ready";
        postMessage(result);
      } else if(status==="ready" && data.op==="reuse"){
        if(typeof data.enabled!=="boolean" || !goldDefinitions.has(data.key))
          throw Error("Choose a saved Gold view.");
        if(data.enabled) reusable.add(data.key);
        else{reusable.delete(data.key);gold.clear(reusable);}
        postMessage({enabled:data.enabled});
      } else if(status==="ready" && data.op==="goldPreview"){
        postMessage(goldPreview(data));
      } else if (status === "ready" && data.op === "run") {
        if (data.workflow === true) {
          const query=inspect(data.sql,catalogWidth,{parameters:data.parameters,querySchema:data.querySchema});
          const {from,values,source,depends}=query;
          if(data.comparisons!==undefined) postMessage({depends,decisions:compareResult(query,data.comparisons)});
          else{
            scanValues(from,values,source);
            postMessage({depends});
          }
        } else postMessage(run(data));
      } else if (status === "ready" && (data.op==="notebook" || data.op==="validateNotebookTable")) {
        postMessage(notebook(data));
      } else if (status === "ready" && data.op === "statementAt") {
        checkSchema(data.querySchema);
        postMessage(statementAt(data.sql,tokenOffsets(data.sql),data.caret));
      } else if (status === "ready" && data.op === "statements") {
        const interactive=data.workflow!==true && data.interactive!==false;
        postMessage(preflight(data.sql,tokenOffsets(data.sql),(sql,{parameters})=>
          validate(sql,{parameters,interactive,querySchema:data.querySchema})));
      } else if (status === "ready" && data.op === "qualify") {
        const {qualified}=validate(data.sql,{querySchema:data.querySchema,placeholders:true,explainMissing:true});
        postMessage({sql:qualified});
      } else if (status === "ready" && data.op === "impact") {
        postMessage({sources:impact(data.items)});
      } else if (status === "ready" && data.op === "sessionView") {
        postMessage(sessionView(data));
      } else if (status === "ready" && data.op === "dashboardDataset") {
        const {statement,allColumns,depends,from,values,source}=inspect(data.sql,150,
          {dashboardDataset:true,explainMissing:true,parameters:data.parameters});
        requireDashboardSources(depends);
        // Add to dashboard and CLI validation request a full scan. Rebinding
        // a saved dataset on open or refresh checks just the definition.
        if (data.checkRows===true) {
          try { scanValues(from,values,source); }
          catch { throw Error("Could not validate all dataset rows. Check conversions and expressions beyond the preview."); }
        }
        // Keep named markers in the reusable source. Positional parameters
        // and their casts belong only to this particular prepared statement.
        postMessage({sql:statement,columns:allColumns,depends});
      } else if (status === "ready" && data.op === "dashboard") {
        postMessage(dashboardQuery(data));
      } else if (status === "ready" && data.op === "scan" && typeof data.key === "string") {
        scanViews(data.key);
        postMessage({scanned:true});
      } else if (status === "ready" && data.op === "dependencies") {
        postMessage({depends:validate(data.sql,{explainMissing:true,querySchema:data.querySchema,parameters:data.parameters}).depends});
      } else if (status === "ready" && data.op === "trial") {
        postMessage(runTrial(data,{connection,catalog,run,scanViews}));
      } else if (status === "ready" && data.op === "describe") {
        const {sql, allColumns} = inspect(data.sql, catalogWidth);
        postMessage({canonicalSql:sql, allColumns});
      } else if (status === "ready" && data.op === "profile") {
        postMessage(profile(data));
      } else if (status === "ready" && (data.op==="export" || data.op==="notebookParquet")) {
        if (data.op==="notebookParquet" && Object.keys(data).some(k=>k!=="op" && k!=="table"))
          throw Error("Export only a published Python table.");
        const result = data.op==="export" ? exportParquet(data) : notebook(data);
        postMessage(result, [result.bytes.buffer]);
      } else {
        throw Error("The worker isn't ready for that operation.");
      }
    } catch (err) {
      const failure={error:String(engineError(err).message || err).slice(0, 1200)};
      if (err.location) {
        failure.location=err.location;
        failure.error="LINE "+err.location.line+" · "+failure.error;
      }
      if (data?.op==="start" && data.reviewHeaders && err.mismatch) failure.mismatch=err.mismatch;
      if (data?.op==="start" && err.invalidSource) failure.invalidSource=err.invalidSource;
      // A late parse failure can be invisible in the sample. Only the worker
      // can confirm a failed scan, as opposed to cancellation or timeout.
      if (data?.op==="scan" && catalog.get(data.key)?.kind==="table") failure.invalidSource=data.key;
      postMessage(failure);
    }
  };
})();
