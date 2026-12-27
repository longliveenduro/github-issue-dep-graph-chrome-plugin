"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  DEFAULT_THRESHOLDS,
  cloneThresholds,
  evaluateCoverage,
  filterLcov,
  formatConsoleReport,
  formatMarkdownSummary,
  loadThresholdsConfig,
  parseLcov,
  parseThresholdOverride,
  stripRawCoverageReport
} = require("./lib/coverage-checker");

const USAGE_TEXT = [
  "Usage: node scripts/check-coverage.js [options] [test-files...]",
  "",
  "Options:",
  "  --root <dir>          Repository root directory (default: repo root)",
  "  --input <file>        Evaluate an existing LCOV file without running tests",
  "  --lcov-out <file>     Write filtered LCOV output (excluding tests/**)",
  "  --no-lcov-out         Skip writing filtered LCOV output",
  "  --summary-out <file>  Append Markdown summary (default: $GITHUB_STEP_SUMMARY)",
  "  --config <file>       JSON file overriding coverage thresholds",
  "  --min <key>=<pct>     Override threshold (e.g. runtime.file.branches=90)",
  "  --no-gate             Report coverage without failing on threshold violations",
  "  -h, --help            Show this help message"
].join("\n");

const VALUE_FLAGS = {
  "--root": "rootDir",
  "--input": "inputPath",
  "--lcov-out": "lcovOut",
  "--summary-out": "summaryOut",
  "--config": "configPath"
};

function readFlagValue(args, index, flag) {
  if (index + 1 >= args.length) {
    throw new Error(`Missing value for ${flag}`);
  }
  return args[index + 1];
}

function applyBooleanFlag(options, arg) {
  if (arg === "--no-lcov-out") {
    options.noLcovOut = true;
    return true;
  }
  if (arg === "--no-gate") {
    options.noGate = true;
    return true;
  }
  return false;
}

function applyFlag(options, args, index) {
  const arg = args[index];
  if (applyBooleanFlag(options, arg)) return index;
  if (arg === "--min") {
    options.minOverrides.push(readFlagValue(args, index, arg));
    return index + 1;
  }
  const field = VALUE_FLAGS[arg];
  if (field) {
    options[field] = readFlagValue(args, index, arg);
    return index + 1;
  }
  throw new Error(`Unknown argument: ${arg}`);
}

function parseArgs(argv) {
  const options = {
    rootDir: path.resolve(__dirname, ".."),
    inputPath: null,
    lcovOut: null,
    noLcovOut: false,
    summaryOut: null,
    configPath: null,
    minOverrides: [],
    noGate: false,
    help: false,
    testFiles: []
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      return options;
    }
    if (arg.startsWith("-")) {
      i = applyFlag(options, argv, i);
    } else {
      options.testFiles.push(arg);
    }
  }
  return options;
}

function resolveThresholds(options) {
  const base = options.configPath
    ? loadThresholdsConfig(path.resolve(options.configPath), DEFAULT_THRESHOLDS)
    : cloneThresholds(DEFAULT_THRESHOLDS);
  for (const spec of options.minOverrides) {
    const override = parseThresholdOverride(spec);
    base[override.category][override.level][override.metric] = override.value;
  }
  return base;
}

function resolveLcovOutputPath(options, rootDir) {
  if (options.noLcovOut) return null;
  if (options.lcovOut) return path.resolve(options.lcovOut);
  if (options.inputPath) return null;
  return path.join(rootDir, "coverage", "lcov.info");
}

function resolveSummaryOutputPath(options) {
  if (options.summaryOut) return path.resolve(options.summaryOut);
  const envPath = String(process.env.GITHUB_STEP_SUMMARY || "").trim();
  return envPath ? envPath : null;
}

