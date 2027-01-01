const test = require("node:test");
const assert = require("node:assert/strict");
const {validatePattern, matchFiles, scanFiles} = require("../src/folder-files.js");
const {protectInputs,sameSelection} = require("../src/refresh-snapshot.js");

const rides = {name:"rides", format:"csv", pattern:"rides*.csv", recordKey:"ride ID"};
const routes = {name:"routes", format:"parquet", pattern:"*.parquet", recordKey:null};
const file = (name, text = "ride ID\n001\n", lastModified = 1) => new File([text], name, {lastModified});
const names = files => files.map(f => f.name);

test("patterns require a visible basename and a matching format", () => {
  assert.equal(validatePattern("Rides *-*.CSV", "csv"), "Rides *-*.CSV");
  assert.equal(validatePattern("all.parquet", "parquet"), "all.parquet");
  for (const pattern of [null, 7, "", "x".repeat(252)+".csv", ".csv", ".hidden*.csv", "~$data.csv",
    "../*.csv", "input\\*.csv", "C:*.csv", "a\0.csv", "bad\n.csv", "bad?.csv", "*.txt", "*.csv*", "*.parquet"])
    assert.throws(() => validatePattern(pattern, "csv"));
  assert.throws(() => validatePattern("*.json", "json"), /CSV, TSV, JSON Lines or Parquet/);
  const tabs=["a.TSV","b.tab","c.tmp.tsv","d.partial.TAB","e.csv"].map(n=>file(n));
  const rules=["tsv","tab"].map(name=>({name,format:"tsv",pattern:"*."+name}));
  assert.deepEqual(matchFiles(tabs,rules).map(names),[["a.TSV"],["b.tab"]]);
  assert.throws(()=>validatePattern("*.csv","tsv"),/\.tsv or \.tab/);
  const events={name:"events",format:"jsonl",pattern:"events-*.ndjson"};
  const batch=["events-live.NDJSON","events-next.part.ndjson","events-x.jsonl","events-y.json"].map(n=>file(n));
  assert.deepEqual(names(matchFiles(batch,[events])[0]),["events-live.NDJSON"]);
  assert.throws(()=>validatePattern("*.json","jsonl"),/\.jsonl or \.ndjson/);
  assert.throws(() => validatePattern("result (2).parquet", "parquet"), /exports/);
});

test("only * varies, with both ends anchored and literal segments in order", () => {
  const files = ["2026 (a)+[b].CSV","2026 (a)+[b]-2.csv","2026 aaaab.csv","12026 (a)+[b].csv",
    "Rides.csv","rides.csv.old","rides_2026_01.csv","rides_01_2026.csv"].map(n => file(n));
  const select = pattern => names(matchFiles(files, [{...rides, pattern}])[0]);
  assert.deepEqual(select("2026 (A)+[B].csv"), ["2026 (a)+[b].CSV"]);
  assert.deepEqual(select("2026 (A)+[B]*.csv"), ["2026 (a)+[b]-2.csv", "2026 (a)+[b].CSV"]);
  assert.deepEqual(select("rides**2026*01*.csv"), ["rides_2026_01.csv"]);
  assert.deepEqual(select("rides*.csv"), ["Rides.csv","rides_01_2026.csv","rides_2026_01.csv"]);
  assert.throws(() => select("rides*es.csv"), /No files/);
  const many = file("a".repeat(240)+".csv");
  assert.throws(() => matchFiles([many], [{...rides, pattern:"a*".repeat(100)+"*b*.csv"}]), /No files/);
});

test("group direct children by rule, skipping hidden, temporary and export files", () => {
  const fixtures = ["rides-b.csv","result.parquet","Result (1).PARQUET","result (15).parquet",
    ".hidden.parquet","~$routes.parquet","rides.tmp.csv","rides.partial.csv","rides.part.csv",
    "rides-a.CSV","result-set.parquet","routes.parquet","other.csv"].map(n => file(n));
  const nested = Object.assign(file("rides-nested.csv"), {webkitRelativePath:"folder/sub/inside.csv"});
  const top = Object.assign(file("rides.csv"), {webkitRelativePath:"folder/rides.csv"});
  const files = [nested, top, ...fixtures];
  const expected = [["result-set.parquet","routes.parquet"], ["rides-a.CSV","rides-b.csv","rides.csv"]];
  assert.deepEqual(matchFiles(files, [routes, rides]).map(names), expected);
  assert.deepEqual(matchFiles(files.toReversed(), [routes, rides]).map(names), expected);
  assert.equal(matchFiles(files, [rides])[0][2], top);
});

