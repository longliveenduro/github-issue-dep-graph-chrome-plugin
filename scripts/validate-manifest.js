"use strict";

const path = require("path");
const { validateManifestFile } = require("./lib/manifest-validator");
const { collectRuntimeFiles } = require("./lib/packager");

function readFlagValue(args, index, flag) {
  if (index + 1 >= args.length) throw new Error(`Missing value for ${flag}`);
  return args[index + 1];
}

function parseArgs(argv) {
  const options = { rootDir: path.resolve(__dirname, ".."), expectedTag: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--tag") {
      options.expectedTag = readFlagValue(argv, i, arg);
      i += 1;
    } else if (arg === "--root") {
      options.rootDir = path.resolve(readFlagValue(argv, i, arg));
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  const runtimeFiles = collectRuntimeFiles(options.rootDir);
  const result = validateManifestFile(options.rootDir, {
    expectedTag: options.expectedTag,
    allowedFiles: runtimeFiles
  });
  if (!result.ok) {
    console.error("Manifest validation failed:");
    for (const error of result.errors) console.error(`- ${error}`);
    return 1;
  }
  const tagNote = options.expectedTag ? `, tag ${options.expectedTag}` : "";
  console.log(`Manifest valid (v${result.version}${tagNote}, ${runtimeFiles.length} runtime files, ${result.iconFiles.length} icons).`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
