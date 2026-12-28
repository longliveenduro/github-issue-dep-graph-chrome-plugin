"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  BUMP_KEYWORDS,
  parseVersionSegments,
  compareVersions,
  bumpVersion,
  resolveTargetVersion
} = require("../scripts/lib/release-version");
const {
  CHANGELOG_HEADER,
  PLACEHOLDER_BODY,
  formatIsoDate,
  hasVersionEntry,
  classifyCommitSubject,
  formatCommitsAsSections,
  extractUnreleasedSection,
  updateChangelogContent
} = require("../scripts/lib/changelog-manager");
const {
  createDefaultGitClient,
  buildNextSteps,
  formatSummary,
  prepareRelease
} = require("../scripts/lib/release-preparer");

const REPO_ROOT = path.resolve(__dirname, "..");
const CLI_SCRIPT = path.join(REPO_ROOT, "scripts", "release-prepare.js");
const VALID_PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-dep-graph-rel-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(rootDir, relPath, content) {
  const fullPath = path.join(rootDir, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
}

function readText(rootDir, relPath) {
  return fs.readFileSync(path.join(rootDir, ...relPath.split("/")), "utf8");
}

function runGitIn(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function commitAll(cwd, message) {
  runGitIn(cwd, ["add", "."]);
  runGitIn(cwd, [
    "-c", "user.name=Test User",
    "-c", "user.email=test@example.com",
    "-c", "commit.gpgsign=false",
    "commit", "-m", message
  ]);
}

function writeOptionalFixtureFiles(rootDir, pkgVersion, options) {
  if (options.includeLock !== false) {
    writeFile(rootDir, "package-lock.json", `${JSON.stringify({
      name: "test-ext",
      version: pkgVersion,
      lockfileVersion: 3,
      packages: { "": { name: "test-ext", version: pkgVersion } }
    }, null, 2)}\n`);
  }
  if (options.changelog !== undefined) {
    writeFile(rootDir, "CHANGELOG.md", options.changelog);
  }
}

function resolveFixtureConfig(options) {
  const version = options.version || "1.2.3";
  return {
    version,
    pkgVersion: options.pkgVersion || version,
    checkCmd: options.checkCmd || "node -e \"process.exit(0)\"",
    packageCmd: options.packageCmd || "node -e \"process.exit(0)\""
  };
}

function buildExtensionFixture(rootDir, options = {}) {
  const cfg = resolveFixtureConfig(options);
  const manifest = {
    manifest_version: 3,
    name: "Test Extension",
    version: cfg.version,
    description: "Fixture for release preparation tests.",
    permissions: ["storage"],
    background: { service_worker: "background.js" },
    action: { default_popup: "popup.html", default_icon: { "16": "icons/icon16.png" } },
    content_scripts: [{ matches: ["https://github.com/*"], js: ["content.js"] }],
    icons: { "16": "icons/icon16.png" }
  };
  writeFile(rootDir, "manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
  writeFile(rootDir, "package.json", `${JSON.stringify({
    name: "test-ext",
    version: cfg.pkgVersion,
    scripts: { check: cfg.checkCmd, package: cfg.packageCmd }
  }, null, 2)}\n`);
  writeFile(rootDir, "background.js", "globalThis.BG = true;\n");
  writeFile(rootDir, "content.js", "console.log('content');\n");
  writeFile(rootDir, "popup.html", '<!doctype html><script src="popup.js"></script>\n');
  writeFile(rootDir, "popup.js", "console.log('popup');\n");
  writeFile(rootDir, "icons/icon16.png", VALID_PNG_BYTES);
  writeOptionalFixtureFiles(rootDir, cfg.pkgVersion, options);
}

function initGitFixture(rootDir, options) {
  buildExtensionFixture(rootDir, options);
  runGitIn(rootDir, ["init", "-b", "main"]);
  commitAll(rootDir, "chore: initial fixture");
}

function createFakeGitClient(overrides = {}) {
  return Object.assign({
    isGitRepo: () => true,
    getDirtyFiles: () => [],
    tagExists: () => false,
    getCurrentBranch: () => "main",
    getCommitsSinceLastTag: () => ["feat: add search", "fix: handle empty state"]
  }, overrides);
}

function createFakeRunner(calls, overrides = {}) {
  return Object.assign({
    validateManifest(tag) {
      calls.push(`validate:${tag}`);
    },
    runCheck() {
      calls.push("check");
    },
    runPackage() {
      calls.push("package");
    }
  }, overrides);
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI_SCRIPT, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8"
  });
}

function listDirEntries(dirPath) {
  return fs.readdirSync(dirPath).sort();
}

test("resolves patch, minor, major bumps and explicit Chrome MV3 versions", () => {
  assert.deepEqual(BUMP_KEYWORDS, ["patch", "minor", "major"]);
  assert.deepEqual(parseVersionSegments("1.5.1.2"), [1, 5, 1, 2]);
  assert.equal(compareVersions("1.5", "1.5.0"), 0);
  assert.equal(compareVersions("1.5.1", "1.5.2"), -1);
  assert.equal(compareVersions("2.0", "1.9.9"), 1);

  assert.equal(bumpVersion("1.5.1", "patch"), "1.5.2");
  assert.equal(bumpVersion("1.5.1", "minor"), "1.6.0");
  assert.equal(bumpVersion("1.5.1", "major"), "2.0.0");
  assert.equal(bumpVersion("1.5", "patch"), "1.5.1");
  assert.equal(bumpVersion("1.5.1.4", "minor"), "1.6.0");

  assert.deepEqual(resolveTargetVersion("1.5.1", "patch"), {
    currentVersion: "1.5.1",
    nextVersion: "1.5.2",
    tag: "1.5.2"
  });
  assert.deepEqual(resolveTargetVersion("1.5.1", "1.5.1.1"), {
    currentVersion: "1.5.1",
    nextVersion: "1.5.1.1",
    tag: "1.5.1.1"
  });
  assert.equal(resolveTargetVersion("1.5.1", "2.0").tag, "2.0");
});

test("rejects invalid Chrome MV3 versions, overflows, prefixes, equal versions, and downgrades", () => {
  const invalidTargets = ["", "0.0.0", "1.01", "1.2.beta", "v1.6.0", "1.65536", "1.2.3.4.5"];
  for (const bad of invalidTargets) {
    assert.throws(() => resolveTargetVersion("1.5.1", bad));
  }
  assert.throws(() => resolveTargetVersion("1.5.1", 123), /must be patch/);
  assert.throws(() => bumpVersion("1.5.1", "build"), /Unsupported bump type/);
  assert.throws(() => bumpVersion("1.5.65535", "patch"), /invalid/);
  assert.throws(() => resolveTargetVersion("1.5.1", "1.5.1"), /matches current/);
  assert.throws(() => resolveTargetVersion("1.5.1", "1.5.0"), /lower than current/);
});

test("validates ISO release dates and rejects impossible calendar dates", () => {
  assert.equal(formatIsoDate("2026-12-25"), "2026-12-25");
  assert.equal(formatIsoDate(new Date("2026-01-02T15:30:00Z")), "2026-01-02");
  assert.match(formatIsoDate(undefined), /^\d{4}-\d{2}-\d{2}$/);
  assert.throws(() => formatIsoDate("25.12.2026"), /YYYY-MM-DD/);
  assert.throws(() => formatIsoDate("2026-02-30"), /Invalid calendar date/);
  assert.throws(() => formatIsoDate("2026-13-01"), /Invalid calendar date/);
  assert.throws(() => formatIsoDate(new Date("invalid")), /invalid/);
  assert.throws(() => formatIsoDate(20261225), /must be/);
});

test("classifies Conventional Commits and groups changelog sections", () => {
  assert.equal(classifyCommitSubject("Merge pull request #10 from branch"), null);
  assert.equal(classifyCommitSubject("chore(release): prepare v1.5.1"), null);
  assert.equal(classifyCommitSubject("   "), null);
  assert.deepEqual(classifyCommitSubject("feat(ui): add jump search"), {
    section: "Added",
    text: "add jump search"
  });
  assert.deepEqual(classifyCommitSubject("fix!: drop legacy flag"), {
    section: "Fixed",
    text: "BREAKING: drop legacy flag"
  });
  assert.deepEqual(classifyCommitSubject("docs: update README"), {
    section: "Changed",
    text: "update README"
  });
  assert.deepEqual(classifyCommitSubject("plain summary"), {
    section: "Changed",
    text: "plain summary"
  });

  const empty = formatCommitsAsSections(["Merge branch main"]);
  assert.equal(empty.usedCommits, false);
  assert.equal(empty.body, PLACEHOLDER_BODY);

  const grouped = formatCommitsAsSections([
    "fix: handle null",
    "feat: add export",
    "feat: add export",
    "test: cover export"
  ]);
  assert.equal(grouped.usedCommits, true);
  assert.equal(grouped.body, [
    "### Added",
    "",
    "- add export",
    "",
    "### Changed",
    "",
    "- cover export",
    "",
    "### Fixed",
    "",
    "- handle null"
  ].join("\n"));
});

test("creates, promotes, updates, and guards CHANGELOG.md sections", () => {
  const createdWithPlaceholder = updateChangelogContent(null, {
    version: "1.0.0",
    date: "2026-12-25",
    commits: []
  });
  assert.equal(createdWithPlaceholder.created, true);
  assert.equal(createdWithPlaceholder.source, "placeholder");
  assert.equal(createdWithPlaceholder.content.startsWith(CHANGELOG_HEADER), true);
  assert.match(createdWithPlaceholder.content, /## \[1\.0\.0\] - 2026-12-25/);
  assert.match(createdWithPlaceholder.content, /_Describe release changes here\._/);

  const existing = [
    CHANGELOG_HEADER,
    "",
    "## [Unreleased]",
    "",
    "### Added",
    "",
    "- Ship release helper.",
    "",
    "## [1.5.1] - 2026-12-25",
    "",
    "### Fixed",
    "",
    "- Earlier fix."
  ].join("\n");
  const promoted = updateChangelogContent(existing, {
    version: "1.6.0",
    date: "2026-12-26",
    commits: ["feat: ignored because unreleased wins"]
  });
  assert.equal(promoted.created, false);
  assert.equal(promoted.source, "unreleased");
  assert.equal(extractUnreleasedSection(promoted.content).hasContent, false);
  assert.equal(hasVersionEntry(promoted.content, "1.6.0"), true);
  assert.match(promoted.content, /## \[1\.6\.0\] - 2026-12-26\n\n### Added\n\n- Ship release helper\./);
  assert.throws(() => updateChangelogContent(promoted.content, { version: "1.6.0", date: "2026-12-26" }), /already contains/);

  const withoutUnreleased = "# Changelog\n\n## [1.0.0] - 2026-01-01\n\n### Added\n\n- Initial.\n";
  const inserted = updateChangelogContent(withoutUnreleased, {
    version: "1.1.0",
    date: "2026-02-01",
    commits: ["feat: add graph"]
  });
  assert.equal(inserted.source, "commits");
  assert.match(inserted.content, /## \[Unreleased\]\n\n## \[1\.1\.0\] - 2026-02-01\n\n### Added\n\n- add graph\n\n## \[1\.0\.0\]/);
});

test("rejects version mismatch, dirty working tree, and existing local tags before writing", (t) => {
  const mismatchDir = makeTempDir(t);
  buildExtensionFixture(mismatchDir, { version: "1.2.3", pkgVersion: "1.2.4" });
  assert.throws(
    () => prepareRelease({ rootDir: mismatchDir, target: "patch", gitClient: createFakeGitClient(), commandRunner: createFakeRunner([]) }),
    /does not match/
  );

  const rootDir = makeTempDir(t);
  buildExtensionFixture(rootDir);
  const originalManifest = readText(rootDir, "manifest.json");
  assert.throws(
    () => prepareRelease({
      rootDir,
      target: "patch",
      gitClient: createFakeGitClient({ getDirtyFiles: () => [" M content.js"] }),
      commandRunner: createFakeRunner([])
    }),
    /--allow-dirty/
  );
  assert.throws(
    () => prepareRelease({
      rootDir,
      target: "patch",
      gitClient: createFakeGitClient({ tagExists: (tag) => tag === "1.2.4" }),
      commandRunner: createFakeRunner([])
    }),
    /Release tag "1\.2\.4" already exists locally/
  );
  assert.throws(
    () => prepareRelease({
      rootDir,
      target: "patch",
      gitClient: createFakeGitClient({ tagExists: (tag) => tag === "v1.2.4" }),
      commandRunner: createFakeRunner([])
    }),
    /Release tag "v1\.2\.4" already exists locally/
  );
  assert.equal(readText(rootDir, "manifest.json"), originalManifest);
});

test("supports dry-run without touching files or running verification commands", (t) => {
  const rootDir = makeTempDir(t);
  buildExtensionFixture(rootDir);
  const calls = [];
  const result = prepareRelease({
    rootDir,
    target: "minor",
    dryRun: true,
    date: "2026-12-26",
    gitClient: createFakeGitClient({ getCurrentBranch: () => "release/prep" }),
    commandRunner: createFakeRunner(calls)
  });

  assert.equal(result.dryRun, true);
  assert.equal(result.nextVersion, "1.3.0");
  assert.equal(result.tag, "1.3.0");
  assert.equal(result.changelogSource, "commits");
  assert.deepEqual(result.verifiedSteps, []);
  assert.deepEqual(calls, []);
  assert.equal(JSON.parse(readText(rootDir, "manifest.json")).version, "1.2.3");
  assert.equal(fs.existsSync(path.join(rootDir, "CHANGELOG.md")), false);
  assert.equal(result.nextSteps.includes("git push origin release/prep"), true);
  assert.equal(result.nextSteps.includes("git push origin 1.3.0"), true);
  assert.match(formatSummary(result), /\[DRY RUN\]/);
});

test("updates manifest, package, package-lock, and CHANGELOG consistently (and handles missing lockfile)", (t) => {
  const withLock = makeTempDir(t);
  buildExtensionFixture(withLock, { includeLock: true });
  const calls = [];
  const result = prepareRelease({
    rootDir: withLock,
    target: "patch",
    date: "2026-12-26",
    gitClient: createFakeGitClient(),
    commandRunner: createFakeRunner(calls)
  });

  assert.equal(result.dryRun, false);
  assert.deepEqual(result.modifiedFiles, ["manifest.json", "package.json", "package-lock.json", "CHANGELOG.md"]);
  assert.deepEqual(calls, ["validate:1.2.4", "check", "package"]);
  assert.equal(JSON.parse(readText(withLock, "manifest.json")).version, "1.2.4");
  assert.equal(JSON.parse(readText(withLock, "package.json")).version, "1.2.4");
  const lock = JSON.parse(readText(withLock, "package-lock.json"));
  assert.equal(lock.version, "1.2.4");
  assert.equal(lock.packages[""].version, "1.2.4");
  assert.equal(hasVersionEntry(readText(withLock, "CHANGELOG.md"), "1.2.4"), true);

  const withoutLock = makeTempDir(t);
  buildExtensionFixture(withoutLock, { includeLock: false });
  const resNoLock = prepareRelease({
    rootDir: withoutLock,
    target: "patch",
    date: "2026-12-26",
    gitClient: createFakeGitClient(),
    commandRunner: createFakeRunner([])
  });
  assert.deepEqual(resNoLock.modifiedFiles, ["manifest.json", "package.json", "CHANGELOG.md"]);
  assert.equal(fs.existsSync(path.join(withoutLock, "package-lock.json")), false);
});

test("rolls back modified and newly created files if validation, check, or package fails", (t) => {
  const failureSpecs = [
    { key: "validateManifest", message: "manifest boom" },
    { key: "runCheck", message: "check boom" },
    { key: "runPackage", message: "package boom" }
  ];
  for (const spec of failureSpecs) {
    const rootDir = makeTempDir(t);
    buildExtensionFixture(rootDir, { includeLock: true });
    const beforeManifest = readText(rootDir, "manifest.json");
    const beforePkg = readText(rootDir, "package.json");
    const beforeLock = readText(rootDir, "package-lock.json");
    const runner = createFakeRunner([], {
      [spec.key]() {
        throw new Error(spec.message);
      }
    });
    assert.throws(
      () => prepareRelease({ rootDir, target: "patch", date: "2026-12-26", gitClient: createFakeGitClient(), commandRunner: runner }),
      /rolled back/
    );
    assert.equal(readText(rootDir, "manifest.json"), beforeManifest);
    assert.equal(readText(rootDir, "package.json"), beforePkg);
    assert.equal(readText(rootDir, "package-lock.json"), beforeLock);
    assert.equal(fs.existsSync(path.join(rootDir, "CHANGELOG.md")), false);
    assert.equal(listDirEntries(rootDir).some((name) => name.includes(".release-")), false);
  }
});

test("CLI validates arguments and prints usage for --help", () => {
  const help = runCli(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: npm run release:prepare/);

  assert.equal(runCli([]).status, 1);
  assert.equal(runCli(["--unknown"]).status, 1);
  assert.equal(runCli(["patch", "minor"]).status, 1);
  assert.equal(runCli(["patch", "--date"]).status, 1);
  assert.equal(runCli(["1.01"]).status, 1);
  assert.match(runCli(["patch", "--date", "2026-02-30"]).stderr, /Invalid calendar date/);
});

test("CLI runs dry-run and real preparation against a temp git repository without creating tags or commits", (t) => {
  const rootDir = makeTempDir(t);
  initGitFixture(rootDir, {
    changelog: `${CHANGELOG_HEADER}\n\n## [Unreleased]\n\n### Added\n\n- New graph view.\n`
  });
  const headBefore = runGitIn(rootDir, ["rev-parse", "HEAD"]);

  const dry = runCli(["patch", "--dry-run", "--date", "2026-12-26", "--root", rootDir]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /\[DRY RUN\]/);
  assert.equal(JSON.parse(readText(rootDir, "manifest.json")).version, "1.2.3");

  const real = runCli(["patch", "--date", "2026-12-26", "--root", rootDir]);
  assert.equal(real.status, 0, real.stderr);
  assert.match(real.stdout, /git commit -m "chore\(release\): prepare 1\.2\.4"/);
  assert.match(real.stdout, /git tag 1\.2\.4/);
  assert.match(real.stdout, /git push origin 1\.2\.4/);
  assert.equal(JSON.parse(readText(rootDir, "manifest.json")).version, "1.2.4");
  assert.equal(JSON.parse(readText(rootDir, "package.json")).version, "1.2.4");
  assert.equal(JSON.parse(readText(rootDir, "package-lock.json")).packages[""].version, "1.2.4");
  assert.match(readText(rootDir, "CHANGELOG.md"), /## \[1\.2\.4\] - 2026-12-26/);
  assert.equal(runGitIn(rootDir, ["rev-parse", "HEAD"]), headBefore);
  assert.equal(runGitIn(rootDir, ["tag", "-l"]), "");
});

test("CLI rolls back existing files when npm run check fails inside temp git repository", (t) => {
  const rootDir = makeTempDir(t);
  const initialChangelog = `${CHANGELOG_HEADER}\n\n## [Unreleased]\n\n### Fixed\n\n- Fix crash.\n`;
  initGitFixture(rootDir, {
    checkCmd: "node -e \"console.error('lint failed'); process.exit(1)\"",
    changelog: initialChangelog
  });
  const beforeManifest = readText(rootDir, "manifest.json");
  const beforePkg = readText(rootDir, "package.json");
  const beforeLock = readText(rootDir, "package-lock.json");

  const failed = runCli(["patch", "--date", "2026-12-26", "--root", rootDir]);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /npm run check failed/);
  assert.match(failed.stderr, /rolled back/);
  assert.equal(readText(rootDir, "manifest.json"), beforeManifest);
  assert.equal(readText(rootDir, "package.json"), beforePkg);
  assert.equal(readText(rootDir, "package-lock.json"), beforeLock);
  assert.equal(readText(rootDir, "CHANGELOG.md"), initialChangelog);
  assert.equal(runGitIn(rootDir, ["status", "--porcelain"]), "");
});

test("release-preparer rejects missing, invalid, non-object, and non-string-version JSON files", (t) => {
  const missingDir = makeTempDir(t);
  assert.throws(
    () => prepareRelease({ rootDir: missingDir, target: "patch", gitClient: createFakeGitClient(), commandRunner: createFakeRunner([]) }),
    /Unable to read manifest\.json/
  );

  const invalidJsonDir = makeTempDir(t);
  writeFile(invalidJsonDir, "manifest.json", "{broken");
  assert.throws(
    () => prepareRelease({ rootDir: invalidJsonDir, target: "patch", gitClient: createFakeGitClient(), commandRunner: createFakeRunner([]) }),
    /Invalid JSON in manifest\.json/
  );

  const arrayDir = makeTempDir(t);
  writeFile(arrayDir, "manifest.json", "[]");
  assert.throws(
    () => prepareRelease({ rootDir: arrayDir, target: "patch", gitClient: createFakeGitClient(), commandRunner: createFakeRunner([]) }),
    /must be a JSON object/
  );

  const badVersionDir = makeTempDir(t);
  buildExtensionFixture(badVersionDir);
  writeFile(badVersionDir, "manifest.json", JSON.stringify({ manifest_version: 3, version: 123 }));
  assert.throws(
    () => prepareRelease({ rootDir: badVersionDir, target: "patch", gitClient: createFakeGitClient(), commandRunner: createFakeRunner([]) }),
    /must define a string version/
  );
});

test("default git client handles non-git directories, tags, and detached HEAD", (t) => {
  const nonGitDir = makeTempDir(t);
  buildExtensionFixture(nonGitDir);
  const nonGit = createDefaultGitClient(nonGitDir);
  assert.equal(nonGit.isGitRepo(), false);
  assert.throws(() => nonGit.getDirtyFiles(), /Unable to inspect git working tree status/);
  assert.equal(nonGit.getCurrentBranch(), "main");
  assert.equal(nonGit.getLastReleaseTag(), null);
  assert.deepEqual(nonGit.getCommitsSinceLastTag(), []);
  assert.throws(
    () => prepareRelease({ rootDir: nonGitDir, target: "patch", gitClient: nonGit, commandRunner: createFakeRunner([]) }),
    /not inside a git repository/
  );

  const gitDir = makeTempDir(t);
  initGitFixture(gitDir);
  runGitIn(gitDir, ["tag", "v0.1.0"]);
  runGitIn(gitDir, ["tag", "notes"]);
  writeFile(gitDir, "NOTES.md", "# Intermediate\n");
  commitAll(gitDir, "docs: intermediate");
  runGitIn(gitDir, ["tag", "0.2.0"]);
  writeFile(gitDir, "README.md", "# Release notes\n");
  commitAll(gitDir, "feat: after tag");
  runGitIn(gitDir, ["checkout", "--detach", "HEAD"]);

  const git = createDefaultGitClient(gitDir);
  assert.equal(git.isGitRepo(), true);
  assert.equal(git.tagExists("0.2.0"), true);
  assert.equal(git.tagExists("v0.1.0"), true);
  assert.equal(git.getLastReleaseTag(), "0.2.0");
  assert.equal(git.getCurrentBranch(), "main");
  assert.deepEqual(git.getCommitsSinceLastTag(), ["feat: after tag"]);
});

test("uses highest reachable release tag as base when manifest holds dev version 0.0.1", (t) => {
  const devDir = makeTempDir(t);
  buildExtensionFixture(devDir, { version: "0.0.1" });
  const taggedGit = createFakeGitClient({ getLastReleaseTag: () => "0.2.0" });

  const minorResult = prepareRelease({
    rootDir: devDir,
    target: "minor",
    dryRun: true,
    date: "2026-12-28",
    gitClient: taggedGit,
    commandRunner: createFakeRunner([])
  });
  assert.equal(minorResult.currentVersion, "0.2.0");
  assert.equal(minorResult.nextVersion, "0.3.0");
  assert.equal(minorResult.tag, "0.3.0");
  assert.throws(
    () => prepareRelease({
      rootDir: devDir,
      target: "0.2.0",
      dryRun: true,
      gitClient: taggedGit,
      commandRunner: createFakeRunner([])
    }),
    /matches current version "0\.2\.0"/
  );

  const invalidTagResult = prepareRelease({
    rootDir: devDir,
    target: "patch",
    dryRun: true,
    date: "2026-12-28",
    gitClient: createFakeGitClient({ getLastReleaseTag: () => "notes" }),
    commandRunner: createFakeRunner([])
  });
  assert.equal(invalidTagResult.nextVersion, "0.0.2");

  const aheadDir = makeTempDir(t);
  buildExtensionFixture(aheadDir, { version: "1.2.3" });
  const aheadResult = prepareRelease({
    rootDir: aheadDir,
    target: "patch",
    dryRun: true,
    date: "2026-12-28",
    gitClient: taggedGit,
    commandRunner: createFakeRunner([])
  });
  assert.equal(aheadResult.nextVersion, "1.2.4");
});

test("handles >5 dirty file preview, --allow-dirty CLI flag, v1 lockfiles, and empty branch fallback", (t) => {
  const rootDir = makeTempDir(t);
  buildExtensionFixture(rootDir, { includeLock: false });
  writeFile(rootDir, "package-lock.json", `${JSON.stringify({ name: "test-ext", version: "1.2.3", lockfileVersion: 1 }, null, 2)}\n`);

  const manyDirty = [" M a.js", " M b.js", " M c.js", " M d.js", " M e.js", " M f.js", " M g.js"];
  assert.throws(
    () => prepareRelease({
      rootDir,
      target: "patch",
      gitClient: createFakeGitClient({ getDirtyFiles: () => manyDirty }),
      commandRunner: createFakeRunner([])
    }),
    /\.\.\. \(\+2 more\)/
  );

  const v1Result = prepareRelease({
    rootDir,
    target: "patch",
    date: "2026-12-26",
    gitClient: createFakeGitClient({ getCurrentBranch: () => "" }),
    commandRunner: createFakeRunner([])
  });
  assert.equal(JSON.parse(readText(rootDir, "package-lock.json")).version, "1.2.4");
  assert.equal(v1Result.nextSteps.includes("git push origin main"), true);
  assert.equal(buildNextSteps("v1.2.4", ["manifest.json"], "").includes("git push origin main"), true);

  const dirtyDir = makeTempDir(t);
  initGitFixture(dirtyDir);
  writeFile(dirtyDir, "extra.txt", "uncommitted\n");
  const dryDirty = runCli(["patch", "--dry-run", "--allow-dirty", "--date", "2026-12-26", "--root", dirtyDir]);
  assert.equal(dryDirty.status, 0, dryDirty.stderr);
  assert.match(dryDirty.stdout, /\[DRY RUN\]/);
});

test("rolls back written files and cleans temp files on atomic rename error and silent command failure", (t) => {
  const writeFailDir = makeTempDir(t);
  buildExtensionFixture(writeFailDir, { includeLock: true });
  const beforeManifest = readText(writeFailDir, "manifest.json");
  const beforePkg = readText(writeFailDir, "package.json");
  const beforeLock = readText(writeFailDir, "package-lock.json");
  fs.mkdirSync(path.join(writeFailDir, "CHANGELOG.md"));

  assert.throws(
    () => prepareRelease({
      rootDir: writeFailDir,
      target: "patch",
      date: "2026-12-26",
      gitClient: createFakeGitClient(),
      commandRunner: createFakeRunner([])
    })
  );
  assert.equal(readText(writeFailDir, "manifest.json"), beforeManifest);
  assert.equal(readText(writeFailDir, "package.json"), beforePkg);
  assert.equal(readText(writeFailDir, "package-lock.json"), beforeLock);
  assert.equal(listDirEntries(writeFailDir).some((name) => name.includes(".release-")), false);

  const silentFailDir = makeTempDir(t);
  initGitFixture(silentFailDir, { checkCmd: "node -e \"process.exit(1)\"" });
  const failed = runCli(["patch", "--date", "2026-12-26", "--root", silentFailDir]);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /npm run check failed/);
  assert.match(failed.stderr, /rolled back/);
  assert.equal(runGitIn(silentFailDir, ["status", "--porcelain"]), "");
});
