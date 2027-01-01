import {inputFormat, inputExtensions} from "./input-options.js";
import { isSchemaName, sourceKey, sourceLayer } from "./schemas.js";

// Check the entire selection before opening any files. Copies count toward
// both limits because each file has to be read to recognize a duplicate.
const maxBytes = 256 * 1024 * 1024;
const maxFiles = 128;
const maxEntries = 10000;
const maxRules = 32;

// Absence retains the original overlap or record-key rule. Append must be
// explicit, both before reading a folder and when round-tripping a project.
export function folderRowOptions({pattern,recordKey,rowMode}) {
  if (rowMode === undefined) return {};
  if (rowMode !== "append" || !pattern || recordKey !== null)
    throw Error("Append events requires a folder table without a record key.");
  return {rowMode};
}

export function validatePattern(pattern, format) {
  if (!["csv","jsonl","parquet"].includes(format)) throw Error("Choose CSV, JSON Lines or Parquet.");
  if (typeof pattern !== "string" || !pattern || pattern.length > 255 || pattern.trim() !== pattern ||
      /[\\/:?"<>|\u0000-\u001f\u007f]/.test(pattern) || inputFormat(pattern)!==format)
    throw Error("Enter a filename ending in "+inputExtensions(format).replace(",", " or ")+" with up to 255 characters. Use * for variable text and leave out folder paths.");
  if (ignored(pattern))
    throw Error("Choose a visible input file. Hidden files, temporary files, and result.parquet exports are skipped.");
  return pattern;
}

function ignored(name) {
  return /^[.~]/.test(name) || /\.(tmp|temp|part|partial|crdownload)\.(csv|jsonl|ndjson|parquet)$/i.test(name) ||
    /^result( \(\d+\))?\.parquet$/i.test(name);
}

// Anchor both ends and find each literal segment in order. Pattern text is
// never interpreted as a regular expression, even for many wildcards.
function matcher(pattern) {
  const parts = pattern.toLowerCase().split(/\*+/);
  if (parts.length === 1) return name => name === parts[0];
  const first = parts.shift(), last = parts.pop();
  return name => {
    if (!name.startsWith(first) || !name.endsWith(last)) return false;
    let start = first.length;
    for (const part of parts) {
      const index = name.indexOf(part, start);
      if (index < 0) return false;
      start = index + part.length;
    }
    return start <= name.length - last.length;
  };
}

export function matchFiles(files, rules) {
  if (!Array.isArray(files) || files.length > maxEntries)
    throw Error("Choose a folder with at most 10,000 files.");
  if (!Array.isArray(rules) || !rules.length || rules.length > maxRules)
    throw Error("Set up between 1 and "+maxRules+" tables for the folder.");
  const aliases = new Set();
  const matches = rules.map(rule => {
    const {name, format, pattern, recordKey} = rule || {};
    if (typeof name !== "string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(name))
      throw Error("Start each table name with a lowercase letter or underscore. Use up to 63 lowercase letters, numbers, and underscores.");
    if (!isSchemaName(sourceLayer(rule))) throw Error("Choose a valid destination schema for "+name+".");
    const target = sourceKey(rule);
    if (aliases.has(target)) throw Error("Choose a different name for the second "+target+" table.");
    aliases.add(target);
    if (recordKey != null && (typeof recordKey !== "string" || !recordKey.trim() || recordKey.includes("\0")))
      throw Error("Choose a key column for "+target+" or turn off key matching.");
    folderRowOptions(rule);
    return matcher(validatePattern(pattern, format));
  });
  const groups = rules.map(() => []);
  const seen = new Set();
  let bytes = 0;
  for (const file of files) {
    const {name, webkitRelativePath} = file;
    if (ignored(name) || /[\\/]/.test(name) || (webkitRelativePath && webkitRelativePath.split(/[\\/]/).length > 2)) continue;
    const lower = name.toLowerCase();
    let owner = -1;
    for (const [i, matchesName] of matches.entries()) {
      if (!matchesName(lower)) continue;
      if (owner !== -1)
        throw Error(name+" matches both "+sourceKey(rules[owner])+" and "+sourceKey(rules[i])+". Narrow one of the filename patterns.");
      owner = i;
    }
    if (owner === -1) continue;
    if (seen.has(name)) throw Error("More than one file is named "+name+". Choose a folder with unique filenames.");
    seen.add(name);
    if (seen.size > maxFiles) throw Error("Narrow the patterns to match at most "+maxFiles+" files across all tables.");
    if (!Number.isSafeInteger(file.size) || file.size < 0) throw Error("Could not check the size of "+name+". Choose the folder again.");
    bytes += file.size;
    if (bytes > maxBytes) throw Error("Narrow the patterns to match at most 256 MiB in total, including copies.");
    groups[owner].push(file);
  }
  for (const [i, group] of groups.entries()) {
    if (!group.length) throw Error("No files match "+rules[i].pattern+" for "+sourceKey(rules[i])+". Check the pattern and choose the folder containing the files.");
    // Sort by filename without locale or filesystem ordering dependencies.
    group.sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  }
  return groups;
}

// Native File reads cannot be cancelled. Stop waiting immediately on abort,
// then ignore any late result without starting a digest or another read.
async function readBytes(file, signal) {
  let cancel;
  try {
    if (!signal) return await file.arrayBuffer();
    const stopped = new Promise((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, {once:true});
    });
    return await Promise.race([file.arrayBuffer(), stopped]);
  } catch {
    signal?.throwIfAborted();
    throw Error("Could not read "+file.name+". Check that it is available and choose the folder again.");
  } finally {
    if (cancel) signal.removeEventListener("abort", cancel);
  }
}

export async function scanFiles(files, rules, previous = [], signal) {
  signal?.throwIfAborted();
  const groups = matchFiles(files, rules);
  if (!globalThis.crypto?.subtle) throw Error("Open datavibes in a browser with Web Crypto to compare file contents.");
  const sources = rules.map(({layer, name, format, pattern, recordKey = null, rowMode}) =>
    ({layer, name, format, pattern, recordKey, ...(rowMode?{rowMode}:{}), files:[], manifest:[]}));
  for (const [i, source] of sources.entries()) {
    const old = previous.find(s => sourceKey(s) === sourceKey(source))?.manifest || [];
    const hashes = new Map(old.map(item => [item.name, item.hash]));
    const originals = new Map(old.filter(item=>!item.duplicateOf).map(item=>[item.hash,item.name]));
    const copies = new Map();
    for (const file of groups[i]) {
      const {name, size} = file;
      const bytes = await readBytes(file, signal);
      signal?.throwIfAborted();
      if (bytes.byteLength !== size) throw Error(name+" changed while reading. Finish saving the file and refresh again.");
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      signal?.throwIfAborted();
      const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
      const change = !hashes.has(name) ? "added" : hashes.get(name) === hash ? "unchanged" : "changed";
      const item = {name, hash, size, duplicateOf:null, change};
      source.manifest.push(item);
      const known = copies.get(hash);
      // Keep labeling the existing file as the original even when a newly
      // added copy happens to sort before it.
      if (!known || name===originals.get(hash) || (known.item.change!=="unchanged" && change==="unchanged")) {
        copies.set(hash,{item,file:new File([bytes], name, {type:file.type, lastModified:file.lastModified})});
      }
    }
    for (const item of source.manifest) {
      const original=copies.get(item.hash);
      if (item===original.item) source.files.push(original.file);
      else item.duplicateOf=original.item.name;
    }
  }
  return sources;
}
