import { node } from "./dom.js";

const decimal=new Intl.NumberFormat("en-US",{maximumFractionDigits:3});
const compact=new Intl.NumberFormat("en-US",{notation:"compact",maximumFractionDigits:1});
export const category=v=>v===null?"(Missing)":v===""?"(Empty)":
  ["All","(Missing)","(Empty)","Enter exact value…"].includes(v) || /^\s|\s$/.test(v)?JSON.stringify(v):String(v);
export function displayValue(value) {
  if (value===null) return "—";
  const raw=String(value);
  if (/^-?\d+(\.0+)?$/.test(raw)) return BigInt(raw.split(".")[0]).toLocaleString("en-US");
  const n=Number(raw);
  if (!Number.isFinite(n) || Math.abs(n)>Number.MAX_SAFE_INTEGER) return raw;
  return n!==0 && Math.abs(n)<0.001?n.toExponential(2):decimal.format(raw);
}

function svg(tag,attrs={},text) {
  const element=document.createElementNS("http://www.w3.org/2000/svg",tag);
  for (const [name,value] of Object.entries(attrs)) element.setAttribute(name,value);
  if (text!==undefined) element.textContent=text;
  return element;
}

function ticks(low,high) {
  const range=high-low || 1;
  const magnitude=10**Math.floor(Math.log10(range/4));
  const step=[1,2,2.5,5,10].find(n=>n*magnitude>=range/4)*magnitude;
  if (!Number.isFinite(step) || !step) return [];
  const start=Math.floor(low/step);
  const end=Math.ceil((high || (low===0?1:0))/step);
  return Array.from({length:end-start+1},(_,i)=>(i+start)*step);
}
function shortLabel(s,max) {
  return s.length>max?s.slice(0,Math.max(1,max-1))+"…":s;
}
const axis=n=>Math.abs(n)>=10000?compact.format(n):n!==0 && Math.abs(n)<.0001?
  n.toExponential(1):Number(n.toPrecision(5)).toString();

// Geometry is approximate. Use the worker's original strings for event
// labels and data inspection, including decimals and very large integers.
function plot(box,widget,rows,filter) {
  const line=widget.kind==="line";
  const vals=rows.map(([,v])=>v===null?NaN:Number(v));
  const valid=vals.filter(Number.isFinite);
  const marks=ticks(Math.min(0,...valid),Math.max(0,...valid));
  if (!valid.length || marks.length<2 || !marks.every(Number.isFinite)) {
    box.replaceChildren(node("p","No plottable values. Inspect the data for details.","dashMessage"));
    return;
  }
  const top=17,bottom=176,height=212;
  const width=Math.max(164,box.clientWidth);
  const left=Math.min(width/3,Math.max(...marks.map(n=>axis(n).length))*7+12);
  const right=width-12;
  const step=(right-left)/rows.length;
  const x=i=>left+(i+.5)*step;
  const y=n=>bottom-(bottom-top)*((n-marks[0])/(marks.at(-1)-marks[0]));
  const chart=svg("svg",{width:"100%",height,viewBox:"0 0 "+width+" "+height,role:"group","aria-label":widget.title});
  const tip=node("div",null,"dashTip");
  tip.hidden=true;
  for (const mark of marks) {
    chart.append(svg("line",{x1:left,y1:y(mark),x2:right,y2:y(mark),class:mark===0?"plotZero":"plotGrid"}),
      svg("text",{x:left-9,y:y(mark)+4,"text-anchor":"end"},axis(mark)));
  }
  const every=Math.max(1,Math.ceil(56/step));
  const maxLength=Math.max(3,Math.floor(step*every/7)-1);
  const radius=step<12?2:4;
  const barWidth=Math.min(76,step*.63);
  // Start a separate segment after each missing observation.
  if (line) {
    let segment=[];
    for (let i=0;i<=rows.length;i++) {
      if (Number.isFinite(vals[i])) segment.push([x(i),y(vals[i])]);
      else if (segment.length) {
        const path="M"+segment.map(pair=>pair.join(" ")).join(" L");
        if (segment.length>1) chart.append(
          svg("path",{d:path+" V"+y(0)+" H"+segment[0][0]+" Z",class:"plotArea"}),
          svg("path",{d:path,class:"plotLine"}));
        segment=[];
      }
    }
  }
  rows.forEach(([label,value],i)=>{
    const n=vals[i],cx=x(i),cy=Number.isFinite(n)?y(n):y(0);
    const text=category(label);
    const exact=text+" · "+(value===null?"No value":String(value));
    const action=widget.pointAction?widget.pointAction(i):"Filter "+widget.source+" by "+widget.group;
    const point=svg("g",{class:"plotPoint",tabindex:0,role:"button",
      "aria-label":exact+". "+(action || "No linked view")});
    if (!action) point.setAttribute("aria-disabled","true");
    if (widget.pointAction) point.setAttribute("aria-pressed",String(i===widget.selected));
    if (Number.isFinite(n)) {
      if (line) point.append(svg("circle",{cx,cy,r:radius,class:"plotDot"}));
      else {
        point.append(svg("rect",{x:cx-barWidth/2,y:Math.min(cy,y(0)),width:barWidth,
          height:Math.max(1,Math.abs(y(n)-y(0))),rx:Math.min(3,barWidth/4),class:"plotBar"}));
        if (step>displayValue(value).length*7+12)
          point.append(svg("text",{x:cx,y:n>=0?cy-6:cy+14,"text-anchor":"middle",class:"barValue"},displayValue(value)));
      }
    }
    if (i%every===0) {
      const anchor=every===1?"middle":cx<left+32?"start":cx>right-32?"end":"middle";
      const tick=svg("text",{x:cx,y:bottom+27,"text-anchor":anchor},shortLabel(text,maxLength));
      tick.append(svg("title",{},text));
      point.append(tick);
    }
    point.append(svg("rect",{x:cx-step/2,y:top-8,width:step,height:height-top+6,class:"plotTarget"}));
    const show=()=>{
      tip.textContent=action?exact:exact+" · No linked view";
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
    point.onkeydown=e=>{
      if (e.key==="Enter" || e.key===" ") {
        e.preventDefault();
        if (!e.repeat) activate(true);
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
}

export function plotArea() {
  const charts=new Map();
  const observer=new ResizeObserver(entries=>{
    for (const {target} of entries) charts.get(target)?.draw();
  });
  return {
    chart(widget,rows,filter) {
      const box=node("div",null,"dashPlot");
      function draw() {
        const focused=[...box.querySelectorAll(".plotPoint")].indexOf(document.activeElement);
        plot(box,widget,rows,filter);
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
