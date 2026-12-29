// Only inactive queries live here. Values contain worker replies and plain
// presentation state, never elements, listeners, sessions or project objects.
function fits(entries) {
  let cells=60000,chars=2000000;
  function count(value) {
    if (typeof value==="string") return (chars-=value.length)>=0;
    if (Array.isArray(value)) return value.every(count);
    return !value || typeof value!=="object" || Object.values(value).every(count);
  }
  for (const entry of entries) {
    for (const {data} of entry.items) if (data) {
      cells-=data.fields.length*(1+data.rows.length);
      if (cells<0) return false;
    }
    if (!count(entry)) return false;
  }
  return true;
}

export function queryPreviews() {
  const recent=new Map();
  const released=new WeakSet();
  function forget(key) {
    recent.delete(key);
    released.delete(key);
  }
  function put(key,entry) {
    forget(key);
    if (!fits([entry])) return released.add(key);
    recent.set(key,entry);
    while (recent.size>3 || !fits(recent.values())) {
      const oldest=recent.keys().next().value;
      recent.delete(oldest);
      released.add(oldest);
    }
  }
  function take(key) {
    const found=recent.get(key);
    const evicted=released.has(key);
    forget(key);
    return {found,evicted};
  }
  return {put,take,forget};
}
