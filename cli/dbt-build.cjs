const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const childProcess = require("node:child_process");
const {interpreter} = require("./python-process.cjs");
const {input} = require("./files.cjs");

function validProfile(profile) {
  return typeof profile === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(profile);
}

// Give the trusted build its own home, profile and logs. dbt loads .env
// independently of Python's isolated mode. Do not inherit cloud settings.
function invoke({dir, executable, profile, signal}, home) {
  const env = {
    HOME:home, USERPROFILE:home, TMP:home, TEMP:home, TMPDIR:home,
    DBT_PROFILES_DIR:home, PYTHON_DOTENV_DISABLED:"1", DO_NOT_TRACK:"1",
    DBT_SEND_ANONYMOUS_USAGE_STATS:"false", DBT_UPLOAD_TO_ARTIFACTS_INGEST_API:"false"
  };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const args = [
    "-I", "-B", "-m", "dbt.cli.main", "build",
    "--project-dir", ".", "--profiles-dir", home, "--profile", profile, "--target", "local",
    "--target-path", "target", "--write-json", "--no-partial-parse",
    "--log-path", home, "--log-level-file", "none",
    "--no-send-anonymous-usage-stats", "--no-upload-to-artifacts-ingest-api"
  ];
  return new Promise(resolve => {
    const child = childProcess.spawn(executable, args, {
      cwd:dir, env, shell:false, windowsHide:true, stdio:"ignore",
      signal, timeout:120000, killSignal:"SIGKILL"
    });
    // Abort can emit error before the process exits. Wait for close before
    // removing any private files or letting the caller discard the stage.
    let failed = false;
    child.on("error", () => { failed = true; });
    child.once("close", (code,signal) => resolve(failed || signal ? null : code));
  });
}

// Only called on a fresh, explicitly authorized stage. Native dbt runs
// with the caller's privileges, including any hooks in the reviewed code.
async function buildDbt({dir, executable, profile, signal, onResults}) {
  if (!validProfile(profile)) throw Error("Invalid local dbt profile name.");
  if (!executable) throw Error("Choose a trusted Python interpreter for dbt.");
  interpreter(dir, executable);
  if (signal?.aborted) throw Error("dbt build cancelled.");
  let home;
  try {
    input(dir, "dbt_project.yml", 1_000_000);
    fs.mkdirSync(path.join(dir, "target"), {mode:0o700});
    home = fs.mkdtempSync(path.join(os.tmpdir(), "dv-dbt-home-"));
    const local = {type:"duckdb", path:":memory:", threads:1};
    fs.writeFileSync(path.join(home, "profiles.yml"),
      JSON.stringify({[profile]:{target:"local", outputs:{local}}}), {flag:"wx", mode:0o600});
    const code = await invoke({dir, executable, profile, signal}, home);
    // A failing test can make dbt exit nonzero while still producing valid
    // evidence. Never read a pre-existing target or an interrupted build.
    if (signal?.aborted || !Number.isInteger(code)) throw Error();
    onResults?.();
    if (code !== 0) throw Error();
    input(dir, "target/manifest.json", 32_000_000);
    input(dir, "target/run_results.json", 16_000_000);
  } catch {
    if (signal?.aborted) throw Error("dbt build cancelled.");
    throw Error("dbt build failed or timed out. Check the local models, tests and dbt-duckdb installation.");
  } finally {
    if (home) {
      try { fs.rmSync(home, {recursive:true, force:true, maxRetries:3}); }
      catch { throw Error("Could not remove the private dbt profile directory. Check local temporary storage."); }
    }
  }
}

module.exports = {buildDbt, validProfile};
