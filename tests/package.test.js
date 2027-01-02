"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  isSafeRelativePath,
  validateChromeVersion,
  parseReleaseTag,
  extractServiceWorkerImports,
  extractPopupScripts,
  validateManifestObject,
  validateManifestFile
} = require("../scripts/lib/manifest-validator");
const {
  compareCodePoints,
  createZipBuffer,
  listZipEntries,
  verifyZipBuffer
} = require("../scripts/lib/zip-writer");
const {
  DEFAULT_PACKAGE_NAME,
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
  "lib/graph-cache.js",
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
  assert.equal(parseReleaseTag("0.2.0"), "0.2.0");
  assert.equal(parseReleaseTag("1.5.1"), "1.5.1");
  assert.equal(parseReleaseTag("v0.2.0"), "0.2.0");
  assert.equal(parseReleaseTag("v1.5.1"), "1.5.1");
  assert.equal(parseReleaseTag("0.0.0"), null);
  assert.equal(parseReleaseTag("v0.0.0"), null);
  assert.equal(parseReleaseTag("v1.01"), null);
  assert.equal(parseReleaseTag("V0.2.0"), null);
  assert.equal(parseReleaseTag("v1.2.beta"), null);
  assert.equal(parseReleaseTag(null), null);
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

  const okBareTag = validateManifestObject(
    { manifest_version: 3, name: "X", version: "1.5.1", description: "Y" },
    { expectedVersion: "1.5.1", expectedTag: "1.5.1" }
  );
  assert.equal(okBareTag.ok, true);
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

  const okBareTag = runNodeScript("scripts/validate-manifest.js", ["--tag", REPO_VERSION]);
  assert.equal(okBareTag.status, 0, okBareTag.stderr);

  const badTag = runNodeScript("scripts/validate-manifest.js", ["--tag", "v9.9.9"]);
  assert.equal(badTag.status, 1);
  assert.match(badTag.stderr, /does not match/);

  const badBareTag = runNodeScript("scripts/validate-manifest.js", ["--tag", "9.9.9"]);
  assert.equal(badBareTag.status, 1);
  assert.match(badBareTag.stderr, /does not match/);

  const pkgRun = runNodeScript("scripts/package-extension.js", ["--out-dir", outDir, "--no-unpacked"]);
  assert.equal(pkgRun.status, 0, pkgRun.stderr);
  assert.equal(fs.existsSync(path.join(outDir, EXPECTED_ZIP_NAME)), true);
  assert.equal(fs.existsSync(path.join(outDir, `${EXPECTED_ZIP_NAME}.sha256`)), true);
  assert.equal(fs.existsSync(path.join(outDir, "unpacked")), false);
});

function mutateZip(baseZip, mutator) {
  const copy = Buffer.from(baseZip);
  mutator(copy);
  return copy;
}

function assertZipError(buffer, pattern) {
  assert.throws(() => verifyZipBuffer(buffer), pattern);
}

test("zip-writer validates entries, supports string data, and handles trailing EOCD comments", () => {
  assert.equal(compareCodePoints("a", "a"), 0);
  const textZip = createZipBuffer([{ name: "hi.txt", data: "plain text" }]);
  assert.equal(verifyZipBuffer(textZip)[0].data.toString("utf8"), "plain text");

  assert.throws(() => createZipBuffer("not-array"), /must be an array/);
  assert.throws(() => createZipBuffer([null]), /Invalid ZIP entry path/);
  assert.throws(() => createZipBuffer([{ name: "../bad.txt", data: "x" }]), /Invalid ZIP entry path/);
  assert.throws(
    () => createZipBuffer([{ name: "a.txt", data: "1" }, { name: "a.txt", data: "2" }]),
    /Duplicate ZIP entry path/
  );

  const baseZip = createZipBuffer([{ name: "a.bin", data: Buffer.from([1, 2, 3, 4]) }]);
  const withComment = Buffer.concat([baseZip, Buffer.from("note")]);
  assert.deepEqual(verifyZipBuffer(withComment)[0].data, Buffer.from([1, 2, 3, 4]));
});

