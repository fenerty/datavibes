const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");

const text = file => fs.readFileSync(path.resolve(__dirname, file), "utf8").replace(/\r\n?/g, "\n");
const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

// The brief is text. Recognize a few block and inline styles, never HTML,
// destinations or image URLs. Only fixed markup can reach a tag or attribute.
function inline(line) {
  return escape(line).replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

function renderBrief(title, brief) {
  const lines = brief.trim().split(/\r?\n/);
  if (lines[0].trim() === "# " + title) lines.shift();
  const html = [];
  const cells = line => line.trim().slice(1, -1).split("|").map(s => s.trim());
  const row = line => /^\|.+\|$/.test(line.trim());
  for (let i = 0; i < lines.length;) {
    const line = lines[i++].trim();
    if (!line) continue;
    if (/^(```|~~~)/.test(line)) {
      const code = [];
      while (i < lines.length && lines[i].trim() !== line.slice(0, 3)) code.push(lines[i++]);
      i++;
      html.push("<pre><code>" + escape(code.join("\n")) + "</code></pre>");
    } else if (/^#{1,3} /.test(line)) {
      const tag = line.startsWith("### ") ? "h3" : "h2";
      html.push(`<${tag}>${inline(line.replace(/^#+ /, ""))}</${tag}>`);
    } else if (row(line) && i < lines.length && row(lines[i]) &&
        cells(lines[i]).every(s => /^:?-{3,}:?$/.test(s))) {
      i++;
      const head = cells(line).map(c => `<th scope="col">${inline(c)}</th>`).join("");
      html.push(`<table><thead><tr>${head}</tr></thead><tbody>`);
      while (i < lines.length && row(lines[i])) {
        const body = cells(lines[i++]).map(c => `<td>${inline(c)}</td>`).join("");
        html.push(`<tr>${body}</tr>`);
      }
      html.push("</tbody></table>");
    } else if (/^(-|\d+\.) /.test(line)) {
      const list = line.startsWith("-") ? "ul" : "ol";
      const marker = list === "ul" ? /^- / : /^\d+\. /;
      html.push(`<${list}><li>${inline(line.replace(marker, ""))}</li>`);
      while (i < lines.length && marker.test(lines[i]))
        html.push(`<li>${inline(lines[i++].replace(marker, ""))}</li>`);
      html.push(`</${list}>`);
    } else {
      html.push(`<p>${inline(line)}</p>`);
    }
  }
  return html.join("\n");
}

function view({table, columns, points}) {
  return `<details>
    <summary><code>${escape(table)}</code><span>${escape(points)} pts</span></summary>
    <dl>${columns.map(([name, type]) =>
      `<div><dt>${escape(name)}</dt><dd>${escape(type)}</dd></div>`).join("")}</dl>
  </details>`;
}

function handout({title, inputs, outputs}, brief) {
  const font = name => fs.readFileSync(path.resolve(__dirname, "../assets", name + "-latin.woff2")).toString("base64");
  const css = text("handout.css").replace("@@SANS@@", font("dm-sans")).replace("@@MONO@@", font("dm-mono"));
  const hash = createHash("sha256").update(css).digest("base64");
  const notices = ["../LICENSE", "../assets/dm-sans-license.md", "../assets/dm-mono-license.md"].map(text).join("\n");
  const count = (items, label) => items.length + " " + label + (items.length === 1 ? "" : "s");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${hash}'; font-src data:; base-uri 'none'; form-action 'none'">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>${escape(title)} · datavibes</title>
  <style>${css}</style>
</head>
<body>
  <header>
    <span class="brand" aria-label="datavibes"><span aria-hidden="true">${text("../assets/datavibes.svg")}</span>datavibes</span>
    <span class="label">Training exercise</span>
    <a href="datavibes.html" target="_blank" rel="noopener noreferrer">Open workspace <span aria-hidden="true">↗</span></a>
  </header>
  <main>
    <div class="intro">
      <p>${count(inputs,"input file")} / ${count(outputs,"required view")} / 100 points</p>
      <h1>${escape(title)}</h1>
    </div>
    <article aria-label="Assignment">${renderBrief(title, brief)}</article>
    <aside aria-label="Instructions and grading">
      <section class="setup">
        <h2>Set up your workspace</h2>
        <ol>
          <li>Choose <strong>Project → Open project</strong>. Select <a href="Starter.datavibes.json" download>Starter.datavibes.json</a> from this folder, then <strong>Review project</strong>.</li>
          <li>Match each Bronze table to its file.
            <dl>${inputs.map(({name, file}) => `<div><dt>bronze.${escape(name)}</dt><dd>${escape(file)}</dd></div>`).join("")}</dl>
            Choose <strong>Open and run</strong>.
          </li>
          <li>Run each query in <strong>SQL editor</strong>. Use <strong>Save as view</strong> for every required view and any helpers, in dependency order.</li>
        </ol>
      </section>
      <section>
        <h2>Required views</h2>
        <p>Expand a view for column names and types.</p>
        ${outputs.map(view).join("\n")}
        <p>Match names and capitalization exactly. Row and column order can vary. Duplicate rows count. Each view’s points are split evenly across the sample and private datasets.</p>
      </section>
      <section>
        <h2>Turn in one file</h2>
        <p>Choose <strong>Save</strong>. Under <strong>Include</strong>, select <strong>Saved views and schemas only</strong>, then <strong>Download project</strong>. Return just the saved <code>.datavibes.json</code> file to your instructor.</p>
        <p>Using an agent? See <a href="START-HERE.md">the submission format</a>.</p>
      </section>
    </aside>
  </main>
  <footer>Source files <a href="BRIEF.md">BRIEF.md</a><a href="START-HERE.md">START-HERE.md</a></footer>
</body>
</html>
<!-- datavibes
${notices}
-->
`;
}

module.exports = {handout};
