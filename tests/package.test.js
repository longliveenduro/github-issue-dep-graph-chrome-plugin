"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  validateChromeVersion,
  parseReleaseTag,
  validateManifestObject,
  validateManifestFile
} = require("../scripts/lib/manifest-validator");
const {
  createZipBuffer,
  listZipEntries,
  verifyZipBuffer
} = require("../scripts/lib/zip-writer");
const {
  collectRuntimeFiles,
  assertNoForbiddenFiles,
  sha256Hex,
  packageExtension
} = require("../scripts/lib/packager");

const REPO_ROOT = path.resolve(__dirname, "..");
const REPO_MANIFEST = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "manifest.json"), "utf8"));
const REPO_PACKAGE = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
const REPO_VERSION = REPO_MANIFEST.version;
const EXPECTED_ZIP_NAME = `github-issue-dep-graph-chrome-plugin-v${REPO_VERSION}.zip`;

const EXPECTED_RUNTIME_FILES = [
  "background.js",
  "content.js",
  "icons/icon128.png",
  "icons/icon16.png",
  "icons/icon32.png",
  "icons/icon48.png",
  "lib/github-api.js",
  "lib/github-graphql.js",
  "lib/graph-builder.js",
  "lib/graph-interaction.js",
  "lib/graph-layout.js",
  "lib/url-parser.js",
  "manifest.json",
  "popup.html",
  "popup.js"
];

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-dep-graph-pkg-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFixtureFile(rootDir, relPath, content) {
  const fullPath = path.join(rootDir, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
}

function buildMinimalFixture(rootDir, manifestOverrides = {}, pkgVersion = "1.2.3") {
  const manifest = Object.assign({
    manifest_version: 3,
    name: "Test Extension",
    version: "1.2.3",
    description: "Minimal manifest for packaging tests.",
    permissions: ["storage"],
    background: { service_worker: "background.js" },
    action: { default_popup: "popup.html", default_icon: { "16": "icons/icon16.png" } },
    content_scripts: [{ matches: ["https://github.com/*"], js: ["content.js"] }],
    icons: { "16": "icons/icon16.png" }
  }, manifestOverrides);
  writeFixtureFile(rootDir, "manifest.json", JSON.stringify(manifest, null, 2));
  writeFixtureFile(rootDir, "package.json", JSON.stringify({ name: "test-ext", version: pkgVersion }));
  writeFixtureFile(rootDir, "background.js", 'importScripts("lib/helper.js");\n');
  writeFixtureFile(rootDir, "lib/helper.js", "globalThis.Helper = {};\n");
  writeFixtureFile(rootDir, "content.js", "console.log('ok');\n");
  writeFixtureFile(rootDir, "popup.html", '<!doctype html><script src="popup.js"></script>');
  writeFixtureFile(rootDir, "popup.js", "console.log('popup');\n");
  writeFixtureFile(rootDir, "icons/icon16.png", Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
}

function runNodeScript(scriptRelPath, args) {
  return spawnSync(process.execPath, [path.join(REPO_ROOT, scriptRelPath), ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8"
  });
}

function listFilesRecursive(baseDir, currentDir = baseDir, results = []) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      listFilesRecursive(baseDir, fullPath, results);
    } else {
      results.push(path.relative(baseDir, fullPath).split(path.sep).join("/"));
    }
  }
  return results.sort();
}

test("validates repository manifest against package.json and runtime allowlist", () => {
  const runtimeFiles = collectRuntimeFiles(REPO_ROOT);
  assert.deepEqual(runtimeFiles, EXPECTED_RUNTIME_FILES);
  assertNoForbiddenFiles(runtimeFiles);

  const result = validateManifestFile(REPO_ROOT, { allowedFiles: runtimeFiles });
  assert.equal(result.ok, true, result.errors.join("; "));
  assert.equal(validateChromeVersion(REPO_VERSION).ok, true);
  assert.equal(result.version, REPO_VERSION);
  assert.equal(result.version, REPO_PACKAGE.version);
  assert.deepEqual(result.iconFiles, [
    "icons/icon128.png",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/icon48.png"
  ]);
  assert.equal(result.referencedFiles.includes("lib/github-api.js"), true);
  assert.equal(result.referencedFiles.includes("popup.js"), true);
});

test("validates Chrome MV3 version formats and release tags", () => {
  for (const valid of ["1", "1.5.1", "2.0.0.65535", "0.1"]) {
    assert.equal(validateChromeVersion(valid).ok, true, valid);
  }
  for (const invalid of ["", "0.0.0", "1.0.beta", "1.01", "1.65536", "1.2.3.4.5", 1.5]) {
    assert.equal(validateChromeVersion(invalid).ok, false, String(invalid));
  }
  assert.equal(parseReleaseTag("v1.5.1"), "1.5.1");
  assert.equal(parseReleaseTag("1.5.1"), null);
  assert.equal(parseReleaseTag("v1.01"), null);
  assert.equal(parseReleaseTag("v1.2.beta"), null);
});

test("rejects invalid manifest_version, empty metadata, and version/tag mismatches", () => {
  const bad = validateManifestObject({
    manifest_version: "3",
    name: "   ",
    version: "1.0.beta",
    description: ""
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length >= 4, true);

  const mv2 = validateManifestObject({ manifest_version: 2, name: "X", version: "1.0", description: "Y" });
  assert.equal(mv2.ok, false);

  const mismatch = validateManifestObject(
    { manifest_version: 3, name: "X", version: "1.5.1", description: "Y" },
    { expectedVersion: "1.5.0", expectedTag: "v1.5.2" }
  );
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.errors.length, 2);

  const okTag = validateManifestObject(
    { manifest_version: 3, name: "X", version: "1.5.1", description: "Y" },
    { expectedVersion: "1.5.1", expectedTag: "v1.5.1" }
  );
  assert.equal(okTag.ok, true);
});