test("zip-writer rejects truncated or corrupted EOCD, central directory, and local headers", () => {
  const baseZip = createZipBuffer([{ name: "a.bin", data: Buffer.from([1, 2, 3, 4]) }]);
  const centralOffset = 39;
  const eocdOffset = 90;

  assertZipError(Buffer.alloc(10), /too small/);
  assertZipError(Buffer.alloc(32), /end-of-central-directory record not found/);
  assertZipError(mutateZip(baseZip, (b) => b.writeUInt32LE(52, eocdOffset + 12)), /extends past EOCD/);
  assertZipError(mutateZip(baseZip, (b) => b.writeUInt32LE(20, eocdOffset + 12)), /Truncated ZIP central directory header/);
  assertZipError(mutateZip(baseZip, (b) => b.writeUInt32LE(0xdeadbeef, centralOffset)), /Invalid ZIP central directory signature/);
  assertZipError(mutateZip(baseZip, (b) => b.writeUInt16LE(10, centralOffset + 30)), /Truncated ZIP central directory entry/);
  assertZipError(mutateZip(baseZip, (b) => b.writeUInt16LE(0, eocdOffset + 10)), /Unexpected trailing bytes/);
  assertZipError(mutateZip(baseZip, (b) => b.writeUInt32LE(0xdeadbeef, 0)), /Invalid local file header/);
  assertZipError(mutateZip(baseZip, (b) => b.writeUInt32LE(20, centralOffset + 42)), /Invalid local file header/);
  assertZipError(mutateZip(baseZip, (b) => b.writeUInt32LE(100, centralOffset + 20)), /Truncated payload/);
  assertZipError(mutateZip(baseZip, (b) => {
    b[30] = "b".charCodeAt(0);
  }), /does not match central directory/);
  assertZipError(mutateZip(baseZip, (b) => b.writeUInt16LE(99, centralOffset + 10)), /Unsupported compression method/);
  assertZipError(mutateZip(baseZip, (b) => b.writeUInt32LE(99, centralOffset + 24)), /Size mismatch/);
});

test("manifest-validator checks safe paths and extracts imports and popup scripts", () => {
  const invalidPaths = ["", null, "/abs", "a\\b", "c:a", "a\0b", "a//b", "./a", "../a"];
  for (const relPath of invalidPaths) {
    assert.equal(isSafeRelativePath(relPath), false, String(relPath));
  }
  assert.equal(isSafeRelativePath("lib/ok.js"), true);

  const swSource = "// importScripts('ignored.js');\n/* importScripts(\"block.js\"); */\nimportScripts('a.js', \"b.js\");";
  assert.deepEqual(extractServiceWorkerImports(swSource), ["a.js", "b.js"]);
  assert.deepEqual(extractServiceWorkerImports(null), []);

  const html = "<!-- <script src=\"ignored.js\"></script> --><script src=\"a.js\"></script><script src='b.js'></script><script src=c.js></script>";
  assert.deepEqual(extractPopupScripts(html), ["a.js", "b.js", "c.js"]);
  assert.deepEqual(extractPopupScripts(null), []);
});

