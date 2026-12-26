import {numeric} from "./dashboard-sql.js";

function spreadsheet(value,delimiter) {
  if (value===null) return "NULL";
  let s=String(value);
  if (/^(?:[\t\r\n]|\s*[=+@\-＝＋－＠])/u.test(s) && !/^-\d+(?:\.\d+)?$/.test(s)) s="'"+s;
  return s.includes(delimiter) || /["\n\r]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
}

export function delimited(rows,separator=",") {
  return rows.map(row=>row.map(v=>spreadsheet(v,separator)).join(separator)).join("\r\n");
}

// Keep exact DECIMAL and BIGINT order without rounding through Number.
export function compareValues(a,b,type) {
  if (a===b) return 0;
  if (a==null || b==null) return a==null?1:-1;
  if (numeric(type)) {
    const delta=Number(a)-Number(b);
    if (delta) return delta;
    if (/^-?\d+(\.\d+)?$/.test(a) && /^-?\d+(\.\d+)?$/.test(b)) {
      const parts=[a,b].map(x=>String(x).split("."));
      const scale=Math.max(...parts.map(([,f=""])=>f.length));
      const [x,y]=parts.map(([n,f=""])=>BigInt(n+f.padEnd(scale,"0")));
      return x===y?0:x>y?1:-1;
    }
  }
  return String(a).localeCompare(String(b));
}
