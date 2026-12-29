// Keys and edges are qualified catalog names, already resolved by the SQL
// parser. A declaration-ordered walk leaves existing valid projects in order.
export function viewOrder(edges) {
  const done = new Set(), active = new Map(), stack = [];
  function push(key) {
    active.set(key,stack.length);
    stack.push({key,inputs:edges.get(key),next:0});
  }
  for (const start of edges.keys()) {
    if (done.has(start)) continue;
    push(start);
    while (stack.length) {
      const frame = stack.at(-1);
      if (frame.next === frame.inputs.length) {
        stack.pop();
        active.delete(frame.key);
        done.add(frame.key);
        continue;
      }
      const input = frame.inputs[frame.next++];
      if (done.has(input)) continue;
      if (!edges.has(input))
        throw Error("Missing dependency. "+frame.key+" refers to "+input+". Choose an existing table or view.");
      if (active.has(input)) {
        const cycle = stack.slice(active.get(input)).map(item=>item.key);
        // Keep both ends of the loop visible in a bounded worker diagnostic.
        if (cycle.length>7) cycle.splice(3,cycle.length-6,"…");
        throw Error("Dependency cycle. "+[...cycle,input].join(" → ")+". Change a view reference to break the cycle.");
      }
      push(input);
    }
  }
  return [...done];
}
