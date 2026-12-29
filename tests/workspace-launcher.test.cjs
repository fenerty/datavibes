const test = require("node:test");
const {startCycling}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const {once} = require("node:events");
const {chromium} = require("playwright");

const launcher = path.resolve(__dirname,"../scripts/workspace.cjs");
const documentFile = path.resolve(__dirname,"../dist/datavibes.html");

// Never contact a workspace a user may be running on the production port.
async function launch(t,file=launcher) {
  const server = require(file).startWorkspace(0);
  t.after(()=>server.close());
  await once(server,"listening");
  const {address,port} = server.address();
  assert.equal(address,"127.0.0.1");
  const authority = "datavibes.localhost:" + port;
  function request(target="/",method="GET",headers={}) {
    return new Promise((resolve,reject)=>{
      const options = {hostname:address,port,path:target,method,headers:{Host:authority,...headers}};
      http.request(options,res=>{
        const parts = [];
        res.on("data",chunk=>parts.push(chunk));
        res.on("error",reject);
        res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));
      }).on("error",reject).end();
    });
  }
  return {url:"http://" + authority + "/",request};
}

test("the loopback launcher serves one fixed document and rejects other routes, hosts and methods",async t=>{
  const {request,url} = await launch(t);
  const {status,headers,body} = await request();
  assert.equal(status,200);
  assert.ok(body.equals(fs.readFileSync(documentFile)));
  assert.equal(headers["content-type"],"text/html; charset=utf-8");
  assert.equal(headers["cache-control"],"no-store");
  assert.equal(headers["content-security-policy"],"frame-ancestors 'none'");
  assert.equal(headers["x-frame-options"],"DENY");
  assert.equal(headers["cross-origin-resource-policy"],"same-origin");
  assert.equal(headers["access-control-allow-origin"],undefined);
  assert.equal(headers["set-cookie"],undefined);
  for (const [target,method,fields,expected] of [
    ["/","GET",{Host:"localhost:" + new URL(url).port},403],
    ["/","GET",{Host:"datavibes.localhost"},403],
    ["/","GET",{Origin:"https://example.invalid"},403],
    ["/","GET",{"Sec-Fetch-Dest":"iframe"},403],
    ["/","HEAD",{},405], ["/","POST",{},405], ["/","OPTIONS",{},405],
    ["/","GET",{"Content-Length":"0"},400],
    [url,"GET",{},404], ["/?project=example","GET",{},404],
    ["/datavibes.html","GET",{},404], ["/jobs","GET",{},404], ["/data","GET",{},404]
  ]) {
    const denied = await request(target,method,fields);
    assert.equal(denied.status,expected);
    assert.equal(denied.headers["access-control-allow-origin"],undefined);
    assert.equal(denied.body.length,0);
  }
});

test("standalone launcher only needs the trusted app beside the script",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"datavibes-launcher-"));
  const file=path.join(dir,"workspace.cjs");
  const html=path.join(dir,"datavibes.html");
  t.after(()=>{
    for (const item of [file,html]) if (fs.existsSync(item)) fs.unlinkSync(item);
    fs.rmdirSync(dir);
  });
  fs.copyFileSync(launcher,file);
  assert.throws(()=>require(file).startWorkspace(0),{code:"ENOENT"});
  fs.copyFileSync(documentFile,html);
  const {request}=await launch(t,file);
  assert.ok((await request()).body.equals(fs.readFileSync(documentFile)));
});

test("a real localhost navigation runs the app in a secure browser context with no follow-up traffic",
  {timeout:90000},async t=>{
  const {url}=await launch(t);
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({serviceWorkers:"block"});
  const requests=[],errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.route(/^https?:/,route=>{
    const request=route.request();
    requests.push([request.method(),request.url()]);
    return request.url()===url ? route.continue() : route.abort();
  });
  const response=await page.goto(url);
  assert.equal(response.status(),200);
  await page.context().setOffline(true);
  await startCycling(page);
  assert.deepEqual(await page.locator("#results tbody td:last-child").allTextContents(),["104","91","78"]);
  assert.deepEqual(await page.evaluate(async()=>[
    location.origin, isSecureContext, typeof window.showOpenFilePicker, typeof window.showDirectoryPicker, typeof window.localJobs,
    (await indexedDB.databases()).length
  ]),[new URL(url).origin,true,"function","function","undefined",0]);
  assert.deepEqual(requests,[["GET",url]]);
  assert.deepEqual(errors,[]);
});
