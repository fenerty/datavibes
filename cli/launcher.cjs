const fs = require("node:fs");
const path = require("node:path");
const {randomUUID} = require("node:crypto");
const {launch} = require("./runner.cjs");
const {localJob} = require("./local-job.cjs");

// This address exists only in the isolated context. No HTTP listener, DNS
// lookup, credentials in URLs, file:// access or navigation to other sites.
const url="https://datavibes.invalid/";

// Runs before the app, only in the trusted, top-level document. An ordinary
// click() or dispatchEvent() cannot authorize a run. The capability is kept
// in this closure, never in the DOM, project, history or downloadable HTML.
function install({url,token,info}) {
  if (window!==top || location.href!==url) return;
  const send=window.requestJob;
  function invoke(method,event) {
    const id=method==="run"?"confirmJob":"confirmResult";
    if (!(event instanceof MouseEvent) || !event.isTrusted || !navigator.userActivation.isActive || event.type!=="click" || event.currentTarget!==document.getElementById(id) ||
        !event.currentTarget.closest("dialog[open]")) throw Error("Confirm this action in Jobs.");
    return send(token,method);
  }
  Object.defineProperty(window,"localJobs",{value:Object.freeze({
    info,run:e=>invoke("run",e),open:e=>invoke("open",e),stop:()=>send(token,"stop")
  })});
}

async function openWindow(job,{headless=false}={}) {
  const html=fs.readFileSync(path.resolve(__dirname,"../dist/datavibes.html"));
  const browser=await launch(headless);
  const token=randomUUID();
  let busy,controller,loaded=false,active=false,closed=false;
  try {
    const context=await browser.newContext({offline:true,serviceWorkers:"block",viewport:null});
    const page=await context.newPage();
    if (!headless) {
      // Let Chromium handle normal saves. Playwright's managed download
      // directory is temporary and is deleted when this context closes.
      const cdp=await context.newCDPSession(page);
      const {targetInfo}=await cdp.send("Target.getTargetInfo");
      await cdp.send("Browser.setDownloadBehavior",{behavior:"default",browserContextId:targetInfo.browserContextId});
      await cdp.detach();
    }
    const done=new Promise(resolve=>{
      function revoke() {
        if (closed) return;
        closed=true;
        active=false;
        controller?.abort();
        Promise.resolve(busy).catch(()=>{}).finally(async()=>{
          await browser.close().catch(()=>{});
          resolve();
        });
      }
      browser.once("disconnected",revoke);
      page.once("close",revoke);
      page.once("crash",revoke);
      page.on("framenavigated",frame=>{
        if (loaded && !active && !closed && frame===page.mainFrame() && frame.url()===url)
          active=true;
        else revoke();
      });
      context.on("page",other=>{if (other!==page) other.close().catch(()=>{});});
    });
    await context.route("**/*",route=>{
      const req=route.request();
      if (loaded || req.url()!==url || !req.isNavigationRequest() || req.frame()!==page.mainFrame())
        return route.abort();
      loaded=true;
      return route.fulfill({status:200,contentType:"text/html; charset=utf-8",body:html});
    });
    await page.exposeBinding("requestJob",async(source,...args)=>{
      if (!active || source.page!==page || source.frame!==page.mainFrame() || page.url()!==url ||
          args.length!==2 || args[0]!==token) return null;
      const method=args[1];
      if (method==="stop") {
        controller?.abort();
        return true;
      }
      if (busy || (method!=="run" && method!=="open")) return null;
      controller=new AbortController();
      const progress=step=>{
        if (active) page.evaluate(label=>{
          window.dispatchEvent(new CustomEvent("jobStep",{detail:label}));
        },step).catch(()=>{});
      };
      try {
        if (method==="run") busy=job.run(controller.signal,progress);
        else {
          const result=job.result();
          if (!result) return null;
          busy=page.locator("input#jobSources").setInputFiles(result.files(),{timeout:10000}).then(()=>result.json);
        }
        return await busy;
      } catch {
        // Do not surface filesystem paths, process output or stack traces.
        return null;
      } finally {
        busy=controller=null;
      }
    });
    await page.addInitScript(install,{url,token,info:job.info});
    await page.goto(url);
    await page.locator("#jobsNav[aria-pressed=true]").waitFor({timeout:15000});
    return {page,done};
  } catch (e) {
    await browser.close().catch(()=>{});
    throw e;
  }
}

async function launchJob(opts) {
  const {done}=await openWindow(localJob(opts));
  await done;
  return {closed:true};
}
module.exports={launchJob,openWindow};
