import {relationKind} from "./schemas.js";
import {$,button,field,node,select} from "./dom.js";
import {keyOf} from "./project.js";
import {catalogImpact} from "./catalog-impact.js";
import {showImpact} from "./impact-panel.js";

export function lineage(context,labels) {
  const {inspect,t,state,follow,showPanel,column,inspectChart,source,lineageTrail}=context;
  const kind=relationKind(t);
  const tone=table=>["bronze","silver","gold"].includes(table.split(".")[0]) ? table.split(".")[0] : "custom";
  const toolbar = node("div",null,"catalogRow");
  const selected = t.columns.some(([key])=>key===column) ? column : "";
  const picker = select([["","All columns"],...t.columns.map(([key])=>[key,key])],selected);
  picker.onchange = () => {
    showPanel("lineage",picker.value || null);
    $("catalogTrace").focus();
  };
  picker.id = "catalogTrace";
  toolbar.append(node("h3",selected ? "Column lineage" : "Table lineage"),field("Trace column",picker));
  const graph = node("div",null,"flow catalogFlow");
  const key = keyOf(t);
  const trace=catalogImpact({catalog:state.catalog,annotations:state.project.annotations,boards:state.boards},
    key,selected || undefined);
  const {upstream:inputs,downstream:outputs}=trace;

  function link({table,column,complete}, current) {
    const card = current ? node("div",null,"node catalogTarget") :
      button(null,()=>follow(table,column),"node");
    card.classList.add(tone(table));
    card.append(node("span",table));
    if (column !== undefined) card.append(node("strong",column));
    if (complete === false) card.append(node("small","Partial trace"));
    return card;
  }

  function cards(parent,entries) {
    const groups=new Map();
    for (const item of entries) {
      if (!groups.has(item.table)) groups.set(item.table,[]);
      groups.get(item.table).push(item);
    }
    for (const [table,columns] of groups) {
      if (columns.length===1) {
        parent.append(link(columns[0]));
        continue;
      }
      const card=node("div",null,"node catalogGroup "+tone(table));
      card.setAttribute("role","group");
      card.setAttribute("aria-label",table);
      const head=button(null,()=>follow(table));
      head.append(node("span",table));
      card.append(head);
      for (const {column,complete} of columns) {
        const field=button(column,()=>follow(table,column));
        if (!complete) field.append(node("small","Partial trace"));
        card.append(field);
      }
      parent.append(card);
    }
  }

  function branch(title, entries, none) {
    const box = node("div");
    box.append(node("h3",title));
    if (!entries.length) box.append(node("p",none,"catalogHint"));
    const direct = node("div",null,"catalogBranch");
    const more = node("details",null,"projectReview");
    const distant = entries.filter(e=>e.depth>1);
    if (distant.length) more.append(node("summary",distant.length + " indirect"));
    cards(direct,entries.filter(e=>e.depth===1));
    cards(more,distant);
    if (distant.length) direct.append(more);
    box.append(direct);
    graph.append(box);
  }
  const center = node("div");
  center.append(node("h3",selected ? "This column" : "This "+kind),
    link({table:key,column:selected || undefined},true));
  branch(selected ? "Source columns" : "Inputs",inputs,
    relationKind(t)==="table" ? "Original data" : !trace.complete ? "Unresolved" : selected ? "No column inputs" : "No table inputs");
  graph.append(center);
  branch(selected ? "Downstream columns" : "Downstream views",outputs,
    trace.related.length?"No confirmed value path":"No downstream views");
  const counts=node("div",null,"impactCounts");
  const total=(n,kind)=>n+" "+kind+(n===1?"":"s");
  // One view can consume several projected fields. Keep possible row
  // effects distinct from references we can trace to the selected value.
  function count(n,kind,possible=0,go) {
    const text=total(n,kind)+(possible?" ("+possible+" possible)":"");
    counts.append(n && go?button(text,go):node("span",text));
  }
  counts.append(node("strong","Downstream"));
  count(new Set(outputs.map(item=>item.table)).size+trace.related.length,"view",trace.related.length);
  const path=lineageTrail();
  if(path) inspect.append(path);
  inspect.append(toolbar,counts,graph);
  if (!trace.complete) inspect.append(node("p",
    "Partial lineage. Some expressions could not be resolved. Check the SQL for other inputs.","catalogCaution"));
  if (source) {
    const original=source.renames?.find(([name])=>name===selected)?.[1];
    inspect.append(node("p","File boundary · "+(original?"File column "+original+" supplies "+selected+". ":"")+
      "Earlier transformations, including Python and materialized dbt steps, are unknown.","catalogHint"));
  } else if (selected) {
    inspect.append(node("p","Follows values in saved views. Filters and joins can change which rows contribute.","catalogHint"));
  } else {
    inspect.append(node("p","Select a table or view to explore its dependencies or choose a column to trace its values.","catalogHint"));
  }
  const areas=node("div",null,"catalogImpact");
  function section(title,kind,items,render) {
    const block=node("section");
    count(items.length,kind,items.filter(item=>item.scope==="possible").length,()=>{
      block.querySelector("button").focus();
      block.scrollIntoView({block:"nearest"});
    });
    if (!items.length) return;
    const heading=node("h3",title);
    heading.append(node("span",items.length,"catalogCount"));
    block.append(heading);
    const list=node("div",null,"impactList");
    for (const item of items) list.append(render(item));
    block.append(list);
    areas.append(block);
  }
  function entry(title,description,go) {
    const item=button(null,go,"impactLink");
    const label=node("span",title);
    label.append(node("small",description));
    item.append(label);
    return item;
  }
  function detail(item) {
    if (item.scope==="possible") return "Possible row impact · "+item.via;
    return item.depth?"Via "+item.via:"Uses this "+(selected?"column":kind);
  }
  section("Quality checks","quality check",trace.checks,item=>{
    const label=labels[item.type][0]+" · "+item.table+(item.column?"."+item.column:"");
    const action=entry(label,detail(item),()=>follow(item.table,item.column,"quality",item.type));
    const result=state.quality.find(q=>q.table===item.table && q.column===item.column && q.type===item.type);
    if (result) action.append(node("span",result.passed?"Passed":"Failed","catalogStatus "+(result.passed?"pass":"fail")));
    return action;
  });
  section("Dashboard items","dashboard item",trace.charts,item=>{
    const kind={filter:"Filter",exportFilter:"Export filter",counter:"Counter",table:"Table",bar:"Bar",line:"Line"};
    const suffix=item.exported?" · Included in export":"";
    const path=[item.name,item.page,item.title].filter(Boolean).join(" / ");
    return entry(path,(kind[item.kind] || "Chart")+" · "+detail(item)+suffix,()=>inspectChart(item));
  });
  areas.hidden=!areas.childElementCount;
  inspect.append(areas);
  showImpact(context,{trace,counts,areas,entry,table:key,column:selected || undefined});
  if (trace.related.length) {
    const more=node("details",null,"projectReview impactRelated");
    more.append(node("summary","Other dependent views · "+trace.related.length),
      node("p","These views depend on this "+kind+". A value path from this column is unconfirmed.","catalogHint"));
    for (const item of trace.related) more.append(entry(item.table,
      item.complete?"Check filters and joins":"Partial trace",()=>follow(item.table)));
    inspect.append(more);
  }
}