test("manifest-validator rejects malformed manifest objects and optional section errors", () => {
  assert.equal(validateManifestObject(null).ok, false);
  assert.equal(validateManifestObject([]).ok, false);

  const badTypes = validateManifestObject({
    manifest_version: 3,
    name: "X",
    version: 123,
    description: "Y",
    permissions: "storage",
    host_permissions: ["https://github.com/*", ""],
    icons: 42,
    background: "bad",
    action: "bad",
    content_scripts: [],
    web_accessible_resources: "bad"
  }, { expectedTag: "not-a-tag" });
  assert.equal(badTypes.ok, false);
  const badText = badTypes.errors.join("\n");
  assert.match(badText, /non-empty string/);
  assert.match(badText, /release tag/);
  assert.match(badText, /permissions must be an array/);
  assert.match(badText, /host_permissions entries/);
  assert.match(badText, /icons must be a string/);
  assert.match(badText, /content_scripts must be a non-empty array/);
  assert.match(badText, /web_accessible_resources must be an array/);

  const badEntries = validateManifestObject({
    manifest_version: 3,
    name: "X",
    version: "1.0",
    description: "Y",
    icons: {},
    action: { default_icon: { "0": "icons/icon16.png", small: "icons/icon.webp" } },
    background: {},
    content_scripts: ["bad", { matches: [], js: [""], css: ["styles.css", "../bad.css"] }],
    web_accessible_resources: [null, { resources: "bad" }, { resources: ["icons/*.png", "icons/icon16.png", "../bad.png"] }]
  });
  assert.equal(badEntries.ok, false);
  const entryText = badEntries.errors.join("\n");
  assert.match(entryText, /icons must not be empty/);
  assert.match(entryText, /size key "0"/);
  assert.match(entryText, /size key "small"/);
  assert.match(entryText, /raster icon format/);
  assert.match(entryText, /content_scripts\[0\] must be an object/);
  assert.match(entryText, /matches must be a non-empty array/);
  assert.match(entryText, /safe relative path/);
  assert.match(entryText, /web_accessible_resources\[0\]\.resources/);
  assert.match(entryText, /web_accessible_resources\[1\]\.resources/);

  const stringIconOk = validateManifestObject(
    { manifest_version: 3, name: "X", version: "1.0", description: "Y", icons: "icons/icon16.png" },
    { allowedFiles: new Set(["icons/icon16.png"]) }
  );
  assert.equal(stringIconOk.ok, true, stringIconOk.errors.join("; "));
});

test("manifest-validator handles missing/invalid JSON files and missing local script targets", (t) => {
  const emptyDir = makeTempDir(t);
  assert.match(validateManifestFile(emptyDir).errors[0], /unable to read manifest\.json/);

  writeFixtureFile(emptyDir, "manifest.json", "{not-json");
  assert.match(validateManifestFile(emptyDir).errors[0], /invalid JSON in manifest\.json/);

  const noPkgDir = makeTempDir(t);
  buildMinimalFixture(noPkgDir);
  fs.rmSync(path.join(noPkgDir, "package.json"));
  assert.equal(validateManifestFile(noPkgDir).ok, true);

  writeFixtureFile(noPkgDir, "package.json", "{bad");
  assert.match(validateManifestFile(noPkgDir).errors[0], /invalid JSON in package\.json/);

  writeFixtureFile(noPkgDir, "package.json", "[]");
  assert.equal(validateManifestFile(noPkgDir).ok, true);

  writeFixtureFile(noPkgDir, "package.json", JSON.stringify({ name: "x", version: "9.9.9" }));
  assert.equal(validateManifestFile(noPkgDir, { checkPackageVersion: false }).ok, true);
  assert.equal(validateManifestFile(noPkgDir, { expectedVersion: "1.2.3" }).ok, true);

  fs.rmSync(path.join(noPkgDir, "background.js"));
  writeFixtureFile(noPkgDir, "popup.html", '<script src="missing-popup.js"></script>');
  const missingScripts = validateManifestFile(noPkgDir, { checkPackageVersion: false });
  assert.equal(missingScripts.ok, false);
  assert.match(missingScripts.errors.join("\n"), /background\.js/);
  assert.match(missingScripts.errors.join("\n"), /missing-popup\.js/);
});

