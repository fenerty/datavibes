// A worker is single-flight. Termination rejects any outstanding request.
// Embedded bytes remain available for offline restarts and project changes.
const assets = new Map();
export function binary(id) {
  if (!assets.has(id)) {
    const encoded = document.getElementById(id).textContent;
    if (Uint8Array.fromBase64) assets.set(id, Uint8Array.fromBase64(encoded));
    else {
      const text = atob(encoded), bytes = new Uint8Array(text.length);
      for (let i=0; i<text.length; i++) bytes[i] = text.charCodeAt(i);
      assets.set(id,bytes);
    }
  }
  return assets.get(id);
}

export class Session {
  constructor() {
    const url = URL.createObjectURL(new Blob([binary("worker")],{type:"text/javascript"}));
    try { this.worker = new Worker(url); }
    finally { URL.revokeObjectURL(url); }
  }
  start({sources,views,schemas}, expected, checkViews=false, reviewHeaders=false, reviewAdditions=false) {
    // A folder refresh grants the worker only the selected snapshots. Leave
    // handles, filename rules, and any other UI metadata in the main thread.
    const inputs = sources.map(({layer,name,format,columns,file,files,fileCount,recordKey,rowMode,renames,csv,ignoredColumns}) => ({
      layer,name,format,columns,renames,csv,ignoredColumns,...(files===undefined?{file}:{files,recordKey,fileCount}),
      ...(rowMode===undefined?{}:{rowMode})
    }));
    const contract = Array.isArray(expected) ? expected.map(({layer,name,format,columns,fileCount}) => ({layer,name,format,columns,fileCount})) : expected;
    return this.request({op:"start",sources:inputs,views,schemas,expected:contract,checkViews,reviewHeaders,reviewAdditions,
      core:binary("core"),json:binary("json"),parquet:binary("parquet")});
  }
  request(message) {
    if (this.pending || this.closed) throw Error("The engine is unavailable. Try again.");
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => this.close("Time limit reached. Try a smaller query."), 60000);
      const finish = (data) => {
        clearTimeout(timer);
        this.pending = null;
        this.worker.onmessage = this.worker.onerror = null;
        if (!data.error) return resolve(data);
        const error=Error(data.error);
        if (data.location) error.location=data.location;
        if (data.mismatch) error.mismatch=data.mismatch;
        if (data.invalidSource) error.invalidSource=data.invalidSource;
        reject(error);
      };
      this.pending = finish;
      this.worker.onmessage = e => finish(e.data);
      this.worker.onerror = e => {
        e.preventDefault();
        this.close("The browser stopped the engine. Try smaller files or reload.");
      };
      try { this.worker.postMessage(message); }
      catch { this.close("The selected files could not be opened. Select them again."); }
    });
  }
  close(error="Stopped.") {
    this.closed = true;
    this.worker.terminate();
    this.pending?.({error});
  }
}
