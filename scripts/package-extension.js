"use strict";

const path = require("path");
const { packageExtension } = require("./lib/packager");

function readFlagValue(args, index, flag) {
  if (index + 1 >= args.length) throw new Error(`Missing value for ${flag}`);
  return args[index + 1];
}

function parseArgs(argv) {
  const options = {
    rootDir: path.resolve(__dirname, ".."),
    outDir: undefined,
    writeUnpacked: true
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out-dir") {
      options.outDir = path.resolve(readFlagValue(argv, i, arg));
      i += 1;
    } else if (arg === "--no-unpacked") {
      options.writeUnpacked = false;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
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
