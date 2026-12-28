"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { parseReleaseTag, validateChromeVersion, validateManifestFile } = require("./manifest-validator");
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

const FORBIDDEN_PREFIXES = ["node_modules/", "tests/", "scripts/", ".github/", ".git/", "dist/", "coverage/", "test-results/"];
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

function resolveTagOverride(tag) {
  const parsed = parseReleaseTag(tag);
  if (!parsed) {
    throw new Error(`Invalid release tag "${String(tag)}" (expected [v]<major>[.<minor>[.<patch>[.<build>]]])`);
  }
  return parsed;
}

function resolveExplicitVersionOverride(version) {
  const check = validateChromeVersion(version);
  if (!check.ok) {
    throw new Error(`Invalid package version: ${check.error}`);
  }
  return version;
}

function assertSingleVersionOption(options) {
  if (options.tag !== undefined && options.version !== undefined) {
    throw new Error("Cannot specify both tag and version overrides");
  }
}

function resolveVersionOverride(options) {
  assertSingleVersionOption(options);
  if (options.tag !== undefined) return resolveTagOverride(options.tag);
  if (options.version !== undefined) return resolveExplicitVersionOverride(options.version);
  return null;
}

function buildManifestOverride(rootDir, versionOverride) {
  if (!versionOverride) return null;
  const manifestPath = path.join(rootDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const updated = Object.assign({}, manifest, { version: versionOverride });
  const content = Buffer.from(`${JSON.stringify(updated, null, 2)}\n`, "utf8");
  return new Map([["manifest.json", content]]);
}

function copyRuntimeFile(rootDir, unpackedDir, relPath, fileOverrides) {
  const segments = relPath.split("/");
  const source = path.join(rootDir, ...segments);
  const destination = path.join(unpackedDir, ...segments);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  if (fileOverrides && fileOverrides.has(relPath)) {
    fs.writeFileSync(destination, fileOverrides.get(relPath));
    return;
  }
  fs.copyFileSync(source, destination);
}

function stageUnpackedFiles(rootDir, unpackedDir, runtimeFiles, fileOverrides) {
  fs.rmSync(unpackedDir, { recursive: true, force: true });
  fs.mkdirSync(unpackedDir, { recursive: true });
  for (const relPath of runtimeFiles) {
    copyRuntimeFile(rootDir, unpackedDir, relPath, fileOverrides);
  }
}

function readRuntimeEntryData(rootDir, relPath, fileOverrides) {
  if (fileOverrides && fileOverrides.has(relPath)) {
    return fileOverrides.get(relPath);
  }
  return fs.readFileSync(path.join(rootDir, ...relPath.split("/")));
}

function readZipEntries(rootDir, runtimeFiles, fileOverrides) {
  return runtimeFiles.map((relPath) => ({
    name: relPath,
    data: readRuntimeEntryData(rootDir, relPath, fileOverrides)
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

function buildArchiveArtifact(rootDir, outDir, runtimeFiles, version, writeChecksum, fileOverrides) {
  const zipBuffer = createZipBuffer(readZipEntries(rootDir, runtimeFiles, fileOverrides));
  assertVerifiedEntriesMatch(verifyZipBuffer(zipBuffer), runtimeFiles);
  const zipFileName = `${resolvePackageName(rootDir)}-v${version}.zip`;
  const zipPath = path.join(outDir, zipFileName);
  fs.writeFileSync(zipPath, zipBuffer);
  const sha256 = sha256Hex(zipBuffer);
  const checksumPath = writeChecksum ? writeChecksumFile(outDir, zipFileName, sha256) : null;
  return { zipPath, zipFileName, size: zipBuffer.length, sha256, checksumPath };
}

function resolveUnpackedDir(rootDir, outDir, runtimeFiles, writeUnpacked, fileOverrides) {
  if (!writeUnpacked) return null;
  const unpackedDir = path.join(outDir, "unpacked");
  stageUnpackedFiles(rootDir, unpackedDir, runtimeFiles, fileOverrides);
  return unpackedDir;
}

function packageExtension(options = {}) {
  const rootDir = path.resolve(options.rootDir || path.join(__dirname, "..", ".."));
  const outDir = path.resolve(options.outDir || path.join(rootDir, "dist"));
  const versionOverride = resolveVersionOverride(options);
  const runtimeFiles = collectRuntimeFiles(rootDir);
  assertNoForbiddenFiles(runtimeFiles);
  const validation = validateBeforePackaging(rootDir, runtimeFiles);
  const effectiveVersion = versionOverride || validation.version;
  const fileOverrides = buildManifestOverride(rootDir, versionOverride);
  fs.mkdirSync(outDir, { recursive: true });
  const unpackedDir = resolveUnpackedDir(rootDir, outDir, runtimeFiles, options.writeUnpacked !== false, fileOverrides);
  const artifact = buildArchiveArtifact(rootDir, outDir, runtimeFiles, effectiveVersion, options.writeChecksum !== false, fileOverrides);
  return Object.assign({ version: effectiveVersion, files: runtimeFiles, unpackedDir }, artifact);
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