test("packager skips missing, symlink, dot, and test files and rejects forbidden paths", (t) => {
  const rootDir = makeTempDir(t);
  buildMinimalFixture(rootDir);
  fs.rmSync(path.join(rootDir, "background.js"));
  fs.rmSync(path.join(rootDir, "popup.js"));
  fs.symlinkSync(path.join(rootDir, "content.js"), path.join(rootDir, "popup.js"));
  writeFixtureFile(rootDir, "lib/.hidden.js", "// hidden");
  writeFixtureFile(rootDir, "lib/sample.test.js", "// test");
  fs.mkdirSync(path.join(rootDir, "lib", "nested"));
  fs.symlinkSync(path.join(rootDir, "content.js"), path.join(rootDir, "lib", "link.js"));
  fs.rmSync(path.join(rootDir, "icons"), { recursive: true, force: true });

  assert.deepEqual(collectRuntimeFiles(rootDir), [
    "content.js",
    "lib/helper.js",
    "manifest.json",
    "popup.html"
  ]);

  writeFixtureFile(rootDir, "icons", "regular-file-not-dir");
  assert.equal(collectRuntimeFiles(rootDir).includes("icons/icon16.png"), false);

  for (const forbidden of [
    "package.json",
    "lib/a.test.js",
    "tests/x.js",
    "lib/.env",
    "icons/icon.svg",
    "coverage/lcov.info",
    "test-results/e2e/failure.png",
    "test-results/e2e/failure-trace.zip",
    "test-results/e2e/failure-shadow-dom.html"
  ]) {
    assert.throws(() => assertNoForbiddenFiles([forbidden]), /Forbidden files/);
  }
});

test("packageExtension falls back to default package name, supports omitted flags, and rejects bad manifests", (t) => {
  const invalidDir = makeTempDir(t);
  writeFixtureFile(invalidDir, "manifest.json", JSON.stringify({ manifest_version: 2 }));
  assert.throws(() => packageExtension({ rootDir: invalidDir }), /Manifest validation failed/);

  const fixtures = [
    () => fs.rmSync(path.join(fixtureDir, "package.json")),
    () => writeFixtureFile(fixtureDir, "package.json", JSON.stringify({ version: "1.2.3" })),
    () => writeFixtureFile(fixtureDir, "package.json", JSON.stringify({ name: "!!!", version: "1.2.3" }))
  ];
  let fixtureDir;
  for (const prepare of fixtures) {
    fixtureDir = makeTempDir(t);
    buildMinimalFixture(fixtureDir);
    prepare();
    const res = packageExtension({ rootDir: fixtureDir, writeUnpacked: false, writeChecksum: false });
    assert.equal(res.zipFileName, `${DEFAULT_PACKAGE_NAME}-v1.2.3.zip`);
    assert.equal(res.unpackedDir, null);
    assert.equal(res.checksumPath, null);
    assert.equal(path.dirname(res.zipPath), path.join(fixtureDir, "dist"));
  }
});

test("packaging and manifest validator CLIs handle unpacked output, --root, and invalid flags", (t) => {
  const outDir = makeTempDir(t);
  const fixtureDir = makeTempDir(t);
  buildMinimalFixture(fixtureDir);

  const withUnpacked = runNodeScript("scripts/package-extension.js", ["--out-dir", outDir]);
  assert.equal(withUnpacked.status, 0, withUnpacked.stderr);
  assert.match(withUnpacked.stdout, /Unpacked:/);
  assert.equal(fs.existsSync(path.join(outDir, "unpacked", "manifest.json")), true);

  const pkgMissing = runNodeScript("scripts/package-extension.js", ["--out-dir"]);
  assert.equal(pkgMissing.status, 1);
  assert.match(pkgMissing.stderr, /Missing value for --out-dir/);

  const pkgUnknown = runNodeScript("scripts/package-extension.js", ["--unknown"]);
  assert.equal(pkgUnknown.status, 1);
  assert.match(pkgUnknown.stderr, /Unknown argument: --unknown/);

  const valRoot = runNodeScript("scripts/validate-manifest.js", ["--root", fixtureDir]);
  assert.equal(valRoot.status, 0, valRoot.stderr);

  const valTagMissing = runNodeScript("scripts/validate-manifest.js", ["--tag"]);
  assert.equal(valTagMissing.status, 1);
  assert.match(valTagMissing.stderr, /Missing value for --tag/);

  const valRootMissing = runNodeScript("scripts/validate-manifest.js", ["--root"]);
  assert.equal(valRootMissing.status, 1);
  assert.match(valRootMissing.stderr, /Missing value for --root/);

  const valUnknown = runNodeScript("scripts/validate-manifest.js", ["--unknown"]);
  assert.equal(valUnknown.status, 1);
  assert.match(valUnknown.stderr, /Unknown argument: --unknown/);
});

