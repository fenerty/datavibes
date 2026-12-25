import { columnMap } from "./transforms.js";

// Standalone replacements may supply a new header for a missing column.
// A mapping cannot repurpose another saved column or reuse a file field.
export function readRenames(renames, columns) {
  if (!Array.isArray(columns) || !Array.isArray(renames) || !renames.length || renames.length > columns.length)
    throw Error("Choose renamed fields from the saved schema.");
  const saved = columnMap(columns);
  const valid = name => typeof name === "string" && name.length > 0 && !name.includes("\0");
  const targets = new Set(), fields = new Set(), pairs = [];
  for (const pair of renames) {
    if (!Array.isArray(pair) || pair.length !== 2 || !valid(pair[0]) || !valid(pair[1]))
      throw Error("Choose a saved column and a replacement field for each mapping.");
    const [target, field] = pair;
    if (!saved.has(target) || saved.has(field) || targets.has(target) || fields.has(field))
      throw Error("Use each missing column and each new file field only once.");
    targets.add(target);
    fields.add(field);
    pairs.push([target, field]);
  }
  return pairs;
}
