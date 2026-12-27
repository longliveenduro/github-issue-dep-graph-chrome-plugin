"use strict";

const fs = require("fs");
const path = require("path");

const RUNTIME_ROOT_FILES = new Set(["background.js", "content.js", "popup.js"]);
const CATEGORIES = ["runtime", "scripts"];
const METRICS = ["lines", "branches", "functions"];

const CATEGORY_LABELS = {
  runtime: "Laufzeitmodule (runtime)",
  scripts: "Tooling-Skripte (scripts)"
};

const METRIC_FIELDS = {
  lines: { hit: "linesHit", found: "linesFound", pct: "linePct" },
  branches: { hit: "branchesHit", found: "branchesFound", pct: "branchPct" },
  functions: { hit: "funcsHit", found: "funcsFound", pct: "funcsPct" }
};

const COUNTER_FIELDS = {
  LF: "linesFound",
  LH: "linesHit",
  BRF: "branchesFound",
  BRH: "branchesHit",
  FNF: "funcsFound",
  FNH: "funcsHit"
};

const DEFAULT_THRESHOLDS = {
  runtime: {
    total: { lines: 98, branches: 95, functions: 98 },
    file: { lines: 97, branches: 93, functions: 98 }
  },
  scripts: {
    total: { lines: 97, branches: 92, functions: 98 },
    file: { lines: 95, branches: 88, functions: 95 }
  }
};

