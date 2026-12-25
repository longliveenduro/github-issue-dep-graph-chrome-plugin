"use strict";

const path = require("path");
const { formatSummary, prepareRelease } = require("./lib/release-preparer");

const USAGE_TEXT = [
  "Usage: npm run release:prepare -- <patch|minor|major|X.Y.Z> [options]",
  "",
  "Options:",
  "  --dry-run             Preview changes and next steps without writing files",
  "  --allow-dirty         Allow running with uncommitted local changes",
  "  --date <YYYY-MM-DD>   Override release date in CHANGELOG.md (UTC)",
  "  --root <dir>          Run against a different repository root directory",
  "  -h, --help            Show this help message"
].join("\n");

function readFlagValue(args, index, flag) {
  if (index + 1 >= args.length) {
    throw new Error(`Missing value for ${flag}`);
  }
  return args[index + 1];
}

function setTarget(options, value) {
  if (options.target !== undefined) {
    throw new Error(`Unexpected extra argument: ${value}`);
  }
  options.target = value;
}

function applyFlag(options, args, index) {
  const arg = args[index];
  if (arg === "--allow-dirty") {
    options.allowDirty = true;
    return index;
  }
  if (arg === "--dry-run") {
    options.dryRun = true;
    return index;
  }
  if (arg === "--date") {
    options.date = readFlagValue(args, index, arg);
    return index + 1;
  }
  if (arg === "--root") {
    options.rootDir = path.resolve(readFlagValue(args, index, arg));
    return index + 1;
  }
  throw new Error(`Unknown argument: ${arg}`);
}

function isHelpFlag(arg) {
  return arg === "--help" || arg === "-h";
}

function parseArgs(argv) {
  const options = {
    rootDir: path.resolve(__dirname, ".."),
    allowDirty: false,
    dryRun: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (isHelpFlag(arg)) {
      options.help = true;
      return options;
    }
    if (arg.startsWith("-")) {
      i = applyFlag(options, argv, i);
    } else {
      setTarget(options, arg);
    }
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(USAGE_TEXT);
    return 0;
  }
  if (options.target === undefined) {
    throw new Error(`Missing target version.\n\n${USAGE_TEXT}`);
  }
  const result = prepareRelease(options);
  console.log(formatSummary(result));
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
