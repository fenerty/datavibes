const assert = require("node:assert/strict");
const {test} = require("node:test");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const {readRenames} = require("../src/field-map.js");

test("standalone header mappings accept only one-to-one replacements for known columns", () => {
  const columns = [["id","VARCHAR"],["amount","INTEGER"]];
  const pairs = [["id","order id"],["amount","total"]];
  const saved = readRenames(pairs,columns);
  assert.deepEqual(saved,pairs);
  assert.notEqual(saved[0],pairs[0]);
  for (const input of [
    undefined, null, [], {amount:"total"}, ["amount","total"], [["amount"]], [["amount","total","extra"]],
    [["amount",null]], [["id",1]], [["id",""]], [["id",,]], [["id","a\0"]],
    [["missing","total"]], [["amount","amount"]], [["id","amount"]], [["id","amount"],["amount","id"]],
    [["id","ticket"],["id","key"]], [["id","value"],["amount","value"]]
  ]) assert.throws(() => readRenames(input,columns), /Choose|Use/);
  assert.throws(() => readRenames(pairs,undefined), /schema/);
  assert.throws(() => readRenames(pairs,[columns[0],["ID","VARCHAR"]]), /duplicate/);
});

test("offline worker restores saved names, order and types on open and restart and blocks schema drift",
  {timeout:90000}, async t => {
  const browser = await chromium.launch({
    chromiumSandbox:true, headless:true, executablePath:process.env.DV_BROWSER || undefined
  });
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true,serviceWorkers:"block"});
  const url = pathToFileURL(path.resolve(__dirname,"../dist/runner.html")).href;
  const unexpected = [];
  page.on("request", r => {
    if (r.url() !== url && !r.url().startsWith("blob:")) unexpected.push(r.url());
  });
  page.on("pageerror", e => unexpected.push(e.message));
  await page.goto(url);
  const result = await page.evaluate(async () => {
    const columns = [["id","VARCHAR"],['unit "cost"',"INTEGER"]];
    const renames = [['unit "cost"','price "now"']];
    const seed = new datavibes.Session();
    let file;
    try {
      await seed.start({sources:[],views:[]});
      const {bytes} = await seed.request({op:"export", sql:`SELECT 12 AS "price ""now""", '001' AS id`});
      file = new File([bytes],"orders.parquet");
    } finally { seed.close(); }
    const saved = {name:"orders",format:"parquet",columns};
    const source = {name:"orders",format:"parquet",file,renames};
    const views = [{layer:"silver",name:"items",sql:"SELECT * FROM bronze.orders"}];
    async function check(input,expected) {
      const session = new datavibes.Session();
      try {
        const {catalog} = await session.start({sources:[input],views},expected,true);
        const {rows} = await session.request({op:"run",sql:"SELECT * FROM silver.items"});
        return {columns:catalog[0].columns,rows};
      } catch (e) { return e.message; }
      finally { session.close(); }
    }
    return {
      opened:await check(source,[saved]),
      restarted:await check({...source,columns}),
      missing:await check({...source,renames:undefined},[saved]),
      wrongType:await check(source,[{...saved,columns:[columns[0],['unit "cost"',"VARCHAR"]]}]),
      extra:await check(source,[{...saved,columns:[columns[1]]}]),
      invalid:await check({...source,renames:[["id",'unit "cost"']]},[saved]),
      folder:await check({...source,files:[file],recordKey:null},[saved])
    };
  });
  assert.deepEqual(unexpected,[]);
  const expected = {columns:[["id","VARCHAR"],['unit "cost"',"INTEGER"]],rows:[["001",12]]};
  assert.deepEqual(result.opened,expected);
  assert.deepEqual(result.restarted,expected);
  assert.match(result.missing,/missing unit "cost".*extra price "now"/);
  assert.match(result.wrongType,/type of price "now" expected VARCHAR, found INTEGER/);
  assert.match(result.extra,/extra id/);
  assert.match(result.invalid,/invalid field mapping/);
  assert.match(result.folder,/standalone files/);
});
