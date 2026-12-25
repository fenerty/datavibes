import { $, button, node } from "./dom.js";
import { category, displayValue, plotArea } from "./dashboard-chart.js";
import { exact, groups, valueTable, viewName } from "./share-display.js";

const snapshot=JSON.parse($("snapshot").textContent);
const {views,choices,driver}=snapshot;
const charts=plotArea();
const tables=new Set();
const picker=$("viewChoice");
let current=0;

document.title=snapshot.title+" · datavibes";
$("title").textContent=snapshot.title;
$("date").textContent="Exported "+new Date(snapshot.created).toLocaleString(undefined,
  {dateStyle:"medium",timeStyle:"short"})+(snapshot.filtered?" · Filtered at export":"");
$("scope").textContent="Offline snapshot · Only shared results are available."+
  (driver===null?"":" Changing the view updates related summaries only.");

function theme(dark) {
  document.documentElement.dataset.theme=dark?"dark":"light";
  $("theme").textContent=dark?"Light mode":"Dark mode";
}
theme(matchMedia("(prefers-color-scheme: dark)").matches);
$("theme").onclick=()=>theme(document.documentElement.dataset.theme!=="dark");

function tile(widget,i) {
  const card=node("article",null,"dashCard span-"+widget.width+" tone-"+widget.color);
  const heading=node("div",null,"dashHeading");
  const title=node("h3",widget.title);
  const foot=node("small",null,"dashFoot");
  const scope=[];
  if (widget.filtered!==undefined) scope.push(widget.filtered?"Filtered at export":"All rows at export");
  if (widget.linked!==undefined && i!==driver) scope.push(widget.linked?"Linked":"Fixed");
  const describe=(...parts)=>foot.textContent=[...scope,...parts].filter(Boolean).join(" · ");
  heading.append(title);
  card.append(heading);
  if (widget.kind==="counter") {
    const value=widget.rows[0][0];
    const count=node("strong",displayValue(value),"dashNumber");
    count.title=exact(value);
    describe(value===null || String(value)!==count.textContent.replaceAll(",","")?exact(value):"");
    card.append(count,foot);
    return card;
  }
  if (!widget.rows.length) {
    describe();
    card.append(node("p","No matching groups","dashMessage"),foot);
    return card;
  }

  const linked=row=>i===driver ? choices.indexOf(row)+1 : 0;
  const plot={...widget,selected:-1,pointAction:row=>i!==driver?"Pin value":linked(row)?"Switch view":null};
  function highlight(row) {
    plot.selected=row;
    box.querySelectorAll(".plotPoint").forEach((point,index)=>{
      point.setAttribute("aria-pressed",String(row===index));
    });
    const linkedCount=choices.length+(choices.length===1?" linked group":" linked groups");
    const hint=i===driver?linkedCount:tables.has(i)?"":"Select a point to pin its value";
    const pinned=row<0?hint:category(widget.rows[row][0])+" · "+exact(widget.rows[row][1]);
    describe(i===driver?"Overview":"",groups(widget),pinned);
  }
  // Keep the controlling chart in place across view changes so the keyboard
  // focus and the overview's reference values are preserved.
  const box=(i===driver?plotArea():charts).chart(plot,widget.rows,(_,row)=>{
    if (linked(row)) choose(current===linked(row)?0:linked(row));
    else highlight(plot.selected===row?-1:row);
  });
  if (i===driver) setDriver=highlight;
  foot.setAttribute("aria-live","polite");
  const values=node("div",null,"values");
  values.tabIndex=0;
  const toggle=button("",()=>{
    if (tables.has(i)) tables.delete(i);
    else tables.add(i);
    mode();
  });
  function mode() {
    box.hidden=tables.has(i);
    values.hidden=!box.hidden;
    if (box.hidden && !values.childElementCount) values.append(valueTable(widget));
    toggle.textContent=box.hidden?"Chart":"Values";
    toggle.setAttribute("aria-label",toggle.textContent+" for "+widget.title);
    highlight(plot.selected);
  }
  mode();
  heading.append(toggle);
  card.append(box,values,foot);
  return card;
}

let setDriver;
function choose(index) {
  current=index;
  picker.value=String(index);
  $("resetView").disabled=index===0;
  charts.clear();
  views[index].forEach((widget,i)=>{
    const old=$("dashGrid").children[i];
    if (!old) $("dashGrid").append(tile(widget,i));
    else if (i!==driver) old.replaceWith(tile(widget,i));
  });
  setDriver?.(choices[index-1]??-1);
}

if (driver!==null) {
  $("views").hidden=false;
  $("filterTitle").textContent=views[0][driver].title;
  views.forEach((_,i)=>picker.add(new Option(i?"Group · "+viewName(snapshot,i):"Overview",i)));
  picker.onchange=()=>choose(Number(picker.value));
  $("resetView").onclick=()=>{choose(0);picker.focus();};
}
choose(0);
