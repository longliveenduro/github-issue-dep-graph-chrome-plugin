"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { validateManifestFile } = require("./manifest-validator");
const { compareCodePoints, createZipBuffer, verifyZipBuffer } = require("./zip-writer");

const ALLOWLIST_FILES = [
  "manifest.json",
  "background.js",
  "content.js",
  "popup.html",
  "popup.js"
];

const ALLOWLIST_DIRS = [
  { dir: "lib", extensions: [".js"] },
  { dir: "icons", extensions: [".png"] }
];

const FORBIDDEN_PREFIXES = ["node_modules/", "tests/", "scripts/", ".github/", ".git/", "dist/", "coverage/"];
const FORBIDDEN_FILES = new Set([
  "package.json",
  "package-lock.json",
  "eslint.config.mjs",
  "README.md",
  "CHANGELOG.md",
  ".gitignore"
]);
const FORBIDDEN_EXTENSIONS = new Set([".svg", ".md", ".map", ".zip", ".sha256"]);
const DEFAULT_PACKAGE_NAME = "github-issue-dep-graph-chrome-plugin";

function isRegularNonSymlink(filePath) {
  try {
    return fs.lstatSync(filePath).isFile();
  } catch (_) {
    return false;
  }
}

function isAllowedDirFile(entry, allowedExts) {
  if (!entry.isFile() || entry.name.startsWith(".") || entry.name.endsWith(".test.js")) {
    return false;
  }
  return allowedExts.has(path.posix.extname(entry.name).toLowerCase());
}

function collectDirectoryFiles(rootDir, spec, collected) {
  const dirPath = path.join(rootDir, spec.dir);
  if (!fs.existsSync(dirPath) || !fs.lstatSync(dirPath).isDirectory()) return;
  const allowedExts = new Set(spec.extensions);
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (isAllowedDirFile(entry, allowedExts)) {
      collected.push(`${spec.dir}/${entry.name}`);
    }
  }
}

function collectRuntimeFiles(rootDir) {
  const collected = [];
  for (const fileName of ALLOWLIST_FILES) {
    if (isRegularNonSymlink(path.join(rootDir, fileName))) collected.push(fileName);
  }
  for (const spec of ALLOWLIST_DIRS) {
    collectDirectoryFiles(rootDir, spec, collected);
  }
  return collected.sort(compareCodePoints);
}

function isForbiddenRuntimePath(relPath) {
  if (FORBIDDEN_FILES.has(relPath) || relPath.endsWith(".test.js")) return true;
  if (FORBIDDEN_PREFIXES.some((prefix) => relPath.startsWith(prefix))) return true;
  if (relPath.split("/").some((segment) => segment.startsWith("."))) return true;
  return FORBIDDEN_EXTENSIONS.has(path.posix.extname(relPath).toLowerCase());
}

function assertNoForbiddenFiles(files) {
  const forbidden = files.filter(isForbiddenRuntimePath);
  if (forbidden.length > 0) {
    throw new Error(`Forbidden files in runtime allowlist: ${forbidden.join(", ")}`);
  }
}

function copyRuntimeFile(rootDir, unpackedDir, relPath) {
  const segments = relPath.split("/");
  const source = path.join(rootDir, ...segments);
  const destination = path.join(unpackedDir, ...segments);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
}

function stageUnpackedFiles(rootDir, unpackedDir, runtimeFiles) {
  fs.rmSync(unpackedDir, { recursive: true, force: true });
  fs.mkdirSync(unpackedDir, { recursive: true });
  for (const relPath of runtimeFiles) {
    copyRuntimeFile(rootDir, unpackedDir, relPath);
  }
}

function readZipEntries(rootDir, runtimeFiles) {
  return runtimeFiles.map((relPath) => ({
    name: relPath,
    data: fs.readFileSync(path.join(rootDir, ...relPath.split("/")))
  }));
}

function sha256Hex(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function sanitizePackageName(name) {
  if (typeof name !== "string") return DEFAULT_PACKAGE_NAME;
  const cleaned = name.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned : DEFAULT_PACKAGE_NAME;
}

function resolvePackageName(rootDir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
    return sanitizePackageName(pkg && pkg.name);
  } catch (_) {
    return DEFAULT_PACKAGE_NAME;
  }
}

function assertVerifiedEntriesMatch(verified, runtimeFiles) {
  const actualNames = verified.map((entry) => entry.name);
  if (actualNames.length !== runtimeFiles.length) {
    throw new Error(`ZIP entry count mismatch: expected ${runtimeFiles.length}, got ${actualNames.length}`);
  }
  const mismatch = actualNames.some((name, index) => name !== runtimeFiles[index]);
  if (mismatch) {
    throw new Error("ZIP contents do not match the expected runtime file list");
  }
}

function writeChecksumFile(outDir, zipFileName, sha256) {
  const checksumPath = path.join(outDir, `${zipFileName}.sha256`);
  fs.writeFileSync(checksumPath, `${sha256}  ${zipFileName}\n`, "utf8");
  return checksumPath;
}

function validateBeforePackaging(rootDir, runtimeFiles) {
  const validation = validateManifestFile(rootDir, { allowedFiles: runtimeFiles });
  if (!validation.ok) {
    throw new Error(`Manifest validation failed:\n- ${validation.errors.join("\n- ")}`);
  }
  return validation;
}

function buildArchiveArtifact(rootDir, outDir, runtimeFiles, version, writeChecksum) {
  const zipBuffer = createZipBuffer(readZipEntries(rootDir, runtimeFiles));
  assertVerifiedEntriesMatch(verifyZipBuffer(zipBuffer), runtimeFiles);
  const zipFileName = `${resolvePackageName(rootDir)}-v${version}.zip`;
  const zipPath = path.join(outDir, zipFileName);
  fs.writeFileSync(zipPath, zipBuffer);
  const sha256 = sha256Hex(zipBuffer);
  const checksumPath = writeChecksum ? writeChecksumFile(outDir, zipFileName, sha256) : null;
  return { zipPath, zipFileName, size: zipBuffer.length, sha256, checksumPath };
}

function resolveUnpackedDir(rootDir, outDir, runtimeFiles, writeUnpacked) {
  if (!writeUnpacked) return null;
  const unpackedDir = path.join(outDir, "unpacked");
  stageUnpackedFiles(rootDir, unpackedDir, runtimeFiles);
  return unpackedDir;
}

function packageExtension(options = {}) {
  const rootDir = path.resolve(options.rootDir || path.join(__dirname, "..", ".."));
  const outDir = path.resolve(options.outDir || path.join(rootDir, "dist"));
  const runtimeFiles = collectRuntimeFiles(rootDir);
  assertNoForbiddenFiles(runtimeFiles);
  const validation = validateBeforePackaging(rootDir, runtimeFiles);
  fs.mkdirSync(outDir, { recursive: true });
  const unpackedDir = resolveUnpackedDir(rootDir, outDir, runtimeFiles, options.writeUnpacked !== false);
  const artifact = buildArchiveArtifact(rootDir, outDir, runtimeFiles, validation.version, options.writeChecksum !== false);
  return Object.assign({ version: validation.version, files: runtimeFiles, unpackedDir }, artifact);
}

module.exports = {
  ALLOWLIST_FILES,
  ALLOWLIST_DIRS,
  DEFAULT_PACKAGE_NAME,
  collectRuntimeFiles,
  assertNoForbiddenFiles,
  sha256Hex,
  packageExtension
};
