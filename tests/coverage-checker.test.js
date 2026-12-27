"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  DEFAULT_THRESHOLDS,
  calcPercent,
  classifyCoverageFile,
  evaluateCoverage,
  filterLcov,
  formatConsoleReport,
  formatLineRanges,
  formatMarkdownSummary,
  loadThresholdsConfig,
  mergeThresholds,
  normalizeCoveragePath,
  parseLcov,
  parseThresholdOverride,
  roundPercent,
  stripRawCoverageReport,
  validatePercent
} = require("../scripts/lib/coverage-checker");

const REPO_ROOT = path.resolve(__dirname, "..");
const CHECK_SCRIPT = path.join(REPO_ROOT, "scripts", "check-coverage.js");

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-dep-graph-cov-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(rootDir, relPath, content) {
  const fullPath = path.join(rootDir, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, "utf8");
  return fullPath;
}

function runChecker(args, extraEnv = {}) {
  const env = Object.assign({}, process.env);
  delete env.GITHUB_STEP_SUMMARY;
  Object.assign(env, extraEnv);
  return spawnSync(process.execPath, [CHECK_SCRIPT, ...args], {
    cwd: REPO_ROOT,
    env,
    encoding: "utf8"
  });
}

function makeRecord(file, category, counts) {
  const c = Object.assign(
    { linesHit: 100, linesFound: 100, branchesHit: 100, branchesFound: 100, funcsHit: 10, funcsFound: 10 },
    counts
  );
  return {
    file,
    category,
    linesHit: c.linesHit,
    linesFound: c.linesFound,
    branchesHit: c.branchesHit,
    branchesFound: c.branchesFound,
    funcsHit: c.funcsHit,
    funcsFound: c.funcsFound,
    linePct: roundPercent(calcPercent(c.linesHit, c.linesFound)),
    branchPct: roundPercent(calcPercent(c.branchesHit, c.branchesFound)),
    funcsPct: roundPercent(calcPercent(c.funcsHit, c.funcsFound)),
    uncoveredLines: c.uncoveredLines || [],
    uncoveredText: c.uncoveredText || ""
  };
}

function lcovBlock(file, counts = {}) {
  const c = Object.assign(
    { lf: 100, lh: 100, brf: 100, brh: 100, fnf: 10, fnh: 10, extra: [] },
    counts
  );
  return [
    "TN:",
    `SF:${file}`,
    `FNF:${c.fnf}`,
    `FNH:${c.fnh}`,
    `BRF:${c.brf}`,
    `BRH:${c.brh}`,
    ...c.extra,
    `LF:${c.lf}`,
    `LH:${c.lh}`,
    "end_of_record"
  ].join("\n");
}

function createFixtureRepo(rootDir, testBody) {
  writeFile(rootDir, "background.js", "module.exports = function greet(ok) { return ok ? 'hi' : 'bye'; };\n");
  writeFile(rootDir, "scripts/tool.js", "module.exports = function double(n) { return n === 0 ? 0 : n * 2; };\n");
  writeFile(rootDir, "tests/sample.test.js", testBody);
}

test("normalizeCoveragePath and classifyCoverageFile handle POSIX, Windows, and excluded paths", () => {
  assert.equal(normalizeCoveragePath(""), "");
  assert.equal(normalizeCoveragePath("./lib\\github-api.js"), "lib/github-api.js");
  assert.equal(normalizeCoveragePath("/repo/lib/url-parser.js", "/repo"), "lib/url-parser.js");
  assert.equal(normalizeCoveragePath("C:\\repo\\scripts\\tool.js", "C:\\repo"), "scripts/tool.js");
  assert.equal(normalizeCoveragePath("C:/other/a.js", "/repo"), "C:/other/a.js");

  assert.equal(classifyCoverageFile("background.js"), "runtime");
  assert.equal(classifyCoverageFile("content.js"), "runtime");
  assert.equal(classifyCoverageFile("popup.js"), "runtime");
  assert.equal(classifyCoverageFile("lib/github-api.js"), "runtime");
  assert.equal(classifyCoverageFile("scripts/check-coverage.js"), "scripts");
  assert.equal(classifyCoverageFile("scripts/lib/coverage-checker.js"), "scripts");

  for (const excluded of [
    "",
    "tests",
    "tests/url-parser.test.js",
    "node_modules/pkg/index.js",
    "../outside.js",
    "/abs/file.js",
    "C:/other/a.js",
    "lib/readme.md",
    "scripts/data.json",
    "README.md"
  ]) {
    assert.equal(classifyCoverageFile(excluded), "excluded", excluded);
  }
});