function compareCodePoints(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isWindowsAbsolute(posixPath) {
  return /^[A-Za-z]:\//.test(posixPath);
}

function toRelativeCoveragePath(posixPath, rootDir) {
  if (!rootDir) return posixPath;
  const rootPosix = String(rootDir).replace(/\\/g, "/");
  if (isWindowsAbsolute(posixPath) && isWindowsAbsolute(rootPosix)) {
    return path.posix.relative(rootPosix, posixPath);
  }
  if (path.isAbsolute(posixPath)) {
    return path.relative(rootDir, posixPath).replace(/\\/g, "/");
  }
  return posixPath;
}

function normalizeCoveragePath(rawPath, rootDir) {
  const trimmed = String(rawPath || "").trim().replace(/\\/g, "/");
  if (!trimmed) return "";
  const relative = toRelativeCoveragePath(trimmed, rootDir);
  return relative.replace(/^(?:\.\/)+/, "");
}

function isExternalPath(relPath) {
  if (relPath.startsWith("../")) return true;
  return path.isAbsolute(relPath) || isWindowsAbsolute(relPath);
}

function isExcludedPath(relPath) {
  if (!relPath || relPath === "tests") return true;
  if (relPath.startsWith("tests/") || relPath.startsWith("node_modules/")) return true;
  return isExternalPath(relPath);
}

function isJsUnderPrefix(relPath, prefix) {
  return relPath.startsWith(prefix) && relPath.endsWith(".js");
}

function classifyCoverageFile(relPath) {
  if (isExcludedPath(relPath)) return "excluded";
  if (RUNTIME_ROOT_FILES.has(relPath) || isJsUnderPrefix(relPath, "lib/")) return "runtime";
  if (isJsUnderPrefix(relPath, "scripts/")) return "scripts";
  return "excluded";
}

function roundPercent(value) {
  return Math.round(value * 100) / 100;
}

function calcPercent(hit, found) {
  if (found <= 0) return 100;
  return (hit / found) * 100;
}

function formatPct(value) {
  return `${Number(value).toFixed(2)}%`;
}

function formatRangeSegment(start, end) {
  return start === end ? `${start}` : `${start}-${end}`;
}

function formatLineRanges(lines) {
  const unique = Array.from(new Set(lines)).sort((a, b) => a - b);
  if (unique.length === 0) return "";
  const ranges = [];
  let start = unique[0];
  let end = unique[0];
  for (let i = 1; i < unique.length; i += 1) {
    const line = unique[i];
    if (line === end + 1) {
      end = line;
    } else {
      ranges.push(formatRangeSegment(start, end));
      start = line;
      end = line;
    }
  }
  ranges.push(formatRangeSegment(start, end));
  return ranges.join(", ");
}

function splitLcovRecords(lcovText) {
  const lines = String(lcovText || "").split(/\r?\n/);
  const records = [];
  let current = [];
  for (const line of lines) {
    if (line === "end_of_record") {
      records.push(current);
      current = [];
    } else {
      current.push(line);
    }
  }
  if (current.some((line) => line.length > 0)) {
    records.push(current);
  }
  return records;
}

function createEmptyMetrics() {
  return {
    linesHit: 0,
    linesFound: 0,
    branchesHit: 0,
    branchesFound: 0,
    funcsHit: 0,
    funcsFound: 0
  };
}

function applyUncoveredLine(line, uncoveredLines) {
  const comma = line.indexOf(",");
  if (comma < 0) return;
  const lineNo = Number(line.slice(0, comma));
  const hitCount = Number(line.slice(comma + 1));
  if (hitCount === 0 && Number.isInteger(lineNo) && lineNo > 0) {
    uncoveredLines.push(lineNo);
  }
}

function applyRecordLine(line, metrics, uncoveredLines) {
  if (line.startsWith("DA:")) {
    applyUncoveredLine(line.slice(3), uncoveredLines);
    return;
  }
  const colon = line.indexOf(":");
  if (colon <= 0) return;
  const field = COUNTER_FIELDS[line.slice(0, colon)];
  if (!field) return;
  metrics[field] = Number(line.slice(colon + 1)) || 0;
}

function attachPercentages(metrics) {
  return Object.assign({}, metrics, {
    linePct: roundPercent(calcPercent(metrics.linesHit, metrics.linesFound)),
    branchPct: roundPercent(calcPercent(metrics.branchesHit, metrics.branchesFound)),
    funcsPct: roundPercent(calcPercent(metrics.funcsHit, metrics.funcsFound))
  });
}

function parseLcovRecord(lines, rootDir) {
  const sfLine = lines.find((line) => line.startsWith("SF:"));
  if (!sfLine) return null;
  const file = normalizeCoveragePath(sfLine.slice(3), rootDir);
  if (!file) return null;
  const metrics = createEmptyMetrics();
  const uncoveredLines = [];
  for (const line of lines) {
    applyRecordLine(line, metrics, uncoveredLines);
  }
  return Object.assign(
    {
      file,
      category: classifyCoverageFile(file),
      uncoveredLines: Array.from(new Set(uncoveredLines)).sort((a, b) => a - b),
      uncoveredText: formatLineRanges(uncoveredLines)
    },
    attachPercentages(metrics)
  );
}

function parseLcov(lcovText, options = {}) {
  const rootDir = options.rootDir;
  const records = [];
  for (const lines of splitLcovRecords(lcovText)) {
    const parsed = parseLcovRecord(lines, rootDir);
    if (parsed) records.push(parsed);
  }
  return records.sort((a, b) => compareCodePoints(a.file, b.file));
}

function formatFilteredRecord(lines, rootDir) {
  const sfLine = lines.find((line) => line.startsWith("SF:"));
  if (!sfLine) return null;
  const file = normalizeCoveragePath(sfLine.slice(3), rootDir);
  if (classifyCoverageFile(file) === "excluded") return null;
  const rewritten = lines
    .filter((line) => line.length > 0)
    .map((line) => (line.startsWith("SF:") ? `SF:${file}` : line));
  rewritten.push("end_of_record");
  return rewritten.join("\n");
}

function filterLcov(lcovText, options = {}) {
  const kept = [];
  for (const lines of splitLcovRecords(lcovText)) {
    const formatted = formatFilteredRecord(lines, options.rootDir);
    if (formatted) kept.push(formatted);
  }
  return kept.length > 0 ? `${kept.join("\n")}\n` : "";
}

function validatePercent(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`Invalid threshold for ${label}: expected a number between 0 and 100`);
  }
  return value;
}

