import { joinKeys } from "./pipeline-sql.js";
import { relation, schema } from "./transforms.js";

// Count actual matched pairs without constructing the expanded join. A
// composite join also checks repeated left keys so the user can tell which
// side risks doubling a total, even after summing the right side.
export async function measureJoin(source, request) {
  const {first,right,mode,custom}=source;
  if (custom || !["left", "inner"].includes(mode)) throw Error("Choose a generated join to count matches.");
  const keys=joinKeys(schema(first),schema(right),source);
  const columns=side=>keys.map(k=>k[side]+" AS "+k.name).join(", ");
  const grouped=`SELECT ${columns("rhs")}, count(*) AS n
  FROM ${relation(right)} AS r
  GROUP BY ${keys.length===2?"1, 2":"1"}`;
  const paired=keys.length===2;
  const {rows} = await request(paired?`SELECT
  coalesce(sum(a.n), 0) AS left_rows,
  coalesce(sum(a.n) FILTER (WHERE m.n IS NULL), 0) AS unmatched,
  coalesce(sum(a.n) FILTER (WHERE m.n > 1), 0) AS multiple,
  coalesce(sum(a.n * (m.n - 1)), 0) AS extra,
  count(*) FILTER (WHERE a.n > 1 AND m.n IS NOT NULL) AS repeated,
  count(*) FILTER (WHERE a.n > 1 AND m.n > 1) AS many
FROM (
  SELECT ${columns("lhs")}, count(*) AS n
  FROM ${relation(first)} AS l
  GROUP BY 1, 2
) AS a
LEFT JOIN (${grouped}) AS m
  ON a.match_key = m.match_key AND a.match_key_2 = m.match_key_2`:`SELECT count(*) AS left_rows,
  count(*) FILTER (WHERE m.n IS NULL) AS unmatched,
  count(*) FILTER (WHERE m.n > 1) AS multiple,
  coalesce(sum(m.n - 1), 0) AS extra
FROM ${relation(first)} AS l
LEFT JOIN (${grouped}) AS m ON ${keys[0].lhs} = m.match_key`);
  const [left, unmatched, multiple, extra, repeated, many] = rows[0];
  if (rows[0].length!==(paired?6:4) || !rows[0].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !Number.isSafeInteger(left+extra))
    throw Error("Too many matches to count exactly. Narrow the join.");
  return {left, unmatched, multiple, extra,...(paired?{repeated,many}:{})};
}