test("rejects missing files, SVG icons, traversal paths, external popup scripts, and allowlist gaps", (t) => {
  const rootDir = makeTempDir(t);
  buildMinimalFixture(rootDir, {
    icons: { "16": "icons/icon.svg" },
    action: { default_popup: "popup.html", default_icon: { "16": "icons/missing.png" } },
    content_scripts: [{ matches: ["https://github.com/*"], js: ["../evil.js"] }]
  });
  writeFixtureFile(rootDir, "icons/icon.svg", "<svg/>");
  writeFixtureFile(rootDir, "background.js", 'importScripts("lib/missing.js");\n');
  writeFixtureFile(rootDir, "popup.html", '<script src="https://example.com/x.js"></script>');

  const result = validateManifestFile(rootDir, { allowedFiles: ["manifest.json"] });
  assert.equal(result.ok, false);
  const joined = result.errors.join("\n");
  assert.match(joined, /must not use SVG/);
  assert.match(joined, /icons\/missing\.png/);
  assert.match(joined, /safe relative path/);
  assert.match(joined, /lib\/missing\.js/);
  assert.match(joined, /external script/);
  assert.match(joined, /allowlist/);
});

test("rejects allowlist gaps for valid existing runtime files", (t) => {
  const rootDir = makeTempDir(t);
  buildMinimalFixture(rootDir);
  const result = validateManifestFile(rootDir, {
    allowedFiles: ["manifest.json", "background.js", "content.js", "popup.html", "popup.js", "icons/icon16.png"]
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.join("\n"), /lib\/helper\.js/);
});

test("creates deterministic ZIP archives with STORE/DEFLATE and detects CRC corruption", () => {
  const compressible = Buffer.from("dependency-graph-".repeat(120), "utf8");
  const tiny = Buffer.from([1, 2, 3, 4]);
  const zipA = createZipBuffer([
    { name: "z.txt", data: compressible },
    { name: "a.bin", data: tiny }
  ]);
  const zipB = createZipBuffer([
    { name: "a.bin", data: tiny },
    { name: "z.txt", data: compressible }
  ]);
  assert.deepEqual(zipA, zipB);

  const listed = listZipEntries(zipA);
  assert.deepEqual(listed.map((entry) => entry.name), ["a.bin", "z.txt"]);
  assert.equal(listed[0].method, 0);
  assert.equal(listed[1].method, 8);

  const verified = verifyZipBuffer(zipA);
  assert.deepEqual(verified[0].data, tiny);
  assert.deepEqual(verified[1].data, compressible);

  const corrupted = Buffer.from(zipA);
  corrupted[30 + "a.bin".length] ^= 0xff;
  assert.throws(() => verifyZipBuffer(corrupted), /CRC-32 mismatch/);
});

test("packages repository deterministically without dev files or icon.svg and cleans stale unpacked files", (t) => {
  const outDirA = makeTempDir(t);
  const outDirB = makeTempDir(t);
  writeFixtureFile(outDirA, "unpacked/stale.txt", "remove-me");

  const first = packageExtension({ rootDir: REPO_ROOT, outDir: outDirA });
  const second = packageExtension({ rootDir: REPO_ROOT, outDir: outDirB });

  const zipBytesA = fs.readFileSync(first.zipPath);
  const zipBytesB = fs.readFileSync(second.zipPath);
  assert.equal(first.zipFileName, EXPECTED_ZIP_NAME);
  assert.deepEqual(zipBytesA, zipBytesB);
  assert.equal(first.sha256, second.sha256);
  assert.equal(first.sha256, sha256Hex(zipBytesA));

  const checksumLine = fs.readFileSync(first.checksumPath, "utf8").trim();
  assert.equal(checksumLine, `${first.sha256}  ${first.zipFileName}`);

  const entries = verifyZipBuffer(zipBytesA).map((entry) => entry.name);
  assert.deepEqual(entries, EXPECTED_RUNTIME_FILES);
  assert.equal(entries.includes("icons/icon.svg"), false);
  assert.equal(entries.includes("package.json"), false);
  assert.equal(entries.includes("README.md"), false);
  assert.equal(entries.includes("CHANGELOG.md"), false);

  const unpackedFiles = listFilesRecursive(first.unpackedDir);
  assert.deepEqual(unpackedFiles, EXPECTED_RUNTIME_FILES);
  assert.equal(fs.existsSync(path.join(first.unpackedDir, "stale.txt")), false);
});

test("manifest validation and packaging CLIs return expected exit codes and artifacts", (t) => {
  const outDir = makeTempDir(t);
  const okRun = runNodeScript("scripts/validate-manifest.js", []);
  assert.equal(okRun.status, 0, okRun.stderr);

  const okTag = runNodeScript("scripts/validate-manifest.js", ["--tag", `v${REPO_VERSION}`]);
  assert.equal(okTag.status, 0, okTag.stderr);

  const badTag = runNodeScript("scripts/validate-manifest.js", ["--tag", "v9.9.9"]);
  assert.equal(badTag.status, 1);
  assert.match(badTag.stderr, /does not match/);

  const pkgRun = runNodeScript("scripts/package-extension.js", ["--out-dir", outDir, "--no-unpacked"]);
  assert.equal(pkgRun.status, 0, pkgRun.stderr);
  assert.equal(fs.existsSync(path.join(outDir, EXPECTED_ZIP_NAME)), true);
  assert.equal(fs.existsSync(path.join(outDir, `${EXPECTED_ZIP_NAME}.sha256`)), true);
  assert.equal(fs.existsSync(path.join(outDir, "unpacked")), false);
});
