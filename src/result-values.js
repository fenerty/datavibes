import {numeric} from "./dashboard-sql.js";
import {dateField} from "./dashboard-choices.js";
import {validateValue} from "./parameters.js";

function spreadsheet(value,delimiter) {
  if (value===null) return "NULL";
  let s=String(value);
  if (/^(?:[\t\r\n]|\s*[=+@\-＝＋－＠])/u.test(s) && !/^-\d+(?:\.\d+)?$/.test(s)) s="'"+s;
  return s.includes(delimiter) || /["\n\r]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
}

export function delimited(rows,separator=",") {
  return rows.map(row=>row.map(v=>spreadsheet(v,separator)).join(separator)).join("\r\n");
}

export function resultKind(type) {
  if (numeric(type)) return "number";
  if (/^BOOLEAN$/i.test(type)) return "boolean";
  if (dateField(type)) return /^DATE$/i.test(type)?"date":"timestamp";
  return "text";
}

export function operators(type) {
  const kind=resultKind(type);
  const choices=kind==="text"?["Contains","Does not contain","=","≠","Starts with","Ends with"]:
    kind==="boolean"?["=","≠"]:["=","≠",">","≥","<","≤"];
  return [...choices,"Is null","Is not null"];
}

// Work from the displayed decimal digits, including Python's scalar strings.
// Three exponent digits cover finite floats and bound the power of ten.
function decimal(value) {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,3})?$/.test(value)) return null;
  const [digits,exponent=0]=String(value).split(/[eE]/);
  const [whole,fraction=""]=digits.split(".");
  const scale=fraction.length-Number(exponent);
  const units=BigInt(whole+fraction);
  return scale<0?{units:units*10n**BigInt(-scale),scale:0}:{units,scale};
}

const scaled=(n,scale)=>n.units*10n**BigInt(scale-n.scale);
const order=(a,b)=>a===b?0:a>b?1:-1;
function compareNumbers(a,b) {
  const scale=Math.max(a.scale,b.scale);
  return order(scaled(a,scale),scaled(b,scale));
}

// Compare wall times without time zone conversion or losing fractional digits.
// DuckDB can also return infinite dates, BC dates and years beyond 9999.
function calendar(value) {
  if (value==="infinity" || value==="-infinity") return [value==="infinity"?Infinity:-Infinity,""];
  const match=/^(\d{4,7})(-\d\d-\d\d)( \(BC\))?(?:[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,9}))?)?)?$/.exec(value);
  if (!match) return null;
  const [,year,day,bc,h="00",m="00",s="00",fraction=""]=match;
  return [bc?-Number(year):Number(year),day+h+m+s+fraction.padEnd(9,"0")];
}
const compareDates=(a,b)=>order(a[0],b[0]) || order(a[1],b[1]);

export function compareValues(a,b,type) {
  if (a===b) return 0;
  if (a==null || b==null) return a==null?1:-1;
  const kind=resultKind(type);
  if (kind==="number") {
    const x=decimal(a),y=decimal(b);
    if (x && y) return compareNumbers(x,y);
    // Nonfinite DuckDB values have a stable place outside the finite range.
    const rank=(n,v)=>n?0:v==="-inf"?-1:v==="inf"?1:2;
    return order(rank(x,a),rank(y,b));
  }
  if (kind==="timestamp" || kind==="date") {
    const x=calendar(a),y=calendar(b);
    if (x && y) return compareDates(x,y);
  }
  return String(a).localeCompare(String(b));
}

export function predicate(type,operator,input) {
  if (!operators(type).includes(operator)) throw Error("Choose a filter for this column type.");
  if (operator==="Is null") return value=>value===null;
  if (operator==="Is not null") return value=>value!==null;
  const kind=resultKind(type),target=kind==="text"?input:input.trim();
  if (kind==="text" && operator!=="=" && operator!=="≠") {
    const pattern=target.toLowerCase();
    if (!pattern) throw Error("Enter text to match.");
    return value=>{
      if (value===null) return false;
      const text=String(value).toLowerCase();
      if (operator==="Starts with") return text.startsWith(pattern);
      if (operator==="Ends with") return text.endsWith(pattern);
      return text.includes(pattern)===(operator==="Contains");
    };
  }
  let convert=String,compare=order;
  if (kind==="number") {
    convert=decimal;
    compare=compareNumbers;
    if (!decimal(target)) throw Error("Enter a number, such as 12.5.");
  } else if (kind==="boolean" && target!=="true" && target!=="false") {
    throw Error("Choose true or false.");
  } else if (kind==="date" || kind==="timestamp") {
    convert=calendar;
    compare=compareDates;
    validateValue("date",kind==="date"?target:target.slice(0,10));
    if (!calendar(target)) throw Error("Use YYYY-MM-DD or YYYY-MM-DD HH:MM:SS.");
  }
  const boundary=convert(target);
  return value=>{
    if (value===null) return false;
    const actual=convert(value);
    if (actual===null) return false;
    const n=compare(actual,boundary);
    return operator==="="?n===0:operator==="≠"?n!==0:operator===">"?n>0:
      operator==="≥"?n>=0:operator==="<"?n<0:n<=0;
  };
}

function display({units,scale},count=1) {
  if (!units) return "0";
  // A rectangle holds at most 30,000 cells. Fourteen extra digits suffice
  // for any terminating mean. Label repeating means rounded to six places.
  const divisor=BigInt(count);
  let magnitude=units<0n?-units:units;
  if (magnitude%divisor) {
    const extra=magnitude*10n**14n%divisor===0n?14:6;
    magnitude*=10n**BigInt(extra);
    scale+=extra;
  }
  const approximate=magnitude%divisor!==0n;
  const sign=units<0n?"-":"";
  const raw=((magnitude+divisor/2n)/divisor).toString();
  // Keep extreme exponents and BIGNUM values from filling the results pane.
  if (raw.length>52 || scale>52) {
    const tail=raw.slice(1,17).replace(/0+$/,"");
    const shortened=approximate || /[1-9]/.test(raw.slice(17));
    return (shortened?"≈":"")+sign+raw[0]+(tail?"."+tail:"")+"e"+(raw.length-scale-1);
  }
  const digits=raw.padStart(scale+1,"0");
  const fraction=scale?digits.slice(-scale).replace(/0+$/,""):"";
  return (approximate?"≈":"")+sign+digits.slice(0,digits.length-scale)+(fraction?"."+fraction:"");
}

export function summarize(rows,types,r1,r2,c1,c2) {
  const count=(r2-r1+1)*(c2-c1+1),parts=[count+" selected"];
  let numbers=0,nulls=0,total={units:0n,scale:0};
  for (let c=c1;c<=c2;c++) {
    const number=numeric(types[c]);
    for (let r=r1;r<=r2;r++) {
      const value=rows[r][c];
      if (value===null) {nulls++;continue;}
      if (!number) continue;
      const n=decimal(value);
      if (!n) continue;
      const scale=Math.max(n.scale,total.scale);
      total={units:scaled(total,scale)+scaled(n,scale),scale};
      numbers++;
    }
  }
  if (numbers) parts.push(numbers+" numeric","Sum "+display(total),"Avg "+display(total,numbers));
  if (count>1 && nulls) parts.push(nulls+" null");
  const skipped=count-numbers-nulls;
  if (count>1 && skipped) parts.push(skipped+" skipped");
  return parts.join(" · ");
}
