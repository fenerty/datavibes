const {isolatedWindow}=require("./isolated-window.cjs");
const {localJob}=require("./local-job.cjs");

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

async function openWindow(job,options) {
  let busy,controller;
  return isolatedWindow({binding:"requestJob",install,info:job.info,ready:"#jobsNav[aria-pressed=true]",
    dispose(){controller?.abort();return busy;},
    async invoke(method,page,active) {
      if (method==="stop") {
        controller?.abort();
        return true;
      }
      if (busy || (method!=="run" && method!=="open")) return null;
      controller=new AbortController();
      const progress=step=>{
        if (active()) page.evaluate(label=>{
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
    }
  },options);
}

async function launchJob(opts) {
  const {done}=await openWindow(localJob(opts));
  await done;
  return {closed:true};
}
module.exports={launchJob,openWindow};