test("each table needs a valid name, an input and exclusive ownership of matching files", () => {
  const files = [file("rides.csv")];
  const all = {...rides, name:"all", pattern:"*.csv"};
  assert.throws(() => matchFiles(files, []), /tables for the folder/);
  assert.throws(() => matchFiles(files, [rides, rides]), /second bronze\.rides/);
  for (const name of ["", "Rides", "x.x", "1a", "bad name", "x".repeat(64)])
    assert.throws(() => matchFiles(files, [{...rides,name}]), /table name/);
  for (const recordKey of [1, "", " ", "bad\0key"])
    assert.throws(() => matchFiles(files, [{...rides,recordKey}]), /key column/);
  for (const options of [{rowMode:"append"},{rowMode:"append",recordKey:undefined},{rowMode:"other",recordKey:null}])
    assert.throws(() => matchFiles(files, [{...rides,...options}]), /folder table/);
  assert.throws(() => matchFiles(files, [rides, routes]), /No files.*bronze\.routes/);
  assert.throws(() => matchFiles(files, [rides, all]), /rides\.csv.*bronze\.rides.*bronze\.all/);
  assert.throws(() => matchFiles([...files, ...files], [rides]), /unique filenames/);
});

test("preflight caps the full selection and matched bytes before reading any input", async () => {
  let reads = 0;
  const large = {name:"rides.csv", size:128*1024*1024, arrayBuffer() { reads++; }};
  const second = {...large, name:"rides-copy.csv"};
  assert.equal(matchFiles([large, second], [rides])[0].length, 2);
  await assert.rejects(scanFiles([large, second, file("routes.parquet","x")], [rides, routes]), /256 MiB/);
  const copies = Array.from({length:129}, (_,i) => file("rides"+i+".csv"));
  assert.throws(() => matchFiles(copies, [rides]), /128 files/);
  assert.throws(() => matchFiles(Array(10001).fill(large), [rides]), /10,000/);
  assert.throws(() => matchFiles([large], Array(33).fill(rides)), /32 tables/);
  assert.equal(reads, 0);
});

test("folder rules and previous snapshots belong to one qualified table", async () => {
  const bronze = {name:"orders",format:"csv",pattern:"shop-*.csv"};
  const web = {...bronze,layer:"web",pattern:"web-*.csv"};
  const files = [file("shop-01.csv"),file("web-01.csv")];
  assert.throws(()=>matchFiles(files,[bronze,{...web,layer:"bronze"}]),/second bronze\.orders/);
  assert.throws(()=>matchFiles(files,[bronze,{...web,pattern:"*.csv"}]),/bronze\.orders and web\.orders/);
  for (const layer of ["session","python","invalid.name",null])
    assert.throws(()=>matchFiles(files,[{...web,layer}]),/schema/);
  const first = await scanFiles(files,[bronze,web]);
  const [a,b] = await scanFiles([file("shop-01.csv","id\n2\n"),files[1]],
    [web,{...bronze,layer:"bronze"}],first);
  assert.deepEqual([a.layer,b.layer],["web","bronze"]);
  assert.deepEqual([a.manifest[0].change,b.manifest[0].change],["unchanged","changed"]);
  const [moved] = await scanFiles(files,[{...web,layer:"sales"}],first);
  assert.equal(moved.manifest[0].change,"added");
});

test("snapshot files are independent and identical bytes count once per alias", async () => {
  const other = {...rides, name:"other", pattern:"other.csv", recordKey:null};
  const original = file("rides-1.csv");
  const inputs = [file("rides-2.csv"), file("other.csv"), original, file("rides-3.csv", "ride ID\n002\n")];
  const [a,b] = await scanFiles(inputs, [rides, other]);
  assert.equal(a.recordKey, rides.recordKey);
  assert.equal(b.recordKey, null);
  assert.deepEqual(names(a.files), ["rides-1.csv","rides-3.csv"]);
  assert.deepEqual(names(b.files), ["other.csv"]);
  assert.notEqual(a.files[0], original);
  assert.ok(a.files.every(f => f instanceof File));
  assert.equal(await a.files[0].text(), await original.text());
  assert.ok(a.manifest.every(m => m.change === "added" && m.size === original.size));
  assert.deepEqual(a.manifest.map(m => m.duplicateOf), [null, "rides-1.csv", null]);
  assert.equal(b.manifest[0].duplicateOf, null);
  assert.match(a.manifest[0].hash, /^[a-f0-9]{64}$/);
  assert.equal(a.manifest[0].hash, a.manifest[1].hash);
  assert.equal(a.manifest[0].hash, b.manifest[0].hash);
  assert.notEqual(a.manifest[0].hash, a.manifest[2].hash);
  const [events,snapshots]=await scanFiles(inputs,[{...rides,recordKey:null,rowMode:"append"},other],[a,b]);
  assert.equal(events.rowMode,"append");
  assert(!("rowMode" in snapshots));
  assert.deepEqual(names(events.files),names(a.files));
  assert.equal(events.manifest[1].duplicateOf,"rides-1.csv");
});

