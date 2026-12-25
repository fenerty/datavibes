import { readExportSettings } from "./dashboard-model.js";

// A widget keeps its object identity when moved. A replacement or newly
// added widget must be opted into sharing, even if its title is identical.
export function remapExport(board, nextWidgets) {
  const saved = board.exportSettings;
  if (!saved) return undefined;
  const position = index => nextWidgets.indexOf(board.widgets[index]);
  const remap = targets => targets?.map(position).filter(i=>i>=0);
  const widgets = saved.widgets.map(({index,title}) => ({index:position(index),title}))
    .filter(item => item.index >= 0).sort((a,b) => a.index - b.index);
  if (!widgets.length) return undefined;
  const sources = new Set(widgets.map(({index}) => nextWidgets[index].source));
  // An empty scope never means "all widgets". Drop a restriction only
  // when its last included recipient has been removed from the export.
  const filters = saved.filters.filter(f => sources.has(f.source)).flatMap(f=>{
    if (!f.targets) return [f];
    const targets=remap(f.targets);
    return targets.length ? [{...f,targets}] : [];
  });
  const driver = saved.driver === null ? -1 : position(saved.driver);
  const driverTargets=remap(saved.driverTargets);
  const linked = driver >= 0 && (driverTargets ? driverTargets.length>0 : widgets.some(({index}) =>
    index !== driver && nextWidgets[index].source === nextWidgets[driver].source));
  return readExportSettings({title:saved.title, widgets, filters,
    ...(linked && driverTargets?{driverTargets}:{}),
    driver:linked ? driver : null, groups:linked ? saved.groups : []}, nextWidgets);
}

export function exportChangeNote(board, index) {
  const saved = board.exportSettings;
  const included = saved?.widgets.find(item => item.index === index);
  if (!included) return "";
  const next = remapExport(board, board.widgets.filter((_,i) => i !== index));
  if (!next) return "This is the only included visualization. Continuing clears the saved export settings.";
  const loss = saved.driver !== null && next.driver === null ? " and all linked views" : "";
  return "Continuing removes “"+included.title+"”"+loss+" from the saved export.";
}