test("calcPercent and formatLineRanges handle empty, duplicate, unsorted, and contiguous inputs", () => {
  assert.equal(calcPercent(0, 0), 100);
  assert.equal(roundPercent(calcPercent(95, 100)), 95);
  assert.equal(formatLineRanges([]), "");
  assert.equal(formatLineRanges([7]), "7");
  assert.equal(formatLineRanges([10, 2, 4, 3, 2, 8, 9, 10, 15]), "2-4, 8-10, 15");
});

test("parseLcov and filterLcov normalize paths, parse DA lines, handle CRLF, and drop tests", () => {
  const sample = [
    "TN:",
    "SF:/repo/tests/sample.test.js",
    "LF:20",
    "LH:2",
    "end_of_record",
    "",
    "SF:",
    "LF:1",
    "LH:1",
    "end_of_record",
    "TN:",
    "LF:1",
    "LH:1",
    "end_of_record",
    "TN:",
    "SF:/repo/scripts/lib/tool.js",
    "",
    "FNF:0",
    "FNH:0",
    "BRF:0",
    "BRH:0",
    "DA:1,2",
    "DA:3,0",
    "DA:4,0",
    "DA:5",
    "DA:bad,0",
    "DA:0,0",
    "UNKNOWN:5",
    "no-colon-line",
    "LF:abc",
    "LH:0",
    "end_of_record",
    "TN:",
    "SF:./lib/a.js",
    "FNF:2",
    "FNH:2",
    "BRF:4",
    "BRH:3",
    "DA:9,0",
    "LF:10",
    "LH:9"
  ].join("\r\n");

  const parsed = parseLcov(sample, { rootDir: "/repo" });
  assert.deepEqual(parsed.map((item) => item.file), [
    "lib/a.js",
    "scripts/lib/tool.js",
    "tests/sample.test.js"
  ]);
  assert.equal(parsed[0].linePct, 90);
  assert.equal(parsed[0].branchPct, 75);
  assert.equal(parsed[0].uncoveredText, "9");
  assert.equal(parsed[1].linesFound, 0);
  assert.equal(parsed[1].linePct, 100);
  assert.equal(parsed[1].branchPct, 100);
  assert.equal(parsed[1].funcsPct, 100);
  assert.deepEqual(parsed[1].uncoveredLines, [3, 4]);
  assert.equal(parsed[1].uncoveredText, "3-4");

  const filtered = filterLcov(sample, { rootDir: "/repo" });
  assert.match(filtered, /SF:scripts\/lib\/tool\.js/);
  assert.match(filtered, /SF:lib\/a\.js/);
  assert.doesNotMatch(filtered, /tests\/sample\.test\.js/);
  assert.doesNotMatch(filtered, /\/repo\//);
  assert.equal(filtered.endsWith("end_of_record\n"), true);

  assert.equal(filterLcov("TN:\nSF:tests/only.test.js\nLF:1\nLH:1\nend_of_record\n"), "");
  assert.deepEqual(parseLcov(""), []);
});

test("threshold validation, override parsing, merging, and config loading reject invalid inputs", (t) => {
  assert.equal(validatePercent(0, "x"), 0);
  assert.equal(validatePercent(100, "x"), 100);
  assert.throws(() => validatePercent("90", "x"), /Invalid threshold/);
  assert.throws(() => validatePercent(NaN, "x"), /Invalid threshold/);
  assert.throws(() => validatePercent(-1, "x"), /Invalid threshold/);
  assert.throws(() => validatePercent(101, "x"), /Invalid threshold/);

  assert.deepEqual(parseThresholdOverride("runtime.file.branches=92.5"), {
    category: "runtime",
    level: "file",
    metric: "branches",
    value: 92.5
  });
  assert.throws(() => parseThresholdOverride(""), /Invalid --min value/);
  assert.throws(() => parseThresholdOverride("runtime.branches=90"), /Invalid --min key/);
  assert.throws(() => parseThresholdOverride("other.total.lines=90"), /Unknown threshold category/);
  assert.throws(() => parseThresholdOverride("runtime.dir.lines=90"), /Unknown threshold level/);
  assert.throws(() => parseThresholdOverride("runtime.total.stmts=90"), /Unknown threshold metric/);
  assert.throws(() => parseThresholdOverride("runtime.total.lines="), /Invalid threshold/);

  const merged = mergeThresholds(DEFAULT_THRESHOLDS, { runtime: { file: { branches: 90 } } });
  assert.equal(merged.runtime.file.branches, 90);
  assert.equal(DEFAULT_THRESHOLDS.runtime.file.branches, 93);

  assert.throws(() => mergeThresholds(DEFAULT_THRESHOLDS, []), /must be a JSON object/);
  assert.throws(() => mergeThresholds(DEFAULT_THRESHOLDS, { bad: {} }), /Unknown threshold category/);
  assert.throws(() => mergeThresholds(DEFAULT_THRESHOLDS, { runtime: 1 }), /must be an object/);
  assert.throws(() => mergeThresholds(DEFAULT_THRESHOLDS, { runtime: { bad: {} } }), /Unknown threshold level/);
  assert.throws(() => mergeThresholds(DEFAULT_THRESHOLDS, { runtime: { total: 1 } }), /must be an object/);
  assert.throws(() => mergeThresholds(DEFAULT_THRESHOLDS, { runtime: { total: { bad: 1 } } }), /Unknown threshold metric/);

  const dir = makeTempDir(t);
  assert.throws(() => loadThresholdsConfig(path.join(dir, "missing.json")), /Unable to read threshold config/);
  const badJson = writeFile(dir, "bad.json", "{nope");
  assert.throws(() => loadThresholdsConfig(badJson), /Invalid JSON in threshold config/);
  const goodJson = writeFile(dir, "good.json", JSON.stringify({ scripts: { total: { lines: 96 } } }));
  assert.equal(loadThresholdsConfig(goodJson).scripts.total.lines, 96);
});

test("evaluateCoverage enforces strict defaults, empty-category guard, rounding, and formats reports", () => {
  assert.deepEqual(DEFAULT_THRESHOLDS, {
    runtime: {
      total: { lines: 98, branches: 95, functions: 98 },
      file: { lines: 97, branches: 93, functions: 98 }
    },
    scripts: {
      total: { lines: 97, branches: 92, functions: 98 },
      file: { lines: 95, branches: 88, functions: 95 }
    }
  });

  const passingRecords = [
    makeRecord("lib/a.js", "runtime", { linesHit: 99, branchesHit: 96, uncoveredText: "12" }),
    makeRecord("scripts/s.js", "scripts", { linesHit: 98, branchesHit: 93 }),
    makeRecord("tests/t.test.js", "excluded", { linesHit: 1, linesFound: 100, branchesHit: 0, branchesFound: 50 })
  ];
  const passed = evaluateCoverage(passingRecords);
  assert.equal(passed.ok, true);
  assert.equal(passed.excludedCount, 1);
  assert.equal(passed.overall.linePct, 98.5);
  assert.equal(passed.overall.branchPct, 94.5);

  const consoleOk = formatConsoleReport(passed);
  assert.match(consoleOk, /Laufzeitmodule \(runtime\)/);
  assert.match(consoleOk, /Tooling-Skripte \(scripts\)/);
  assert.match(consoleOk, /excluded 1 non-production\/test file\(s\)/);
  assert.match(consoleOk, /Coverage gate PASSED\./);
  assert.match(formatMarkdownSummary(passed), /\*\*Gate:\*\* PASSED/);

  const boundaryPass = evaluateCoverage([
    makeRecord("lib/a.js", "runtime", { linesHit: 100000, linesFound: 100000, branchesHit: 94996, branchesFound: 100000 }),
    makeRecord("scripts/s.js", "scripts")
  ]);
  assert.equal(boundaryPass.ok, true);

  const boundaryFail = evaluateCoverage([
    makeRecord("lib/a.js", "runtime", { linesHit: 100000, linesFound: 100000, branchesHit: 94994, branchesFound: 100000 }),
    makeRecord("scripts/s.js", "scripts")
  ]);
  assert.equal(boundaryFail.ok, false);
  assert.equal(boundaryFail.failures.some((item) => item.scope === "total" && item.metric === "branches"), true);

  const fileOnlyFail = evaluateCoverage([
    makeRecord("lib/good.js", "runtime", { linesHit: 100, linesFound: 100, branchesHit: 100, branchesFound: 100 }),
    makeRecord("lib/weak.js", "runtime", { linesHit: 99, linesFound: 100, branchesHit: 92, branchesFound: 100 }),
    makeRecord("scripts/s.js", "scripts")
  ]);
  assert.equal(fileOnlyFail.ok, false);
  assert.deepEqual(fileOnlyFail.failures.map((item) => `${item.scope}:${item.target}:${item.metric}`), [
    "file:lib/weak.js:branches"
  ]);

  const emptyCategory = evaluateCoverage([makeRecord("lib/a.js", "runtime")]);
  assert.equal(emptyCategory.ok, false);
  assert.match(formatConsoleReport(emptyCategory), /No coverage records found for scripts/);
  const failMd = formatMarkdownSummary(emptyCategory);
  assert.match(failMd, /### Threshold Violations/);
  assert.match(failMd, /\| `scripts \(total\)` \| files \| 0 \| >= 1 \|/);

  assert.match(formatMarkdownSummary(fileOnlyFail), /\| `lib\/weak\.js` \| branches \| 92\.00% \| >= 93\.00% \|/);
});

test("stripRawCoverageReport removes Node coverage table while preserving test output", () => {
  assert.equal(stripRawCoverageReport(""), "");
  const raw = [
    "✔ sample test (1.0ms)",
    "ℹ start of coverage report",
    "ℹ tests/sample.test.js | 10.00 | 10.00 | 10.00 |",
    "ℹ end of coverage report",
    "ℹ pass 1"
  ].join("\n");
  assert.equal(stripRawCoverageReport(raw), "✔ sample test (1.0ms)\nℹ pass 1");
});

test("check-coverage CLI handles help, input mode, thresholds, overrides, summaries, and bad flags", (t) => {
  const dir = makeTempDir(t);
  assert.equal(runChecker(["--help"]).status, 0);
  assert.equal(runChecker(["-h"]).status, 0);
  assert.equal(runChecker(["--unknown"]).status, 1);
  assert.equal(runChecker(["--input"]).status, 1);
  assert.equal(runChecker(["--input", path.join(dir, "missing.lcov")]).status, 1);

  const rawPass = [
    lcovBlock("tests/ignored.test.js", { lf: 50, lh: 1, brf: 20, brh: 0 }),
    lcovBlock("lib/ok.js", { lf: 100, lh: 99, brf: 100, brh: 96, extra: ["DA:42,0"] }),
    lcovBlock("scripts/ok.js", { lf: 100, lh: 98, brf: 100, brh: 93 })
  ].join("\n");
  const passInput = writeFile(dir, "pass.lcov", rawPass);
  const filteredOut = path.join(dir, "out", "lcov.info");
  const summaryOut = path.join(dir, "out", "summary.md");

  const passRun = runChecker(["--input", passInput, "--lcov-out", filteredOut, "--summary-out", summaryOut]);
  assert.equal(passRun.status, 0, passRun.stderr);
  assert.match(passRun.stdout, /Coverage gate PASSED\./);
  assert.doesNotMatch(fs.readFileSync(filteredOut, "utf8"), /tests\/ignored\.test\.js/);
  assert.match(fs.readFileSync(summaryOut, "utf8"), /## Test Coverage \(Node 20 — Filtered\)/);

  const envSummary = path.join(dir, "env-summary.md");
  const envRun = runChecker(["--input", passInput, "--no-lcov-out"], { GITHUB_STEP_SUMMARY: envSummary });
  assert.equal(envRun.status, 0, envRun.stderr);
  assert.match(fs.readFileSync(envSummary, "utf8"), /\*\*Gate:\*\* PASSED/);

  const rawFail = [
    lcovBlock("lib/weak.js", { lf: 100, lh: 90, brf: 100, brh: 80 }),
    lcovBlock("scripts/ok.js", { lf: 100, lh: 98, brf: 100, brh: 93 })
  ].join("\n");
  const failInput = writeFile(dir, "fail.lcov", rawFail);
  const failOut = path.join(dir, "fail-out", "lcov.info");
  const failRun = runChecker(["--input", failInput, "--lcov-out", failOut]);
  assert.equal(failRun.status, 1);
  assert.match(failRun.stdout, /lib\/weak\.js: lines 90\.00% < 97\.00%/);
  assert.equal(fs.existsSync(failOut), true);

  const noGateRun = runChecker(["--input", failInput, "--no-gate"]);
  assert.equal(noGateRun.status, 0, noGateRun.stderr);
  assert.match(noGateRun.stdout, /Coverage gate FAILED/);

  const cfgPath = writeFile(dir, "cov.json", JSON.stringify({ runtime: { total: { lines: 85, branches: 75 }, file: { lines: 85, branches: 75 } } }));
  const cfgOk = runChecker(["--input", failInput, "--config", cfgPath]);
  assert.equal(cfgOk.status, 0, cfgOk.stderr);

  const cliOverrideFail = runChecker(["--input", failInput, "--config", cfgPath, "--min", "runtime.file.lines=95"]);
  assert.equal(cliOverrideFail.status, 1);
  assert.match(cliOverrideFail.stdout, /lib\/weak\.js: lines 90\.00% < 95\.00%/);
});

test("check-coverage CLI live run mode isolates coverage, filters lcov, and propagates failures", (t) => {
  const passRepo = makeTempDir(t);
  createFixtureRepo(
    passRepo,
    [
      "const test = require('node:test');",
      "const assert = require('node:assert/strict');",
      "const greet = require('../background');",
      "const double = require('../scripts/tool');",
      "test('all branches', () => {",
      "  assert.equal(greet(true), 'hi');",
      "  assert.equal(greet(false), 'bye');",
      "  assert.equal(double(0), 0);",
      "  assert.equal(double(3), 6);",
      "});"
    ].join("\n")
  );
  const livePass = runChecker(["--root", passRepo]);
  assert.equal(livePass.status, 0, livePass.stderr);
  assert.doesNotMatch(livePass.stdout, /start of coverage report/);
  const defaultLcov = path.join(passRepo, "coverage", "lcov.info");
  assert.equal(fs.existsSync(defaultLcov), true);
  const defaultLcovText = fs.readFileSync(defaultLcov, "utf8");
  assert.match(defaultLcovText, /SF:background\.js/);
  assert.match(defaultLcovText, /SF:scripts\/tool\.js/);
  assert.doesNotMatch(defaultLcovText, /tests\/sample\.test\.js/);

  const noOutRepo = makeTempDir(t);
  createFixtureRepo(
    noOutRepo,
    [
      "const test = require('node:test');",
      "const greet = require('../background');",
      "const double = require('../scripts/tool');",
      "test('explicit', () => { greet(true); greet(false); double(0); double(2); });"
    ].join("\n")
  );
  const noOutRun = runChecker(["--root", noOutRepo, "--no-lcov-out", "tests/sample.test.js"]);
  assert.equal(noOutRun.status, 0, noOutRun.stderr);
  assert.equal(fs.existsSync(path.join(noOutRepo, "coverage", "lcov.info")), false);

  const failRepo = makeTempDir(t);
  createFixtureRepo(
    failRepo,
    [
      "const test = require('node:test');",
      "const assert = require('node:assert/strict');",
      "test('boom', () => { assert.equal(1, 2); });"
    ].join("\n")
  );
  const failRun = runChecker(["--root", failRepo]);
  assert.equal(failRun.status, 1);
  assert.equal(fs.existsSync(path.join(failRepo, "coverage", "lcov.info")), true);

  const missingTestsDir = makeTempDir(t);
  assert.match(runChecker(["--root", missingTestsDir]).stderr, /Tests directory not found/);

  const emptyTestsDir = makeTempDir(t);
  fs.mkdirSync(path.join(emptyTestsDir, "tests"));
  assert.match(runChecker(["--root", emptyTestsDir]).stderr, /No test files/);
});