function cloneThresholds(base) {
  const copy = {};
  for (const category of CATEGORIES) {
    copy[category] = {
      total: Object.assign({}, base[category].total),
      file: Object.assign({}, base[category].file)
    };
  }
  return copy;
}

function parseThresholdOverride(spec) {
  const raw = String(spec || "").trim();
  const eq = raw.indexOf("=");
  if (eq <= 0) {
    throw new Error(`Invalid --min value "${raw}": expected <category>.<level>.<metric>=<percent>`);
  }
  const key = raw.slice(0, eq).trim();
  const valueStr = raw.slice(eq + 1).trim();
  const parts = key.split(".");
  if (parts.length !== 3) {
    throw new Error(`Invalid --min key "${key}": expected <category>.<level>.<metric>`);
  }
  const [category, level, metric] = parts;
  assertValidThresholdKey(category, level, metric, key);
  const value = valueStr === "" ? NaN : Number(valueStr);
  validatePercent(value, key);
  return { category, level, metric, value };
}

function assertValidThresholdKey(category, level, metric, key) {
  if (!CATEGORIES.includes(category)) {
    throw new Error(`Unknown threshold category "${category}" in "${key}"`);
  }
  if (level !== "total" && level !== "file") {
    throw new Error(`Unknown threshold level "${level}" in "${key}"`);
  }
  if (!METRICS.includes(metric)) {
    throw new Error(`Unknown threshold metric "${metric}" in "${key}"`);
  }
}

function mergeMetricMap(target, source, prefix) {
  if (!isPlainObject(source)) {
    throw new Error(`Threshold config for ${prefix} must be an object`);
  }
  for (const metric of Object.keys(source)) {
    if (!METRICS.includes(metric)) {
      throw new Error(`Unknown threshold metric "${metric}" in ${prefix}`);
    }
    target[metric] = validatePercent(source[metric], `${prefix}.${metric}`);
  }
}

function mergeCategoryThresholds(target, source, category) {
  if (!isPlainObject(source)) {
    throw new Error(`Threshold config for ${category} must be an object`);
  }
  for (const level of Object.keys(source)) {
    if (level !== "total" && level !== "file") {
      throw new Error(`Unknown threshold level "${level}" in ${category}`);
    }
    mergeMetricMap(target[level], source[level], `${category}.${level}`);
  }
}

function mergeThresholds(base, overrides) {
  if (!isPlainObject(overrides)) {
    throw new Error("Threshold config must be a JSON object");
  }
  const merged = cloneThresholds(base);
  for (const category of Object.keys(overrides)) {
    if (!CATEGORIES.includes(category)) {
      throw new Error(`Unknown threshold category "${category}"`);
    }
    mergeCategoryThresholds(merged[category], overrides[category], category);
  }
  return merged;
}

function loadThresholdsConfig(configPath, base = DEFAULT_THRESHOLDS) {
  let raw;
  try {
    raw = fs.readFileSync(configPath, "utf8");
  } catch (error) {
    throw new Error(`Unable to read threshold config ${configPath}: ${error.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in threshold config ${configPath}: ${error.message}`);
  }
  return mergeThresholds(base, parsed);
}

function aggregateMetrics(files) {
  const totals = createEmptyMetrics();
  for (const record of files) {
    totals.linesHit += record.linesHit;
    totals.linesFound += record.linesFound;
    totals.branchesHit += record.branchesHit;
    totals.branchesFound += record.branchesFound;
    totals.funcsHit += record.funcsHit;
    totals.funcsFound += record.funcsFound;
  }
  return attachPercentages(totals);
}

function checkMetricThresholds(scope, category, target, metrics, limits, failures) {
  for (const metric of METRICS) {
    const pctField = METRIC_FIELDS[metric].pct;
    const actual = metrics[pctField];
    const expected = limits[metric];
    if (actual < expected) {
      failures.push({
        scope,
        category,
        target,
        metric,
        actual,
        expected,
        message: `${target}: ${metric} ${formatPct(actual)} < ${formatPct(expected)}`
      });
    }
  }
}

