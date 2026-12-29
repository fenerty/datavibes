import {node,button,select} from "./dom.js";
import {resultKind,operators,predicate} from "./result-values.js";

// One draft at a time. Only committed predicates can affect rows or exports.
export function previewFilters({fields,types},render,initial=[]) {
  const rules=initial.map(({index,operator,value})=>({index,operator,value,test:predicate(types[index],operator,value)}));
  const bar=node("div",null,"previewFilters"),chips=node("div"),form=node("form");
  form.hidden=true;
  form.setAttribute("aria-label","Filter preview rows");
  bar.append(chips,form);
  const toggle=button("Filter",()=>form.hidden?open():close());
  toggle.setAttribute("aria-expanded","false");
  toggle.title="Filter preview rows only";
  const names=fields.map((name,i)=>[String(i),fields.indexOf(name)===fields.lastIndexOf(name)?name:name+" ("+(i+1)+")"]);
  const column=select(names),op=node("select"),input=node("input");
  column.setAttribute("aria-label","Condition column");
  op.setAttribute("aria-label","Condition operator");
  input.maxLength=1000;
  input.autocomplete="off";
  const bool=select([["true","True"],["false","False"]]);
  for(const control of [input,bool]) control.setAttribute("aria-label","Condition value");
  const error=node("span",null,"filterError"),submit=node("button","Apply","current");
  error.setAttribute("role","alert");
  form.append(column,op,input,bool,submit,button("Cancel",close),error);
  let editing;
  const kind=()=>resultKind(types[column.value]);
  const unary=(name=op.value)=>name==="Is null" || name==="Is not null";
  function values(){
    error.textContent="";
    input.hidden=unary() || kind()==="boolean";
    bool.hidden=unary() || kind()!=="boolean";
    input.placeholder=({number:"Number",date:"YYYY-MM-DD",timestamp:"Date or timestamp"})[kind()] || "Text";
  }
  function reset(){
    op.replaceChildren(...operators(types[column.value]).map(name=>new Option(name,name)));
    input.value="";bool.value="true";values();
  }
  function open(rule){
    editing=rule;
    column.value=String(rule?.index??0);reset();
    if(rule){
      op.value=rule.operator;
      if(kind()==="boolean") bool.value=rule.value || "true";
      else input.value=rule.value;
    }
    values();
    form.hidden=false;
    toggle.setAttribute("aria-expanded","true");
    column.focus();
  }
  function close(){
    form.hidden=true;
    editing=undefined;
    toggle.setAttribute("aria-expanded","false");
    toggle.focus();
  }
  function update(){
    close();
    paint();
    render();
  }
  function paint(){
    toggle.textContent=rules.length?"Filter ("+rules.length+")":"Filter";
    chips.replaceChildren();
    for(const rule of rules){
      const chip=node("div"),remove=button("×",()=>{rules.splice(rules.indexOf(rule),1);update();});
      const value=resultKind(types[rule.index])==="text"?JSON.stringify(rule.value):rule.value.trim();
      const title=names[rule.index][1]+" "+rule.operator+(unary(rule.operator)?"":" "+value);
      const edit=button(title,()=>open(rule));
      edit.title=title;
      remove.setAttribute("aria-label","Remove condition "+title);
      chip.append(edit,remove);chips.append(chip);
    }
    if(rules.length>1) chips.append(button("Clear filters",()=>{rules.length=0;update();},"linkAction"));
  }
  if (rules.length) paint();
  column.onchange=reset;op.onchange=values;
  form.onkeydown=e=>{
    if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close();}
  };
  form.onsubmit=e=>{
    e.preventDefault();
    const index=Number(column.value),operator=op.value;
    const control=kind()==="boolean"?bool:input,value=unary()?"":control.value;
    try {
      const test=predicate(types[index],operator,value);
      const rule={index,operator,value,test};
      if(editing) rules[rules.indexOf(editing)]=rule;
      else rules.push(rule);
    } catch (err) {
      error.textContent=err.message;
      control.focus();return;
    }
    update();
  };
  return {toggle,bar,snapshot:()=>rules.map(({index,operator,value})=>({index,operator,value})),matches:row=>rules.every(rule=>rule.test(row[rule.index]))};
}
