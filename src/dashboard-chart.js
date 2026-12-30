import { node } from "./dom.js";

const decimal=new Intl.NumberFormat("en-US",{maximumFractionDigits:3});
const compact=new Intl.NumberFormat("en-US",{notation:"compact",maximumFractionDigits:1});
export const category=v=>v===null?"(Missing)":v===""?"(Empty)":
  ["All","(Missing)","(Empty)","Enter exact value…"].includes(v) || /^\s|\s$/.test(v)?JSON.stringify(v):String(v);
const units=new Map();
export function displayValue(value,format) {
  if (value===null) return "—";
  const raw=String(value);
  if (format && Number.isFinite(Number(raw))) {
    if (!units.has(format)) units.set(format,new Intl.NumberFormat("en-US",format==="percent"?
      {style:"percent",maximumFractionDigits:2}:{style:"currency",currency:format.toUpperCase()}));
    return units.get(format).format(raw);
  }
  if (/^-?\d+(\.0+)?$/.test(raw)) return BigInt(raw.split(".")[0]).toLocaleString("en-US");
  const n=Number(raw);
  if (!Number.isFinite(n) || Math.abs(n)>Number.MAX_SAFE_INTEGER) return raw;
  return n!==0 && Math.abs(n)<0.001?n.toExponential(2):decimal.format(raw);
}

export function svg(tag,attrs={},text) {
  const element=document.createElementNS("http://www.w3.org/2000/svg",tag);
  for (const [name,value] of Object.entries(attrs)) element.setAttribute(name,value);
  if (text!==undefined) element.textContent=text;
  return element;
}

export function ticks(low,high) {
  const range=high-low || 1;
  const magnitude=10**Math.floor(Math.log10(range/4));
  const step=[1,2,2.5,5,10].find(n=>n*magnitude>=range/4)*magnitude;
  if (!Number.isFinite(step) || !step) return [];
  const start=Math.floor(low/step);
  const end=Math.ceil(high/step);
  if (end===start) return [low];
  return Array.from({length:end-start+1},(_,i)=>(i+start)*step);
}
function shortLabel(s,max) {
  return s.length>max?s.slice(0,Math.max(1,max-1))+"…":s;
}
// Shorten ISO dates only when the displayed groups share a year. Keep
// each original label for keyboard, hover and cross-filter selection.
function dayLabels(rows) {
  const year=String(rows[0][0]).slice(0,4);
  const days=rows.map(([value])=>/^\d{4}-\d\d-\d\d$/.test(value) &&
    value.startsWith(year) && new Date(value+"T00:00:00Z"));
  if (!days.every((date,i)=>date && Number.isFinite(+date) && date.toISOString().slice(0,10)===rows[i][0])) return;
  const format=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
  return days.map(date=>format.format(date));
}
export function axis(n,format) {
  const v=format==="percent"?n*100:n;
  const label=Math.abs(v)>=10000?compact.format(v):v!==0 && Math.abs(v)<.0001?
    v.toExponential(1):Number(v.toPrecision(5)).toString();
  return format==="percent"?label+"%":({usd:"$",eur:"€",gbp:"£"}[format] || "")+label;
}

export function exactValue(value,format) {
  if (value===null) return "No value";
  return format?displayValue(value,format)+" ("+value+")":String(value);
}

