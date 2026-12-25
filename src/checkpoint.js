// One queue per destination. A slow write never blocks the other destination.
// Coalesce edits to the latest snapshot while a commit is in progress.
export function checkpoint({capture,write,notify,delay,limit,stop=()=>{},initial,equal=(a,b)=>a===b}) {
  let timer,deadline,previous=initial,pending,running,stopped=false;
  const status={time:0,error:"",invalid:false,busy:false,queued:false};

  function cancel() {
    clearTimeout(timer);
    clearTimeout(deadline);
    timer=deadline=undefined;
    status.queued=false;
  }

  function schedule(editing=false) {
    if (stopped || status.error) return;
    clearTimeout(timer);
    timer=setTimeout(flush,delay);
    deadline??=setTimeout(flush,limit);
    // Keep the last committed timestamp distinct from an edit still waiting
    // for the debounce timer, even if the previous write just finished.
    if (editing && !status.queued) {
      status.queued=true;
      notify();
    }
  }

  async function drain() {
    status.busy=true;
    notify();
    try {
      while (!stopped && pending!==undefined) {
        const json=pending;
        pending=undefined;
        if (equal(previous,json)) continue;
        await write(json);
        previous=json;
        status.time=Date.now();
      }
    } catch (error) {
      pending=undefined;
      cancel();
      status.error=error?.message || "Could not save. Check this destination.";
    } finally {
      status.busy=false;
      running=null;
      if (!stopped) notify();
    }
  }

  function flush() {
    cancel();
    if (stopped || status.error) return;
    let json;
    try {
      json=capture();
      status.invalid=false;
    } catch {
      // A transient invalid step or oversized draft cannot replace a good copy.
      status.invalid=true;
      notify();
      return;
    }
    if (!running && equal(previous,json)) {
      notify();
      return;
    }
    pending=json;
    running??=drain();
    return running;
  }

  function detach() {
    cancel();
    stopped=true;
    pending=previous=undefined;
    stop();
  }
  return {schedule,flush,detach,status};
}