function discoverTestFiles(rootDir) {
  const testsDir = path.join(rootDir, "tests");
  if (!fs.existsSync(testsDir) || !fs.lstatSync(testsDir).isDirectory()) {
    throw new Error(`Tests directory not found: ${testsDir}`);
  }
  const files = fs
    .readdirSync(testsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.js"))
    .map((entry) => path.join("tests", entry.name))
    .sort();
  if (files.length === 0) {
    throw new Error(`No test files (*.test.js) found in ${testsDir}`);
  }
  return files;
}

function writeTextFile(filePath, content, append) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (append) {
    fs.appendFileSync(filePath, content, "utf8");
  } else {
    fs.writeFileSync(filePath, content, "utf8");
  }
}

function processLcovContent(rawLcov, rootDir, thresholds, outputs, options) {
  if (outputs.lcovOut) {
    writeTextFile(outputs.lcovOut, filterLcov(rawLcov, { rootDir }), false);
  }
  const records = parseLcov(rawLcov, { rootDir });
  const evaluation = evaluateCoverage(records, thresholds);
  console.log(formatConsoleReport(evaluation));
  if (outputs.summaryOut) {
    writeTextFile(outputs.summaryOut, `${formatMarkdownSummary(evaluation)}\n`, true);
  }
  if (!options.noGate && !evaluation.ok) return 1;
  return 0;
}

function createCleanCoverageEnv() {
  const env = Object.assign({}, process.env);
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_V8_COVERAGE;
  return env;
}

function runCoverageSuite(rootDir, rawLcovPath, testFiles) {
  const args = [
    "--test",
    "--experimental-test-coverage",
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    "--test-reporter=lcov",
    `--test-reporter-destination=${rawLcovPath}`,
    ...testFiles
  ];
  const result = spawnSync(process.execPath, args, {
    cwd: rootDir,
    env: createCleanCoverageEnv(),
    encoding: "utf8"
  });
  if (result.stdout) process.stdout.write(stripRawCoverageReport(result.stdout));
  if (result.stderr) process.stderr.write(result.stderr);
  return result;
}

function getFailureExitCode(runResult) {
  if (runResult.error || runResult.status !== 0) {
    return runResult.status || 1;
  }
  return 0;
}

function finalizeRunResult(runResult, rawLcovPath, ctx) {
  const failureCode = getFailureExitCode(runResult);
  if (!fs.existsSync(rawLcovPath)) {
    if (failureCode !== 0) return failureCode;
    throw new Error("Coverage runner did not produce an LCOV report");
  }
  const rawLcov = fs.readFileSync(rawLcovPath, "utf8");
  const gateExit = processLcovContent(rawLcov, ctx.rootDir, ctx.thresholds, ctx.outputs, ctx.options);
  return failureCode !== 0 ? failureCode : gateExit;
}

function executeRunMode(options, rootDir, thresholds, outputs) {
  const testFiles = options.testFiles.length > 0 ? options.testFiles : discoverTestFiles(rootDir);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-dep-graph-cov-"));
  const rawLcovPath = path.join(tempDir, "raw.lcov");
  try {
    const runResult = runCoverageSuite(rootDir, rawLcovPath, testFiles);
    return finalizeRunResult(runResult, rawLcovPath, { rootDir, thresholds, outputs, options });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function executeInputMode(options, rootDir, thresholds, outputs) {
  const inputFile = path.resolve(options.inputPath);
  const rawLcov = fs.readFileSync(inputFile, "utf8");
  return processLcovContent(rawLcov, rootDir, thresholds, outputs, options);
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(USAGE_TEXT);
    return 0;
  }
  const rootDir = path.resolve(options.rootDir);
  const thresholds = resolveThresholds(options);
  const outputs = {
    lcovOut: resolveLcovOutputPath(options, rootDir),
    summaryOut: resolveSummaryOutputPath(options)
  };
  if (options.inputPath) {
    return executeInputMode(options, rootDir, thresholds, outputs);
  }
  return executeRunMode(options, rootDir, thresholds, outputs);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
