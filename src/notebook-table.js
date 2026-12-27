// The launcher and worker independently check this small scalar wire format.
// Values stay as text until the receiving runtime can apply the declared type.
export const maxRows=10000, maxColumns=32, maxTableBytes=4*1024*1024;
const invalid="Check the Python table's column names, types and values.";
const tooLarge="Share up to 10,000 rows, 32 columns and 4 MiB with Python.";
const date=/^(?!0000)\d{4}-\d\d-\d\d$/;
const timestamp=/^(?!0000)\d{4}-\d\d-\d\d[ T](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?$/;

function validator(type) {
  if (type==="VARCHAR") return ()=>true;
  if (type==="BOOLEAN") return x=>x==="true" || x==="false";
  if (type==="DATE") return x=>date.test(x);
  if (type==="TIMESTAMP") return x=>timestamp.test(x);
  if (type==="FLOAT" || type==="DOUBLE") return x=>
    /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/.test(x) &&
    Number.isFinite(type==="FLOAT"?Math.fround(Number(x)):Number(x));
  if (typeof type==="string" && /^U?(?:TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)$/.test(type))
    return x=>/^-?\d{1,39}$/.test(x);
  const decimal=typeof type==="string" && /^DECIMAL\(([1-9]\d?),(\d\d?)\)$/.exec(type);
  if (decimal && +decimal[1]<=38 && +decimal[2]<=+decimal[1]) {
    // DuckDB rounds to a narrower scale. Reject a lossy cast before binding.
    return x=>/^-?\d{1,38}(?:\.\d{1,38})?$/.test(x) && (x.split(".")[1]?.length || 0)<=+decimal[2];
  }
  throw Error("Use text, integers, decimals, finite numbers, booleans, dates or timestamps for Python.");
}

export function validateTable(table) {
  const {fields,types,rows}=table || {};
  if (!Array.isArray(fields) || !fields.length || !Array.isArray(types) || fields.length!==types.length ||
      !Array.isArray(rows)) throw Error(invalid);
  if (fields.length>maxColumns || rows.length>maxRows) throw Error(tooLarge);
  const seen=new Set();
  for (const name of fields) {
    if (typeof name!=="string" || !name.trim() || name.length>512 || [...name].length>256 ||
        /[\0-\x1f\x7f\ud800-\udfff]/u.test(name) || seen.has(name.toLowerCase()))
      throw Error("Use unique column names of up to 256 characters for Python.");
    seen.add(name.toLowerCase());
  }
  const checks=Array.from(types,validator);
  let length=0;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length!==fields.length) throw Error(invalid);
    for (let i=0;i<row.length;i++) {
      const x=row[i];
      if (x===null) continue;
      if (typeof x!=="string" || /[\0\ud800-\udfff]/u.test(x) || !checks[i](x)) throw Error(invalid);
      if ((length+=x.length)>maxTableBytes) throw Error(tooLarge);
    }
  }
  const data={fields,types,rows};
  if (new TextEncoder().encode(JSON.stringify(data)).length>maxTableBytes) throw Error(tooLarge);
  return data;
}
