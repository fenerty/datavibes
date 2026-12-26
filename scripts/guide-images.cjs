// Explicit list of synthetic captures that may ship on Pages.
module.exports = {
  branches: ["pipeline-pairs","pipeline-conditions","pipeline-dimensions","pipeline-branches","pipeline-compare","pipeline-path"],
  parsing: ["import-options","folder-fields"],
  pipeline: ["pipeline-schema","pipeline-source","pipeline-total","pipeline-mapping","pipeline-reconnect","pipeline-join","pipeline-grouped"],
  editor: ["editor-completion","editor-parameter","editor-history","editor-results"],
  resume: ["remember-workspace","recent-workspaces"],
  objects: ["workspace-objects","compare-query","version-history"],
  git: ["git-changes"],
  notebook: ["notebook","notebook-error","notebook-chart"],
  python: ["notebook-python"],
  impact: ["catalog-uses"],
  workflows: ["jobs-design","jobs-matrix"],
  jobs: ["jobs-python","jobs-dbt","jobs-failure","jobs-repair","jobs-compare","jobs-confirm","jobs-result","jobs-python-plan","jobs-dbt-replay"],
  workspace: ["workspace", "prepare", "gold", "dashboard", "edit", "export", "project"],
  reports: ["report-pages","report-scope","report-filtered","report-gold","report-refresh"],
  protection: ["saving-settings", "recovery-review"],
  folder: ["import", "folder", "refresh", "reopen"],
  cli: ["cli-open", "cli-lineage", "cli-edit"],
  catalog: ["catalog-overview", "catalog-profile", "catalog-lineage", "catalog-quality", "catalog-impact", "catalog-warning", "catalog-repaired"],
  evals: ["eval-dashboard", "eval-reconcile", "eval-failed", "eval-receipts"],
  training: ["training-start", "training-open", "training-save", "training-parcel", "training-daylight"]
};