test("refresh compares names and contents by alias, independent of timestamps and rule order", async () => {
  const previous = await scanFiles([file("rides-A.csv"), file("rides-B.csv"), file("rides-C.csv"),
    file("routes.parquet")], [rides, routes]);
  const current = [file("rides-C.csv", undefined, 99), file("rides-B.csv","ride ID\n002\n"),
    file("rides-D.csv"), file("routes.parquet")];
  const [a,b] = await scanFiles(current, [routes, rides], previous);
  assert.equal(a.manifest[0].change, "unchanged");
  assert.deepEqual(b.manifest.map(m => [m.name, m.change, m.duplicateOf]), [
    ["rides-B.csv","changed",null], ["rides-C.csv","unchanged",null], ["rides-D.csv","added","rides-C.csv"]
  ]);
  assert.deepEqual(names(b.files), ["rides-B.csv","rides-C.csv"]);
  assert.deepEqual(names(previous[0].files), ["rides-A.csv"]);
  const rerun = await scanFiles(current, [routes, rides], [a,b]);
  assert.ok(rerun.every(s => s.manifest.every(m => m.change === "unchanged")));
});

test("a copy sorting before the original never relabels it on refresh", async () => {
  const original=file("rides-2026-01.csv");
  const inputs=[file("rides-2026-01-copy.csv"),original];
  const first=await scanFiles([original],[rides]);
  const next=await scanFiles(inputs,[rides],first);
  const again=await scanFiles(inputs,[rides],next);
  for (const [source] of [next,again]) {
    assert.deepEqual(names(source.files),[original.name]);
    assert.deepEqual(source.manifest.map(item=>item.duplicateOf),[original.name,null]);
  }
});

test("read failure, size change and cancellation discard the candidate and stop later reads", async () => {
  let reads = 0;
  const first = {name:"rides-a.csv", size:4, arrayBuffer() { throw Error("internal error"); }};
  const second = {...first, name:"rides-b.csv", arrayBuffer() { reads++; }};
  await assert.rejects(scanFiles([first, second], [rides]), /Could not read rides-a.csv/);
  first.arrayBuffer = async () => new ArrayBuffer(3);
  await assert.rejects(scanFiles([first, second], [rides]), /changed while reading/);
  first.arrayBuffer = () => new Promise(() => {});
  const controller = new AbortController();
  const pending = scanFiles([first, second], [rides], [], controller.signal);
  controller.abort();
  await assert.rejects(pending, {name:"AbortError"});
  await assert.rejects(scanFiles([second], [rides], [], controller.signal), {name:"AbortError"});
  assert.equal(reads, 0);
});

test("only required refresh checks snapshot individual files and retain their exact link identities",async()=>{
  const original=file("rides.csv");
  const folder={...routes,files:[file("routes.parquet")]};
  const base={sources:[{file:original},folder],annotations:[{expectations:[{blockExport:true}]}]};
  assert.equal(await protectInputs(base),base);
  const optedIn={...base,annotations:[{expectations:[{blockRefresh:true}]}]};
  const project=await protectInputs(optedIn);
  const copy=project.sources[0].file;
  assert.notEqual(copy,original);
  assert.equal(await copy.text(),await original.text());
  assert.equal(copy.lastModified,original.lastModified);
  assert.equal(project.sources[1],folder);
  assert.equal(await protectInputs(project),project);
  assert.equal(optedIn.sources[0].file,original);
  assert.ok(sameSelection(copy,original));
  const replacement=await protectInputs({...project,sources:[{file:file("rides.csv")}]});
  assert.ok(!sameSelection(replacement.sources[0].file,original));
  assert.ok(!sameSelection(replacement.sources[0].file,copy));
});

test("required refresh checks bound the whole selection and abandon unreadable or cancelled files",async()=>{
  const annotations=[{expectations:[{blockRefresh:true}]}];
  const controller=new AbortController();
  let reads=0;
  const read=(...files)=>protectInputs({annotations,sources:files.map(file=>({file}))},controller.signal);
  const first={name:"week.csv",size:10,arrayBuffer(){throw Error("PRIVATE");}};
  const last={...first,arrayBuffer(){reads++;}};
  await assert.rejects(read(last,{size:256*1024*1024}),/256 MiB/);
  await assert.rejects(read(first,last),e=>e.message.includes("week.csv") && !e.message.includes("PRIVATE"));
  await assert.rejects(read({...first,arrayBuffer:async()=>new ArrayBuffer(9)},last),/week\.csv/);
  const pending=read({...first,arrayBuffer:()=>new Promise(()=>{})},last);
  controller.abort();
  await assert.rejects(pending,{name:"AbortError"});
  await assert.rejects(read(last),{name:"AbortError"});
  assert.equal(reads,0);
});