function evaluateCategory(category, files, limits, failures) {
  const total = aggregateMetrics(files);
  if (files.length === 0) {
    const target = `${category} (total)`;
    failures.push({
      scope: "total",
      category,
      target,
      metric: "files",
      actual: 0,
      expected: 1,
      message: `No coverage records found for ${category}`
    });
    return { files, total };
  }
  checkMetricThresholds("total", category, `${category} (total)`, total, limits.total, failures);
  for (const fileRecord of files) {
    checkMetricThresholds("file", category, fileRecord.file, fileRecord, limits.file, failures);
  }
  return { files, total };
}

function evaluateCoverage(records, thresholds = DEFAULT_THRESHOLDS) {
  const runtimeFiles = [];
  const scriptsFiles = [];
  let excludedCount = 0;
  for (const record of records) {
    if (record.category === "runtime") runtimeFiles.push(record);
    else if (record.category === "scripts") scriptsFiles.push(record);
    else excludedCount += 1;
  }
  const failures = [];
  const runtime = evaluateCategory("runtime", runtimeFiles, thresholds.runtime, failures);
  const scripts = evaluateCategory("scripts", scriptsFiles, thresholds.scripts, failures);
  const overall = aggregateMetrics(runtimeFiles.concat(scriptsFiles));
  return {
    ok: failures.length === 0,
    categories: { runtime, scripts },
    overall,
    excludedCount,
    thresholds,
    failures
  };
}

function nextReportState(line, inReport) {
  if (line.includes("start of coverage report")) return { inReport: true, skip: true };
  if (line.includes("end of coverage report")) return { inReport: false, skip: true };
  return { inReport, skip: inReport };
}

function stripRawCoverageReport(outputText) {
  const lines = String(outputText || "").split(/\r?\n/);
  const kept = [];
  let inReport = false;
  for (const line of lines) {
    const next = nextReportState(line, inReport);
    inReport = next.inReport;
    if (!next.skip) kept.push(line);
  }
  return kept.join("\n");
}

function formatLimitsSummary(limits) {
  return `${formatPct(limits.lines)} / ${formatPct(limits.branches)} / ${formatPct(limits.functions)}`;
}

function formatConsoleCategory(category, section, limits) {
  const title = `${CATEGORY_LABELS[category]} [min total: ${formatLimitsSummary(limits.total)}, min file: ${formatLimitsSummary(limits.file)}]`;
  const width = Math.max(18, ...section.files.map((item) => item.file.length));
  const header = `${"file".padEnd(width)} | line %  | branch % | funcs % | uncovered lines`;
  const separator = "-".repeat(header.length);
  const rows = section.files.map((item) =>
    `${item.file.padEnd(width)} | ${item.linePct.toFixed(2).padStart(7)} | ${item.branchPct.toFixed(2).padStart(8)} | ${item.funcsPct.toFixed(2).padStart(7)} | ${item.uncoveredText}`
  );
  const totalRow = `${"total".padEnd(width)} | ${section.total.linePct.toFixed(2).padStart(7)} | ${section.total.branchPct.toFixed(2).padStart(8)} | ${section.total.funcsPct.toFixed(2).padStart(7)} |`;
  return [title, separator, header, separator, ...rows, separator, totalRow, separator].join("\n");
}

function formatConsoleReport(evaluation) {
  const sections = [
    formatConsoleCategory("runtime", evaluation.categories.runtime, evaluation.thresholds.runtime),
    formatConsoleCategory("scripts", evaluation.categories.scripts, evaluation.thresholds.scripts),
    `Filtered overall (runtime + scripts): ${formatPct(evaluation.overall.linePct)} line / ${formatPct(evaluation.overall.branchPct)} branch / ${formatPct(evaluation.overall.funcsPct)} funcs (excluded ${evaluation.excludedCount} non-production/test file(s))`
  ];
  if (evaluation.ok) {
    sections.push("Coverage gate PASSED.");
    return sections.join("\n\n");
  }
  const errorLines = evaluation.failures.map((failure) => `- ${failure.message}`);
  sections.push(`Coverage gate FAILED (${evaluation.failures.length} violation(s)):\n${errorLines.join("\n")}`);
  return sections.join("\n\n");
}

