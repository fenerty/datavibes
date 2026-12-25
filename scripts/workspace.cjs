// Give a regular browser profile a stable local origin. The server only holds
// the trusted application document. Project and data files stay in the browser.
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const port = 41731;
const host = "datavibes.localhost";
const address = "127.0.0.1";

function application() {
  const checkout = path.basename(__dirname) === "scripts" && fs.existsSync(path.join(__dirname,"build.cjs"));
  const file = path.join(__dirname,checkout ? "../dist" : ".", "datavibes.html");
  if (!fs.lstatSync(file).isFile()) throw Error("Expected a regular file.");
  const html = fs.readFileSync(file);
  if (!html.subarray(0,1024).includes("<title>datavibes")) throw Error("Expected the workspace.");
  return html;
}

function startWorkspace(listenPort = port) {
  // Read once, before accepting connections. No request value selects a file.
  const html = application();
  const server = http.createServer((req,res)=>{
    const authority = host + ":" + req.socket.localPort;
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Content-Security-Policy","frame-ancestors 'none'");
    res.setHeader("X-Frame-Options","DENY");
    res.setHeader("Cross-Origin-Resource-Policy","same-origin");
    res.setHeader("Cross-Origin-Opener-Policy","same-origin");
    res.setHeader("Referrer-Policy","no-referrer");
    const headers = req.headersDistinct;
    if (headers.host?.length !== 1 || headers.host[0] !== authority ||
        (headers.origin && req.headers.origin !== "http://" + authority) ||
        (headers["sec-fetch-dest"] && req.headers["sec-fetch-dest"] !== "document")) {
      res.writeHead(403,{Connection:"close"});
    } else if (req.method !== "GET") {
      res.writeHead(405,{Allow:"GET",Connection:"close"});
    } else if (headers["transfer-encoding"] || headers["content-length"] || headers.upgrade) {
      res.writeHead(400,{Connection:"close"});
    } else if (req.url !== "/") {
      res.writeHead(404);
    } else {
      res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Content-Length":html.length});
      return res.end(html);
    }
    res.end();
  });
  return server.listen(listenPort,address);
}

if (require.main === module) {
  try {
    const server = startWorkspace();
    server.once("listening",()=>{
      console.log("Open http://" + host + ":" + port + "/");
      console.log("Bookmark this address in your usual browser. Keep this window open until you finish.");
      console.log("Press Ctrl+C to stop the launcher.");
    });
    server.once("error",error=>{
      console.error(error.code === "EADDRINUSE"
        ? "Port 41731 is in use. Close the other launcher or check which program is using it before opening the workspace."
        : "Could not start the local workspace on port 41731.");
      process.exitCode = 1;
    });
  } catch {
    console.error("Could not load datavibes.html. Put the downloaded app beside workspace.cjs or build the repository with pnpm build.");
    process.exitCode = 1;
  }
}

module.exports = {startWorkspace};