// Geometry is approximate. Use the worker's original strings for event
// labels and data inspection, including decimals and very large integers.
function plot(box,widget,rows,filter) {
  const line=widget.kind==="line";
  const fields=widget.secondMeasure?[widget.measure,widget.secondMeasure]:[widget.measure];
  const series=fields.map((_,j)=>rows.map(row=>row[j+1]===null?NaN:Number(row[j+1])));
  const valid=series.flat().filter(Number.isFinite);
  const low=Math.min(0,...valid),high=Math.max(0,...valid);
  const marks=ticks(low,high===low?1:high);
  if (!valid.length || marks.length<2 || !marks.every(Number.isFinite)) {
    box.replaceChildren(node("p","No plottable values. Inspect the data for details.","dashMessage"));
    return;
  }
  const top=17,bottom=176,height=212;
  const width=Math.max(164,box.clientWidth);
  const left=Math.min(width/3,Math.max(...marks.map(n=>axis(n,widget.format).length))*7+12);
  const right=width-12;
  const step=(right-left)/rows.length;
  const x=i=>left+(i+.5)*step;
  const y=n=>bottom-(bottom-top)*((n-marks[0])/(marks.at(-1)-marks[0]));
  const chart=svg("svg",{width:"100%",height,viewBox:"0 0 "+width+" "+height,role:"group","aria-label":widget.title});
  const tip=node("div",null,"dashTip");
  tip.hidden=true;
  for (const mark of marks) {
    chart.append(svg("line",{x1:left,y1:y(mark),x2:right,y2:y(mark),class:mark===0?"plotZero":"plotGrid"}),
      svg("text",{x:left-9,y:y(mark)+4,"text-anchor":"end"},axis(mark,widget.format)));
  }
  const calendar=widget.calendar;
  const singleDay=calendar && rows.every(([v])=>v==null || String(v).slice(0,10)===String(rows[0][0]).slice(0,10));
  const timestamps=calendar && rows.some(([v])=>/^\d{4}-\d\d-\d\d /.test(v));
  const every=Math.max(1,Math.ceil((timestamps && !singleDay?145:calendar?88:56)/step));
  let tickEnd=0;
  const maxLength=Math.max(3,Math.floor(step*every/7)-1);
  const dates=maxLength<10 && dayLabels(rows);
  const radius=step<12?2:4;
  const barWidth=Math.min(76,step*.63/series.length);
  // Start a separate segment after each missing observation.
  if (line) series.forEach((vals,j)=>{
    let segment=[];
    for (let i=0;i<=rows.length;i++) {
      if (Number.isFinite(vals[i])) segment.push([x(i),y(vals[i])]);
      else if (segment.length) {
        const path="M"+segment.map(pair=>pair.join(" ")).join(" L");
        if (segment.length>1) {
          if (series.length===1) chart.append(svg("path",{d:path+" V"+y(0)+" H"+segment[0][0]+" Z",class:"plotArea"}));
          chart.append(svg("path",{d:path,class:j?"plotLine plotSecondary":"plotLine"}));
        }
        segment=[];
      }
    }
  });
  rows.forEach(([label,...values],i)=>{
    const cx=x(i),cy=y(Math.max(...series.map(vals=>Number.isFinite(vals[i])?vals[i]:0)));
    const text=category(label);
    const exact=text+" · "+fields.map((name,j)=>
      (fields.length>1?name+" ":"")+exactValue(values[j],widget.format)).join(" · ");
    const action=widget.pointAction?widget.pointAction(i):"Filter "+widget.source+" by "+widget.group;
    const point=svg("g",{class:"plotPoint",tabindex:0,role:"button",
      "aria-label":exact+". "+(action || widget.inactive || "No linked view")});
    if (!action) point.setAttribute("aria-disabled","true");
    if (widget.pointAction) point.setAttribute("aria-pressed",String(widget.selectedIndices?.includes(i) ?? (i===widget.selected)));
    series.forEach((vals,j)=>{
      const n=vals[i];
      if (!Number.isFinite(n)) return;
      if (line) point.append(svg("circle",{cx,cy:y(n),r:radius,class:j?"plotDot plotSecondary":"plotDot"}));
      else {
        const center=cx+(j-(series.length-1)/2)*barWidth*1.1;
        point.append(svg("rect",{x:center-barWidth/2,y:Math.min(y(n),y(0)),width:barWidth,
          height:Math.max(1,Math.abs(y(n)-y(0))),rx:Math.min(3,barWidth/4),class:j?"plotBar plotSecondary":"plotBar"}));
        const label=displayValue(values[j],widget.format);
        if ((series.length>1?barWidth:step)>label.length*7+12)
          point.append(svg("text",{x:center,y:n>=0?y(n)-6:y(n)+14,"text-anchor":"middle",class:"barValue"},label));
      }
    });
    if (i%every===0) {
      const anchor=calendar || every===1?"middle":cx<left+32?"start":cx>right-32?"end":"middle";
      const dateText=timestamps && text.includes(" ")?(singleDay?text.slice(11):text.slice(0,19)):text;
      const shown=dates?.[i] || (calendar?dateText:shortLabel(text,maxLength));
      const extent=calendar?shown.length*3.8:0;
      const tickX=calendar?Math.min(width-extent-1,Math.max(extent+1,cx)):cx;
      const tick=svg("text",{x:tickX,y:bottom+27,"text-anchor":anchor},shown);
      tick.append(svg("title",{},text));
      // Edge labels move inward. Skip a tick if that would collide with
      // its neighbor, while every mark retains its full title and action.
      if(!calendar || tickX-extent>=tickEnd){
        point.append(tick);
        tickEnd=tickX+extent+5;
      }
    }
    point.append(svg("rect",{x:cx-step/2,y:top-8,width:step,height:height-top+6,class:"plotTarget"}));
    const show=()=>{
      tip.textContent=action?exact:exact+" · "+(widget.inactive || "No linked view");
      tip.hidden=false;
      tip.style.left=Math.max(0,Math.min(width-tip.offsetWidth,cx-tip.offsetWidth/2))+"px";
      // Leave the exact value printed on a bar unobscured.
      const gap=line?10:23;
      tip.style.top=(cy<tip.offsetHeight+gap?cy+gap:cy-tip.offsetHeight-gap)+"px";
    };
    point.onpointerenter=point.onfocus=show;
    point.onpointerleave=point.onblur=()=>{tip.hidden=true;};
    const activate=keyboard=>{if (action) filter(label,i,keyboard);};
    point.onclick=e=>activate(e.detail===0);
    if(widget.periodMenu) point.oncontextmenu=e=>{
      e.preventDefault();
      widget.periodMenu(label);
    };
    point.onkeydown=e=>{
      if (e.key==="Enter" || e.key===" ") {
        e.preventDefault();
        if (!e.repeat) activate(true);
      }
      if (widget.periodMenu && e.shiftKey && e.key==="F10") {
        e.preventDefault();
        widget.periodMenu(label);
      }
      if (e.key==="Escape") tip.hidden=true;
      if (e.key==="ArrowLeft" || e.key==="ArrowRight") {
        e.preventDefault();
        chart.querySelectorAll(".plotPoint")[i+(e.key==="ArrowRight"?1:-1)]?.focus();
      }
    };
    chart.append(point);
  });
  box.replaceChildren(chart,tip);
  if (series.length>1) {
    const legend=node("div",null,"plotLegend");
    legend.append(...fields.map((field,j)=>node("span",field.replaceAll("_"," "),j?"plotSecondary":"")));
    box.append(legend);
  }
}

export function plotArea() {
  const charts=new Map();
  const observer=new ResizeObserver(entries=>{
    for (const {target} of entries) charts.get(target)?.draw();
  });
  return {
    chart(widget,rows,filter,render=plot) {
      const box=node("div",null,"dashPlot");
      function draw() {
        const focused=[...box.querySelectorAll(".plotPoint")].indexOf(document.activeElement);
        render(box,widget,rows,filter);
        if (focused>=0) box.querySelectorAll(".plotPoint")[focused]?.focus({preventScroll:true});
      }
      charts.set(box,{draw,rows});
      observer.observe(box);
      return box;
    },
    focus(box,label) {
      const chart=charts.get(box);
      if (!chart) return false;
      // A filter can reorder or clip the marks. Follow the value, not its
      // former position, and don't wait for a later resize to move focus.
      const index=chart.rows.findIndex(row=>row[0]===label);
      if (index<0) return false;
      if (!box.firstChild) chart.draw();
      const point=box.querySelectorAll(".plotPoint")[index];
      point?.focus();
      return !!point;
    },
    remove(box) {
      if (!box) return;
      observer.unobserve(box);
      charts.delete(box);
    },
    clear() {observer.disconnect();charts.clear();}
  };
}
