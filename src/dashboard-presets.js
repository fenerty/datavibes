import { numeric } from "./dashboard-sql.js";
import { keyOf } from "./project.js";

export const kinds=[["counter","Counter"],["bar","Bar"],["line","Line"],["table","Table"]];
export const operations=[["count","Count rows"],["distinct","Count distinct"],["sum","Sum"],
  ["avg","Average"],["min","Minimum"],["max","Maximum"]];
export const colors=[["blue","Blue"],["teal","Teal"],["purple","Purple"],["orange","Orange"],["rose","Rose"]];
export const labelOf=value=>value.replaceAll("_"," ").replace(/^./,c=>c.toUpperCase());
export const dateType=type=>/^(DATE|TIMESTAMP)/.test(type);
export function describeMetric({op,measure}) {
  if (op==="count") return "Gold rows";
  const field=measure.replaceAll("_"," ");
  if (op==="distinct") return "Distinct "+field;
  return operations.find(([id])=>op===id)[1]+" of "+field;
}
export function caption(w) {
  if (w.kind==="table") return labelOf(w.source.slice(5))+" records";
  const metric=w.op==="sum" && w.measure==="total"?"Total":describeMetric(w);
  return (metric+(w.group?" by "+w.group.replaceAll("_"," "):"")).replace(/[\x00-\x1f\x7f]/g," ").slice(0,120).trim();
}

export function widget(table,kind,changes={}) {
  const {columns}=table;
  const dimension=columns.find(([name,type])=>!numeric(type) && !/(^|_)id$/i.test(name))?.[0] ||
    columns.find(([,type])=>!numeric(type))?.[0];
  const metric=columns.find(([name,type])=>numeric(type) && /^(total|row_count|valid_count|miles)$/i.test(name))?.[0];
  const group=["counter","table"].includes(kind)?null:dimension || columns[0][0];
  const measure=kind==="table" || group===metric?null:metric??null;
  const base={source:keyOf(table),kind,group,measure,op:measure?"sum":"count",color:"blue",
    sort:kind==="bar"?"value":kind==="line"?"recent":"label",
    width:kind==="counter"?"third":kind==="table"?"full":"half",
    limit:kind==="table"?25:kind==="line"?30:10,...changes};
  return {title:caption(base),...base};
}

export function suggested(table,name,measure,group) {
  const source=keyOf(table);
  const metric=measure?{measure,op:"sum"}:{measure:null,op:"count"};
  const widgets=[widget(table,"counter",metric)];
  const filters=[];
  if (group) {
    const temporal=dateType(new Map(table.columns).get(group));
    widgets.push(widget(table,"counter",{op:"distinct",measure:group,color:"teal"}));
    if (measure) widgets.push(widget(table,"counter",{op:"avg",measure,color:"purple"}));
    widgets.push(widget(table,temporal?"line":"bar",{...metric,group,width:"full"}));
    filters.push({source,column:group});
  }
  const counters=widgets.filter(w=>w.kind==="counter");
  if (counters.length<3) for (const w of counters) w.width=counters.length===1?"full":"half";
  widgets.push(widget(table,"table",{group}));
  return {name,source,widgets,filters};
}

// The sample's existing weekly totals have one row. Give the dashboard
// a separate, inspectable Gold view at ride grain so every filter agrees.
export const rideView={layer:"gold",name:"ride_log",sql:
  "SELECT ride_id,\n"+
  "  CASE weekday WHEN 'Mon' THEN '1 Mon' WHEN 'Tue' THEN '2 Tue'\n"+
  "    WHEN 'Wed' THEN '3 Wed' WHEN 'Thu' THEN '4 Thu' WHEN 'Fri' THEN '5 Fri'\n"+
  "    WHEN 'Sat' THEN '6 Sat' WHEN 'Sun' THEN '7 Sun' END AS ride_day,\n"+
  "  CAST(dv_value AS INTEGER) AS miles,\n"+
  "  CASE WHEN dv_value < 15 THEN 'Under 15 mi'\n"+
  "    WHEN dv_value < 25 THEN '15–24 mi' ELSE '25+ mi' END AS distance_band\n"+
  "FROM silver.rides\nWHERE dv_status = 'accepted'\nORDER BY ride_day"};

export function rideBoard(table) {
  const source=keyOf(table);
  return {name:"Cycling overview",source,
    filters:["ride_day","distance_band"].map(column=>({source,column})),
    widgets:[
      widget(table,"counter",{title:"Total miles"}),
      widget(table,"counter",{title:"Rides",op:"count",measure:null,color:"teal"}),
      widget(table,"counter",{title:"Miles per ride",op:"avg",color:"purple"}),
      widget(table,"line",{title:"Miles by riding day",group:"ride_day",sort:"label"}),
      widget(table,"bar",{title:"Rides by distance",op:"count",measure:null,group:"distance_band",color:"teal"}),
      widget(table,"table",{title:"Ride details",group:"ride_day"})
    ]};
}