test("packageExtension injects version from bare tag, v-prefixed tag, or explicit version without modifying repo manifest", (t) => {
  const fixtureDir = makeTempDir(t);
  buildMinimalFixture(fixtureDir, { version: "0.0.1" }, "0.0.1");
  const originalManifest = fs.readFileSync(path.join(fixtureDir, "manifest.json"), "utf8");
  const cases = [
    { option: { tag: "0.2.0" }, expectedVersion: "0.2.0", expectedTag: "0.2.0" },
    { option: { tag: "v0.3.0" }, expectedVersion: "0.3.0", expectedTag: "v0.3.0" },
    { option: { version: "0.4.1" }, expectedVersion: "0.4.1", expectedTag: "0.4.1" }
  ];

  for (const item of cases) {
    const outDir = makeTempDir(t);
    const result = packageExtension(Object.assign({ rootDir: fixtureDir, outDir }, item.option));
    assert.equal(result.version, item.expectedVersion);
    assert.equal(result.zipFileName, `test-ext-v${item.expectedVersion}.zip`);

    const unpackedManifest = JSON.parse(fs.readFileSync(path.join(result.unpackedDir, "manifest.json"), "utf8"));
    assert.equal(unpackedManifest.version, item.expectedVersion);

    const zipManifestEntry = verifyZipBuffer(fs.readFileSync(result.zipPath)).find((entry) => entry.name === "manifest.json");
    assert.equal(JSON.parse(zipManifestEntry.data.toString("utf8")).version, item.expectedVersion);

    const unpackedValidation = validateManifestFile(result.unpackedDir, {
      expectedTag: item.expectedTag,
      allowedFiles: result.files
    });
    assert.equal(unpackedValidation.ok, true, unpackedValidation.errors.join("; "));
  }
  assert.equal(fs.readFileSync(path.join(fixtureDir, "manifest.json"), "utf8"), originalManifest);
});

test("packageExtension and CLI handle tag/version override errors and flags", (t) => {
  const fixtureDir = makeTempDir(t);
  const outDir = makeTempDir(t);
  buildMinimalFixture(fixtureDir, { version: "0.0.1" }, "0.0.1");

  assert.throws(
    () => packageExtension({ rootDir: fixtureDir, outDir, tag: "0.2.0", version: "0.2.0" }),
    /Cannot specify both tag and version overrides/
  );
  assert.throws(
    () => packageExtension({ rootDir: fixtureDir, outDir, tag: "invalid" }),
    /Invalid release tag/
  );
  assert.throws(
    () => packageExtension({ rootDir: fixtureDir, outDir, version: "v0.2.0" }),
    /Invalid package version/
  );

  const cliTag = runNodeScript("scripts/package-extension.js", ["--root", fixtureDir, "--out-dir", outDir, "--tag", "0.5.0"]);
  assert.equal(cliTag.status, 0, cliTag.stderr);
  assert.match(cliTag.stdout, /Packaged v0\.5\.0/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(outDir, "unpacked", "manifest.json"), "utf8")).version, "0.5.0");

  const cliVersion = runNodeScript("scripts/package-extension.js", ["--root", fixtureDir, "--out-dir", outDir, "--version", "0.6.0", "--no-unpacked"]);
  assert.equal(cliVersion.status, 0, cliVersion.stderr);
  assert.match(cliVersion.stdout, /Packaged v0\.6\.0/);

  const cliMissingTag = runNodeScript("scripts/package-extension.js", ["--tag"]);
  assert.equal(cliMissingTag.status, 1);
  assert.match(cliMissingTag.stderr, /Missing value for --tag/);

  const cliMissingVersion = runNodeScript("scripts/package-extension.js", ["--version"]);
  assert.equal(cliMissingVersion.status, 1);
  assert.match(cliMissingVersion.stderr, /Missing value for --version/);

  const cliConflict = runNodeScript("scripts/package-extension.js", ["--root", fixtureDir, "--out-dir", outDir, "--tag", "0.5.0", "--version", "0.6.0"]);
  assert.equal(cliConflict.status, 1);
  assert.match(cliConflict.stderr, /Cannot specify both tag and version overrides/);
});
