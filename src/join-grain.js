import { joinKeys } from "./pipeline-sql.js";
import { relation, schema } from "./transforms.js";

// Count matches once per right key. Preserve each left row, including
// repeated keys and unmatched rows that an inner join would remove.
export async function measureJoin({first, right, mode, leftKey, rightKey, custom}, request) {
  if (custom || !["left", "inner"].includes(mode)) throw Error("Choose a generated join to count matches.");
  const [lhs, rhs] = joinKeys(schema(first), schema(right), leftKey, rightKey);
  const {rows} = await request(`SELECT count(*) AS left_rows,
  count(*) FILTER (WHERE m.n IS NULL) AS unmatched,
  count(*) FILTER (WHERE m.n > 1) AS multiple,
  coalesce(sum(m.n - 1), 0) AS extra
FROM ${relation(first)} AS l
LEFT JOIN (
  SELECT ${rhs} AS match_key, count(*) AS n
  FROM ${relation(right)} AS r
  GROUP BY 1
) AS m ON ${lhs} = m.match_key`);
  const [left, unmatched, multiple, extra] = rows[0];
  if (![left, unmatched, multiple, extra].every(n => Number.isSafeInteger(n) && n >= 0))
    throw Error("Too many matches to count exactly. Narrow the join.");
  return {left, unmatched, multiple, extra};
}
