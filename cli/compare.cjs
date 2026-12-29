const runner = require("./runner.cjs");
const {quote, relation} = require("../src/transforms.js");
const {keyOf} = require("../src/project.js");

// Keep the two sets of in-memory files together below Playwright's upload
// limit. The engine also enforces its usual statement, time and memory limits.
const maxBytes = 16 * 1024 * 1024;
const scalar = new Set(["VARCHAR","BOOLEAN","DATE","TIME","TIMESTAMP","FLOAT","DOUBLE"]);

function family(type) {
  if (/^U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)$/.test(type)) return "integer";
  if (/^DECIMAL\(\d+,\s*\d+\)$/.test(type)) return "decimal";
  return scalar.has(type) ? type : null;
}

function sameSchema(expected, actual) {
  if (expected.length !== actual.length) return false;
  const types = new Map(actual);
  return expected.every(([column,type])=> types.has(column) && family(type) === family(types.get(column)));
}

// Never allow a text-valued answer to satisfy a monetary contract. After
// checking types, transport exact numbers as lossless decimal text. Parquet
// can otherwise turn HUGEINT into DOUBLE. Strip only fractional trailing
// zeros so different DECIMAL scales compare without rounding or overflow.
function projection(table, columns) {
  const types = new Map(table.columns);
  const fields = columns.map(([column], i) => {
    const name = quote(column);
    const type = types.get(column);
    let expression = name;
    if (family(type) === "integer") expression = name + "::VARCHAR";
    if (family(type) === "decimal") expression = /,\s*0\)$/.test(type) ? name + "::VARCHAR" :
      "rtrim(rtrim(" + name + "::VARCHAR,'0'),'.')";
    return expression + " AS field_" + i;
  });
  return "SELECT " + fields.join(", ") + " FROM " + relation(table);
}

async function exportResult(request, table, columns, limit) {
  const sql = projection(table, columns);
  const {bytes} = await request({op:"export",sql,maxBytes:limit});
  if (!bytes?.length || bytes.length > limit) throw Error("Invalid grading output.");
  return bytes;
}

// The assignment handout asks for ordered Silver and Gold definitions.
// Enforce that contract on both sides using resolved worker dependencies,
// before exporting any answers. Ordinary projects may use a different order.
function exerciseCatalog(sources, views, catalog) {
  const bound = new Map(catalog.map(t=>[keyOf(t),t]));
  const available = new Map();
  for (const {name} of sources) {
    const key = "bronze." + name;
    const input = bound.get(key);
    if (input?.kind !== "table") throw Error("Missing exercise input.");
    available.set(key,input);
  }
  for (const view of views) {
    const key = keyOf(view);
    const item = bound.get(key);
    if (item?.kind !== "view") throw Error("Missing exercise view.");
    if (item.depends.some(dep=>!available.has(dep) ||
        (view.layer === "silver" && available.get(dep).layer === "gold")))
      throw new runner.QueryError("Use the assignment's view order and layer rules.");
    available.set(key,item);
  }
  return available;
}

async function trusted({sources,reference,outputs}) {
  if (!outputs.length || outputs.length > 32) throw Error("Grade between 1 and 32 tables.");
  try {
    return await runner.withSession({sources,views:reference,redactErrors:true}, async ({catalog,request})=>{
      const tables = exerciseCatalog(sources,reference,catalog);
      const inputs = sources.map(({name,format})=>
        ({name,format,columns:tables.get("bronze."+name).columns}));
      const schemas = [], buffers = [];
      let remaining = maxBytes;
      for (const {table} of outputs) {
        const match = tables.get(table);
        if (match?.kind !== "view") throw Error("Missing reference output.");
        const {columns} = match;
        if (!columns.every(([,type])=>family(type))) throw Error("Unsupported reference type.");
        schemas.push({table,columns});
        // Exercise the same export and size limits at pack time so an
        // ungradeable reference never becomes a published assignment.
        const bytes = await exportResult(request,match,columns,remaining);
        buffers.push(bytes);
        remaining -= bytes.length;
      }
      return {inputs,outputs:schemas,buffers};
    });
  } catch {
    throw Error("Could not verify the reference. Check the trusted inputs, SQL, output types, size limits, and local runner.");
  }
}

async function referenceSchema(options) {
  const {inputs,outputs} = await trusted(options);
  return {inputs,outputs};
}

// Never run submitted SQL in a session that has either reference views or
// expected outputs. Only calculated tables cross into the last session.
async function submitted(sources, candidate, schemas) {
  const records = schemas.map(({table})=>({table,status:"missing_output"}));
  if (!candidate.length) return records;
  try {
    await runner.withSession({sources,views:candidate,checkViews:false,redactErrors:true}, async ({catalog,request})=>{
      const tables = exerciseCatalog(sources,candidate,catalog);
      let remaining = maxBytes;
      for (const [i,item] of records.entries()) {
        const match = tables.get(item.table);
        if (!match) continue;
        const {columns} = schemas[i];
        if (!sameSchema(columns,match.columns)) {
          item.status = "wrong_schema";
          continue;
        }
        try {
          item.buffer = await exportResult(request,match,columns,remaining);
          remaining -= item.buffer.length;
        } catch (error) {
          if (!(error instanceof runner.QueryError)) throw error;
          item.status = "submission_error";
        }
      }
    });
  } catch (error) {
    if (!(error instanceof runner.QueryError)) throw Error("Unable to run the local submission engine.");
    return schemas.map(({table})=>({table,status:"submission_error"}));
  }
  return records;
}

async function compare({sources,reference,candidate,outputs,inspectReference}) {
  const expected = await trusted({sources,reference,outputs});
  inspectReference?.({inputs:expected.inputs,outputs:expected.outputs});
  const records = await submitted(sources,candidate,expected.outputs);
  const pairs = [];
  for (const [i,item] of records.entries()) {
    if (!item.buffer) continue;
    pairs.push({name:"expected_" + i, format:"parquet", buffer:expected.buffers[i]},
      {name:"actual_" + i, format:"parquet", buffer:item.buffer});
  }
  if (pairs.length) {
    try {
      await runner.withSession({sources:pairs,views:[],redactErrors:true}, async ({request})=>{
        for (const [i,item] of records.entries()) {
          if (!item.buffer) continue;
          const left = "SELECT * FROM bronze.expected_" + i;
          const right = "SELECT * FROM bronze.actual_" + i;
          // EXCEPT ALL counts duplicate rows and treats matching nulls as
          // equal. Only this Boolean uses the 200-row preview interface.
          const sql = "SELECT NOT EXISTS ((" + left + " EXCEPT ALL " + right +
            ") UNION ALL (" + right + " EXCEPT ALL " + left + ")) AS same_rows";
          const {rows} = await request({op:"run",sql});
          if (typeof rows[0]?.[0] !== "boolean") throw Error("Invalid comparison result.");
          item.status = rows[0][0] ? "passed" : "wrong_rows";
        }
      });
    } catch {
      throw Error("Unable to compare the complete outputs. Check the local runner and size limits.");
    }
  }
  return records.map(({table,status})=>({table,status}));
}

module.exports = {compare, referenceSchema};
