"use strict";

const path = require("path");
const { packageExtension } = require("./lib/packager");

const VALUE_FLAGS = {
  "--out-dir": { key: "outDir", resolvePath: true },
  "--root": { key: "rootDir", resolvePath: true },
  "--tag": { key: "tag", resolvePath: false },
  "--version": { key: "version", resolvePath: false }
};

function readFlagValue(args, index, flag) {
  if (index + 1 >= args.length) throw new Error(`Missing value for ${flag}`);
  return args[index + 1];
}

function applyArg(options, argv, index) {
  const arg = argv[index];
  if (arg === "--no-unpacked") {
    options.writeUnpacked = false;
    return index;
  }
  const spec = VALUE_FLAGS[arg];
  if (!spec) throw new Error(`Unknown argument: ${arg}`);
  const rawValue = readFlagValue(argv, index, arg);
  options[spec.key] = spec.resolvePath ? path.resolve(rawValue) : rawValue;
  return index + 1;
}

function parseArgs(argv) {
  const options = {
    rootDir: path.resolve(__dirname, ".."),
    outDir: undefined,
    tag: undefined,
    version: undefined,
    writeUnpacked: true
  };
  for (let i = 0; i < argv.length; i += 1) {
    i = applyArg(options, argv, i);
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  const result = packageExtension(options);
  console.log(`Packaged v${result.version} (${result.files.length} files):`);
  for (const file of result.files) console.log(`  - ${file}`);
  console.log(`ZIP: ${result.zipPath} (${result.size} bytes)`);
  console.log(`SHA-256: ${result.sha256}`);
  if (result.checksumPath) console.log(`Checksum: ${result.checksumPath}`);
  if (result.unpackedDir) console.log(`Unpacked: ${result.unpackedDir}`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