function formatMarkdownOverviewRow(category, section, limits) {
  const label = CATEGORY_LABELS[category];
  return `| ${label} | ${formatPct(section.total.linePct)} | ${formatPct(section.total.branchPct)} | ${formatPct(section.total.funcsPct)} | ${formatLimitsSummary(limits.total)} | ${formatLimitsSummary(limits.file)} |`;
}

function formatMarkdownCategoryTable(category, section) {
  const rows = section.files.map((item) => {
    const uncovered = item.uncoveredText ? `\`${item.uncoveredText}\`` : "";
    return `| \`${item.file}\` | ${item.linePct.toFixed(2)} | ${item.branchPct.toFixed(2)} | ${item.funcsPct.toFixed(2)} | ${uncovered} |`;
  });
  rows.push(`| **Gesamt** | **${section.total.linePct.toFixed(2)}** | **${section.total.branchPct.toFixed(2)}** | **${section.total.funcsPct.toFixed(2)}** | |`);
  return [
    `### ${CATEGORY_LABELS[category]}`,
    "",
    "| Datei | Line % | Branch % | Funcs % | Uncovered Lines |",
    "| --- | ---: | ---: | ---: | --- |",
    ...rows
  ].join("\n");
}

function formatMarkdownViolations(failures) {
  if (failures.length === 0) return "";
  const rows = failures.map((failure) =>
    `| \`${failure.target}\` | ${failure.metric} | ${failure.metric === "files" ? failure.actual : formatPct(failure.actual)} | ${failure.metric === "files" ? `>= ${failure.expected}` : `>= ${formatPct(failure.expected)}`} |`
  );
  return [
    "### Threshold Violations",
    "",
    "| Datei / Ziel | Metrik | Ist-Wert | Soll-Wert |",
    "| --- | --- | ---: | ---: |",
    ...rows
  ].join("\n");
}

function formatMarkdownSummary(evaluation) {
  const status = evaluation.ok ? "PASSED" : `FAILED (${evaluation.failures.length} violation(s))`;
  const parts = [
    "## Test Coverage (Node 20 — Filtered)",
    "",
    `**Gate:** ${status} | **Ausgeschlossen:** ${evaluation.excludedCount} Test-/Nicht-Ziel-Datei(en)`,
    "",
    "| Gruppe | Line % | Branch % | Funcs % | Soll Summe (L/B/F) | Soll Datei (L/B/F) |",
    "| --- | ---: | ---: | ---: | --- | --- |",
    formatMarkdownOverviewRow("runtime", evaluation.categories.runtime, evaluation.thresholds.runtime),
    formatMarkdownOverviewRow("scripts", evaluation.categories.scripts, evaluation.thresholds.scripts),
    `| **Gesamt (ohne Tests)** | **${formatPct(evaluation.overall.linePct)}** | **${formatPct(evaluation.overall.branchPct)}** | **${formatPct(evaluation.overall.funcsPct)}** | — | — |`,
    "",
    formatMarkdownCategoryTable("runtime", evaluation.categories.runtime),
    "",
    formatMarkdownCategoryTable("scripts", evaluation.categories.scripts)
  ];
  const violations = formatMarkdownViolations(evaluation.failures);
  if (violations) parts.push("", violations);
  return parts.join("\n");
}

module.exports = {
  RUNTIME_ROOT_FILES,
  CATEGORIES,
  METRICS,
  DEFAULT_THRESHOLDS,
  normalizeCoveragePath,
  classifyCoverageFile,
  roundPercent,
  calcPercent,
  formatLineRanges,
  parseLcov,
  filterLcov,
  validatePercent,
  cloneThresholds,
  parseThresholdOverride,
  mergeThresholds,
  loadThresholdsConfig,
  evaluateCoverage,
  stripRawCoverageReport,
  formatConsoleReport,
  formatMarkdownSummary
};
