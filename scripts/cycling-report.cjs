const {rideBoard,rideView} = require("../src/dashboard-presets.js");
const {projectWidget,serializeSnapshot} = require("../src/share-model.js");

// Only the published summaries from the synthetic Cycling overview.
const short = [["4 Thu",13],["6 Sat",10],["7 Sun",13]];
const long = [["1 Mon",30],["2 Tue",25]];
const rides = [[...long,...short],short,long].map((days,i)=>{
  const miles = days.reduce((sum,[,value])=>sum+value,0);
  return {id:["all","short","long"][i], days, miles, average:miles/days.length};
});

// Render the same synthetic aggregates on the script-free landing page.
// Space riding days evenly and keep the same 0–30 mile scale in every view.
function cyclingPreview() {
  const summary = rides.map(({id,days,miles,average})=>
    `<div class="result ${id}"><strong>${miles} <span>mi</span></strong>`+
    `<span><b>${days.length}</b> rides</span><span><b>${average}</b> mi/ride</span></div>`
  ).join("\n");
  const plots = rides.map(({id,days})=>{
    const points = days.map(([label,value],i)=>({
      day:label.slice(2), value, x:28+344*i/(days.length-1), y:124-value*3.3
    }));
    const line = points.map(({x,y})=>x+" "+y.toFixed(1)).join(" ");
    const labels = points.map(({day,value})=>day+" "+value).join(", ");
    const marks = points.map(({x,y,day,value})=>
      `<g class="point" transform="translate(${x} 0)">`+
      `<circle cy="${y.toFixed(1)}" r="4.8"/><text y="${(y-12).toFixed(1)}">${value}</text>`+
      `<text class="day" y="148">${day}</text></g>`
    ).join("\n");
    return `<g class="result ${id}" role="img" aria-label="Miles by riding day. ${labels}.">`+
      `<path class="area" d="M28 124L${line}V124Z"/><path d="M${line}"/>${marks}</g>`;
  }).join("\n");
  return {RIDE_SUMMARY:summary,RIDE_PLOTS:plots};
}

// Use the guide's fixed clock so the report is reproducible without a browser.
function cyclingReport(viewer) {
  const board = rideBoard({...rideView,columns:[
    ["ride_day","VARCHAR"],["miles","INTEGER"],["distance_band","VARCHAR"]
  ]});
  const counts = [["Under 15 mi",short.length],["25+ mi",long.length]];
  const views = rides.map(({days,miles,average})=>{
    return [[[miles]],[[days.length]],[[average]],days,counts].map((rows,i)=>{
      const widget = board.widgets[i];
      return projectWidget(widget,{rows,more:false},widget.title);
    });
  });
  const snapshot = serializeSnapshot({
    title:board.name, created:"2026-03-31T15:00:00.000Z", filtered:false, views, driver:4, choices:[0,1]
  });
  return viewer.replace("__DV_SNAPSHOT__",()=>snapshot);
}

module.exports = {cyclingReport,cyclingPreview};
