const fs = require("node:fs");
const path = require("node:path");
const {randomUUID} = require("node:crypto");
const {launch} = require("./runner.cjs");

// This address exists only in the isolated context. No HTTP listener, DNS
// lookup, credentials in URLs, file:// access or navigation to other sites.
const url="https://datavibes.invalid/";

async function isolatedWindow({binding,install,info,ready,invoke,dispose},{headless=false}={}) {
  const html=fs.readFileSync(path.resolve(__dirname,"../dist/datavibes.html"));
  const browser=await launch(headless);
  const token=randomUUID();
  let loaded=false,active=false,closed=false;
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
        Promise.resolve().then(dispose).catch(()=>{}).finally(async()=>{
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
    await page.exposeBinding(binding,async(source,...args)=>{
      if (!active || source.page!==page || source.frame!==page.mainFrame() || page.url()!==url ||
          args.length!==2 || args[0]!==token) return null;
      return invoke(args[1],page,()=>active);
    });
    await page.addInitScript(install,{url,token,info});
    await page.goto(url);
    await page.locator(ready).waitFor({timeout:15000});
    return {page,done};
  } catch (e) {
    await Promise.resolve().then(dispose).catch(()=>{});
    await browser.close().catch(()=>{});
    throw e;
  }
}

module.exports={isolatedWindow};
