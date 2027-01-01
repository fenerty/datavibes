const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const {sourceKey} = require("../src/schemas.js");

const runner = path.resolve(__dirname, "../dist/runner.html");
// Distinguish rejected SQL from failures to launch or control the browser.
class QueryError extends Error {}

async function launch(headless=true) {
  const executablePath = process.env.DV_BROWSER;
  const candidates = executablePath ? [{executablePath}] : [{}, {channel:"chrome"}, {channel:"msedge"}];
  for (const candidate of candidates) {
    try {
      return await chromium.launch({headless, chromiumSandbox:true, ...candidate});
    } catch {
      // Never turn off Chromium's sandbox. Try another installed browser.
    }
  }
  throw Error("Could not launch sandboxed Chromium. Set DV_BROWSER to a Chrome or Edge executable.");
}

// Runs in the isolated page. Files are provided by the browser's file picker.
// Only typed worker messages cross this boundary, never scripts from a project.
async function dispatch(session, message) {
  try {
    if (message.op !== "start") {
      const response = await session.request(message);
      if (message.maxBytes !== undefined && response.bytes?.length > message.maxBytes)
        return {error:"The output exceeds the comparison size limit."};
      return response;
    }
    const {sources, views, schemas, expected, checkViews} = message;
    const {files} = document.querySelector("input");
    if (files.length !== sources.length) throw Error("Could not bind all file inputs.");
    const inputs = sources.map((source,i) => ({...source, file:files[i]}));
    return await session.start({sources:inputs, views, schemas}, expected, checkViews);
  } catch (error) {
    return {error:error.message};
  }
}

// The CLI resolves and approves local file paths before calling this adapter.
// Each invocation gets a fresh browser and one disposable Session.
async function withSession({sources, views, schemas, expected, checkViews = true, redactErrors = false, signal}, use) {
  if (!fs.existsSync(runner)) throw Error("Run pnpm build to prepare the local CLI engine.");
  signal?.throwIfAborted();
  const browser = await launch();
  const stop=()=>browser.close().catch(()=>{});
  signal?.addEventListener("abort",stop,{once:true});
  try {
    signal?.throwIfAborted();
    const page = await browser.newPage({offline:true, serviceWorkers:"block", acceptDownloads:false});
    await page.goto(pathToFileURL(runner).href);
    if (sources.length) {
      // The grader supplies only in-memory payloads for its comparison
      // session. No candidate data determines filenames or paths here.
      await page.locator("input").setInputFiles(sources.map((source,i) =>
        Buffer.isBuffer(source.buffer)
          ? {name:"result_" + i + ".parquet", mimeType:"application/octet-stream", buffer:source.buffer}
          : source.path));
    }
    const session = await page.evaluateHandle(() => new datavibes.Session());
    const request = async message => {
      const reply = await session.evaluate(dispatch, message);
      if (reply.error) {
        // Raw engine diagnostics (including failed casts) can quote records.
        // The trial operation already returns its own safe diagnostics.
        if (redactErrors && message.op !== "trial")
          throw new QueryError("Could not run the baseline. Check the original files and queries with validate in a private terminal.");
        const match = /\binput_(\d+)\.(csv|tsv)\b/.exec(reply.error);
        const source = match && sources[Number(match[1])];
        if (source && source.format === match[2] && /sniffing|dialect|CSV Error/i.test(reply.error))
          throw Error("Cannot parse " + sourceKey(source) +
            ". Check the " + source.format.toUpperCase() + " header, separators, quoting, column count, and consistent line endings.");
        throw Error(reply.error);
      }
      if (reply.bytes) reply.bytes = Buffer.from(reply.bytes);
      return reply;
    };
    const inputs = sources.map(({layer,name,format}) => ({layer,name,format}));
    const info = await request({op:"start", sources:inputs, views, schemas, expected, checkViews});
    return await use({...info, request});
  } finally {
    signal?.removeEventListener("abort",stop);
    await browser.close();
  }
}

module.exports = {withSession, QueryError, launch};
