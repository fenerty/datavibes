// A disk-backed File can become unreadable when the next export overwrites
// it. A wrapper around that File still refers to disk. Keep the accepted
// bytes in this tab for worker restarts, changed views and job repairs.
const captured=new WeakSet(), selections=new WeakMap();
const limit=256*1024*1024;

// A replacement must not inherit a grant, even if all its metadata matches.
// Share only an identity token so a snapshot never retains the original File.
export function sameSelection(file,linked) {
  return !!linked && (file===linked || (captured.has(file) && selections.get(file)===selections.get(linked)));
}

async function snapshot(file,signal) {
  signal?.throwIfAborted();
  let cancel;
  try {
    // File.arrayBuffer itself cannot be interrupted. Release the dialog on
    // Stop and ignore the late result, without starting the next read.
    const stopped=signal && new Promise((_,reject)=>{
      cancel=()=>reject(signal.reason);
      signal.addEventListener("abort",cancel,{once:true});
    });
    const pending=file.arrayBuffer();
    const bytes=await (stopped?Promise.race([pending,stopped]):pending);
    signal?.throwIfAborted();
    if (bytes.byteLength!==file.size) throw Error();
    const copy=new File([bytes],file.name,{type:file.type,lastModified:file.lastModified});
    const token=selections.get(file) ?? Symbol();
    selections.set(file,token);
    selections.set(copy,token);
    captured.add(copy);
    return copy;
  } catch {
    signal?.throwIfAborted();
    throw Error("Could not copy "+file.name+" for refresh checks. Finish saving and choose the file again.");
  } finally {
    if (cancel) signal.removeEventListener("abort",cancel);
  }
}

export async function protectInputs(project,signal) {
  if (!project.annotations?.some(a=>a.expectations?.some(r=>r.blockRefresh))) return project;
  signal?.throwIfAborted();
  let size=0;
  for (const source of project.sources) {
    if (source.pattern) continue; // Folder inputs already have immutable snapshots.
    for(const file of source.files || [source.file]) size+=file.size;
    if (size>limit) throw Error("Required refresh checks support up to 256 MiB of individual files in total.");
  }
  let sources=project.sources;
  for (const [i,source] of project.sources.entries()) {
    if (source.pattern || (source.files || [source.file]).every(file=>captured.has(file))) continue;
    if (sources===project.sources) sources=sources.slice();
    if (source.files) {
      const files=[];
      for (const file of source.files) files.push(captured.has(file)?file:await snapshot(file,signal));
      sources[i]={...source,files};
    } else sources[i]={...source,file:await snapshot(source.file,signal)};
  }
  return sources===project.sources?project:{...project,sources};
}
