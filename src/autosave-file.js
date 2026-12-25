import {maxProjectBytes, parseRecipe} from "./project.js";

class SaveError extends Error {}
const changed = "The file changed outside this tab. Choose a new file or review the existing project.";
const permission = "Write access was lost. Choose the project file again.";

function explain(error) {
  if (error instanceof SaveError) return error;
  if (error?.name==="NotAllowedError" || error?.name==="SecurityError") return new SaveError(permission);
  if (error?.name==="NoModificationAllowedError")
    return new SaveError("The file is busy. Close other writers or choose a new file.");
  if (error?.name==="NotFoundError") return new SaveError("The file was moved or deleted. Choose a new file.");
  return new SaveError("Could not save the project. Check free space and choose a file again.");
}

async function snapshot(handle) {
  const file = await handle.getFile();
  if (file.size>maxProjectBytes) throw new SaveError("Choose a datavibes project up to 2 MB.");
  return {size:file.size, modified:file.lastModified, text:await file.text()};
}

// The save picker can clear an existing file before returning its handle.
// Use the open picker to inspect existing projects without changing them.
export async function chooseFile(suggestedName, existing=false) {
  const options = {
    types:[{description:"datavibes project",accept:{"application/json":[".datavibes.json"]}}],
    excludeAcceptAllOption:true
  };
  let handle;
  try {
    handle = existing ? (await window.showOpenFilePicker(options))[0] :
      await window.showSaveFilePicker({...options,suggestedName});
  } catch (error) {
    if (error.name==="AbortError") return null;
    throw new SaveError("Could not open the file picker. Download a project instead.");
  }
  if (!/^.+\.datavibes\.json$/i.test(handle.name))
    throw new SaveError("Choose a file ending in .datavibes.json.");
  let baseline;
  try { baseline = await snapshot(handle); }
  catch (error) { throw explain(error); }
  if (existing || baseline.size) {
    try { parseRecipe(baseline.text); }
    catch { throw new SaveError("This file is not a valid datavibes project. Choose another file."); }
  }
  return writer(handle,baseline);
}

function writer(handle, baseline) {
  const existing = baseline.size>0;
  let stopped=false, writing=false, first=true, staged;

  async function discard() {
    const stream=staged;
    staged=undefined;
    try { await stream?.abort(); } catch { /* Already closed or errored. */ }
  }
  function stop() {
    stopped=true;
    if (staged) void discard();
  }
  function checkActive() {
    if (stopped) throw new SaveError("File autosave stopped.");
  }
  async function checkVersion() {
    const current=await snapshot(handle);
    checkActive();
    if (current.size!==baseline.size || current.modified!==baseline.modified || current.text!==baseline.text)
      throw new SaveError(changed);
  }
  async function commit(json) {
    checkActive();
    await checkVersion();
    checkActive();
    staged=await handle.createWritable({mode:"exclusive"});
    try {
      checkActive();
      await staged.write(json);
      checkActive();
      // Until close, writes are staged. Check again so an external change
      // during the write or a cancelled session leaves the original intact.
      await checkVersion();
      checkActive();
      await staged.close();
      staged=undefined;
    } catch (error) {
      await discard();
      throw error;
    }
    baseline=await snapshot(handle);
    if (baseline.text!==json) throw new SaveError(changed);
  }
  async function write(json) {
    checkActive();
    if (writing) throw new SaveError("Wait for the current save to finish.");
    try { if (!parseRecipe(json).workspace) throw Error(); }
    catch { throw new SaveError("Check the workspace and its 2 MB size limit before saving."); }
    writing=true;
    try {
      // Only the explicit replacement click can request write permission.
      // Later saves check access without prompting in the background.
      const method=first && existing ? "requestPermission" : "queryPermission";
      if (handle[method] && await handle[method]({mode:"readwrite"})!=="granted")
        throw new SaveError(permission);
      first=false;
      // Also serialize same-origin tabs on browsers that ignore exclusive
      // mode. Never expose the filename through the lock manager.
      const locks=window.navigator?.locks;
      if (locks) await locks.request("datavibes-autosave",()=>commit(json));
      else await commit(json);
    } catch (error) {
      stop();
      throw explain(error);
    } finally {
      writing=false;
    }
  }
  return {name:handle.name,existing,write,stop};
}
