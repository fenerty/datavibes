import { node } from "./dom.js";
import { category } from "./dashboard-chart.js";

export const exact = value => value===null ? "No value" : String(value);

export function groups(widget) {
  const n=widget.rows.length;
  const prefix=widget.clipped ? {value:"Top ",recent:"Last ",label:"First "}[widget.order] : "";
  return prefix+n+(n===1?" group":" groups");
}

export function viewName(snapshot,index) {
  if (!index) return "Overview";
  const driver=snapshot.views[0][snapshot.driver];
  return category(driver.rows[snapshot.choices[index-1]][0]);
}

export function valueTable(widget) {
  const table=node("table",null,"shareValues");
  table.setAttribute("aria-label",widget.title);
  const head=table.createTHead().insertRow();
  head.append(node("th","Group"),node("th","Value"));
  const body=table.createTBody();
  for (const [label,value] of widget.rows) {
    const row=body.insertRow();
    row.append(node("td",category(label)),node("td",exact(value)));
  }
  return table;
}
