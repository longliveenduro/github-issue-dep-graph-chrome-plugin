"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { formatIsoDate, updateChangelogContent } = require("./changelog-manager");
const { parseReleaseTag } = require("./manifest-validator");
const { compareVersions, resolveTargetVersion } = require("./release-version");

const DEFAULT_BRANCH = "main";
const MAX_DIRTY_PREVIEW = 5;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function splitNonEmptyLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
}

function isRegularFile(filePath) {
  try {
    return fs.lstatSync(filePath).isFile();
  } catch (_) {
    return false;
  }
}

function parseJsonObject(raw, label) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in ${label}: ${error.message}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`${label} root must be a JSON object`);
  }
  return parsed;
}

function readJsonFileWithRaw(rootDir, relPath) {
  const fullPath = path.join(rootDir, relPath);
  let raw;
  try {
    raw = fs.readFileSync(fullPath, "utf8");
  } catch (error) {
    throw new Error(`Unable to read ${relPath}: ${error.message}`);
  }
  return { relPath, fullPath, raw, data: parseJsonObject(raw, relPath) };
}

function readVersionContext(rootDir) {
  const manifestFile = readJsonFileWithRaw(rootDir, "manifest.json");
  const packageFile = readJsonFileWithRaw(rootDir, "package.json");
  const manifestVersion = manifestFile.data.version;
  const packageVersion = packageFile.data.version;
  if (typeof manifestVersion !== "string" || typeof packageVersion !== "string") {
    throw new Error("Both manifest.json and package.json must define a string version");
  }
  if (manifestVersion !== packageVersion) {
    throw new Error(`manifest.json version "${manifestVersion}" does not match package.json version "${packageVersion}"`);
  }
  return { manifestFile, packageFile, currentVersion: manifestVersion };
}

function runGit(rootDir, args) {
  return spawnSync("git", args, { cwd: rootDir, encoding: "utf8" });
}

function readDirtyLines(rootDir) {
  const result = runGit(rootDir, ["status", "--porcelain"]);
  if (result.error || result.status !== 0) {
    throw new Error("Unable to inspect git working tree status");
  }
  return splitNonEmptyLines(result.stdout);
}

function isHigherVersion(candidate, currentBest) {
  return !currentBest || compareVersions(candidate, currentBest) > 0;
}

function pickHighestReleaseTag(tags) {
  let bestTag = null;
  let bestVersion = null;
  for (const rawTag of tags) {
    const version = parseReleaseTag(rawTag);
    if (version && isHigherVersion(version, bestVersion)) {
      bestTag = rawTag;
      bestVersion = version;
    }
  }
  return bestTag;
}

function readLastReleaseTag(rootDir) {
  const result = runGit(rootDir, ["tag", "--merged", "HEAD"]);
  if (result.status !== 0) return null;
  return pickHighestReleaseTag(splitNonEmptyLines(result.stdout));
}

function readBranchName(rootDir) {
  const result = runGit(rootDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (result.status !== 0) return DEFAULT_BRANCH;
  const branch = String(result.stdout || "").trim();
  return branch && branch !== "HEAD" ? branch : DEFAULT_BRANCH;
}

function readCommitsSinceTag(rootDir) {
  const lastTag = readLastReleaseTag(rootDir);
  const rangeArgs = lastTag ? [`${lastTag}..HEAD`] : [];
  const result = runGit(rootDir, ["log", ...rangeArgs, "--pretty=format:%s"]);
  return result.status === 0 ? splitNonEmptyLines(result.stdout) : [];
}

function createDefaultGitClient(rootDir) {
  return {
    isGitRepo() {
      const result = runGit(rootDir, ["rev-parse", "--is-inside-work-tree"]);
      return result.status === 0 && String(result.stdout || "").trim() === "true";
    },
    getDirtyFiles() {
      return readDirtyLines(rootDir);
    },
    tagExists(tag) {
      const result = runGit(rootDir, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`]);
      return result.status === 0;
    },
    getCurrentBranch() {
      return readBranchName(rootDir);
    },
    getLastReleaseTag() {
      return readLastReleaseTag(rootDir);
    },
    getCommitsSinceLastTag() {
      return readCommitsSinceTag(rootDir);
    }
  };
}

function formatProcessErrorOutput(result) {
  if (result.error) return result.error.message;
  const combined = [result.stderr, result.stdout].filter(Boolean).join("\n").trim();
  if (!combined) return `exit code ${result.status}`;
  return combined.split(/\r?\n/).slice(-20).join("\n");
}

function runCommand(rootDir, command, args, label) {
  const result = spawnSync(command, args, { cwd: rootDir, encoding: "utf8" });
  if (result.error || result.status !== 0) {
    throw new Error(`${label} failed:\n${formatProcessErrorOutput(result)}`);
  }
}

function resolveNpmCommand() {
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

function createDefaultCommandRunner(rootDir) {
  const validatorScript = path.join(__dirname, "..", "validate-manifest.js");
  const npmCmd = resolveNpmCommand();
  return {
    validateManifest(tag) {
      runCommand(rootDir, process.execPath, [validatorScript, "--root", rootDir, "--tag", tag], `validate-manifest.js --tag ${tag}`);
    },
    runCheck() {
      runCommand(rootDir, npmCmd, ["run", "check"], "npm run check");
    },
    runPackage() {
      runCommand(rootDir, npmCmd, ["run", "package"], "npm run package");
    }
  };
}

function formatDirtyFilesError(dirtyFiles) {
  const preview = dirtyFiles.slice(0, MAX_DIRTY_PREVIEW).join("\n  ");
  const extraCount = dirtyFiles.length - MAX_DIRTY_PREVIEW;
  const suffix = extraCount > 0 ? `\n  ... (+${extraCount} more)` : "";
  return `Working tree is dirty. Commit or stash changes first, or pass --allow-dirty:\n  ${preview}${suffix}`;
}

function findExistingReleaseTag(gitClient, tag) {
  const candidates = [tag, `v${tag}`];
  return candidates.find((candidate) => gitClient.tagExists(candidate)) || null;
}

function readOptionalLastTag(gitClient) {
  if (typeof gitClient.getLastReleaseTag !== "function") return null;
  return gitClient.getLastReleaseTag();
}

function resolveBaseVersion(manifestVersion, gitClient) {
  const lastTag = readOptionalLastTag(gitClient);
  const tagVersion = parseReleaseTag(lastTag);
  if (tagVersion && compareVersions(tagVersion, manifestVersion) > 0) {
    return tagVersion;
  }
  return manifestVersion;
}

function assertGitPreflight(gitClient, tag, allowDirty) {
  if (!gitClient.isGitRepo()) {
    throw new Error("Target directory is not inside a git repository");
  }
  if (!allowDirty) {
    const dirtyFiles = gitClient.getDirtyFiles();
    if (dirtyFiles.length > 0) throw new Error(formatDirtyFilesError(dirtyFiles));
  }
  const existingTag = findExistingReleaseTag(gitClient, tag);
  if (existingTag) {
    throw new Error(`Release tag "${existingTag}" already exists locally`);
  }
}

function toJsonSnapshot(fileInfo, nextVersion) {
  const updated = Object.assign({}, fileInfo.data, { version: nextVersion });
  return {
    relPath: fileInfo.relPath,
    fullPath: fileInfo.fullPath,
    existed: true,
    originalContent: fileInfo.raw,
    content: `${JSON.stringify(updated, null, 2)}\n`
  };
}

function buildUpdatedLockData(lockData, nextVersion) {
  const updated = Object.assign({}, lockData, { version: nextVersion });
  if (isPlainObject(lockData.packages) && isPlainObject(lockData.packages[""])) {
    const rootEntry = Object.assign({}, lockData.packages[""], { version: nextVersion });
    updated.packages = Object.assign({}, lockData.packages, { "": rootEntry });
  }
  return updated;
}

function buildLockSnapshot(rootDir, nextVersion) {
  const fullPath = path.join(rootDir, "package-lock.json");
  if (!isRegularFile(fullPath)) return null;
  const fileInfo = readJsonFileWithRaw(rootDir, "package-lock.json");
  const updated = buildUpdatedLockData(fileInfo.data, nextVersion);
  return {
    relPath: "package-lock.json",
    fullPath,
    existed: true,
    originalContent: fileInfo.raw,
    content: `${JSON.stringify(updated, null, 2)}\n`
  };
}

function buildChangelogPlan(rootDir, nextVersion, releaseDate, commits) {
  const fullPath = path.join(rootDir, "CHANGELOG.md");
  const existed = isRegularFile(fullPath);
  const originalContent = existed ? fs.readFileSync(fullPath, "utf8") : null;
  const updated = updateChangelogContent(originalContent, {
    version: nextVersion,
    date: releaseDate,
    commits
  });
  return {
    source: updated.source,
    sectionMarkdown: updated.sectionMarkdown,
    snapshot: {
      relPath: "CHANGELOG.md",
      fullPath,
      existed,
      originalContent,
      content: updated.content
    }
  };
}

function buildFilePlan(context, rootDir, nextVersion, releaseDate, commits) {
  const snapshots = [
    toJsonSnapshot(context.manifestFile, nextVersion),
    toJsonSnapshot(context.packageFile, nextVersion)
  ];
  const lockSnapshot = buildLockSnapshot(rootDir, nextVersion);
  if (lockSnapshot) snapshots.push(lockSnapshot);
  const changelogPlan = buildChangelogPlan(rootDir, nextVersion, releaseDate, commits);
  snapshots.push(changelogPlan.snapshot);
  return { snapshots, changelogPlan };
}

function removeTempFileQuietly(tempPath) {
  try {
    fs.rmSync(tempPath, { force: true });
  } catch (_) {
    // Ignore cleanup errors for missing temp files.
  }
}

function writeFileAtomic(fullPath, content, index) {
  const tempPath = `${fullPath}.release-${process.pid}-${index}.tmp`;
  try {
    fs.writeFileSync(tempPath, content, "utf8");
    fs.renameSync(tempPath, fullPath);
  } catch (error) {
    removeTempFileQuietly(tempPath);
    throw error;
  }
}

function restoreSnapshot(snapshot, index) {
  try {
    if (snapshot.existed) {
      writeFileAtomic(snapshot.fullPath, snapshot.originalContent, `rb-${index}`);
    } else {
      fs.rmSync(snapshot.fullPath, { force: true });
    }
  } catch (_) {
    // Best-effort rollback continues restoring remaining files.
  }
}

function rollbackFiles(snapshots) {
  for (let i = snapshots.length - 1; i >= 0; i -= 1) {
    restoreSnapshot(snapshots[i], i);
  }
}

function applySnapshots(snapshots) {
  const written = [];
  try {
    for (let i = 0; i < snapshots.length; i += 1) {
      writeFileAtomic(snapshots[i].fullPath, snapshots[i].content, i);
      written.push(snapshots[i]);
    }
  } catch (error) {
    rollbackFiles(written);
    throw error;
  }
}

function runVerificationSteps(commandRunner, tag, snapshots) {
  try {
    commandRunner.validateManifest(tag);
    commandRunner.runCheck();
    commandRunner.runPackage();
  } catch (error) {
    rollbackFiles(snapshots);
    throw new Error(`${error.message}\nAll modified release files have been rolled back.`);
  }
  return [
    `scripts/validate-manifest.js --tag ${tag}`,
    "npm run check",
    "npm run package"
  ];
}

function buildNextSteps(tag, modifiedFiles, branchName) {
  const branch = branchName || DEFAULT_BRANCH;
  return [
    `git add ${modifiedFiles.join(" ")}`,
    `git commit -m "chore(release): prepare ${tag}"`,
    `git tag ${tag}`,
    `git push origin ${branch}`,
    `git push origin ${tag}`
  ];
}

function resolveBranchName(gitClient) {
  const branch = gitClient.getCurrentBranch();
  return branch || DEFAULT_BRANCH;
}

function buildResultObject(meta, plan, verifiedSteps, nextSteps) {
  return {
    dryRun: meta.dryRun,
    currentVersion: meta.currentVersion,
    nextVersion: meta.nextVersion,
    tag: meta.tag,
    date: meta.releaseDate,
    modifiedFiles: plan.snapshots.map((snapshot) => snapshot.relPath),
    changelogSource: plan.changelogPlan.source,
    changelogSection: plan.changelogPlan.sectionMarkdown,
    verifiedSteps,
    nextSteps
  };
}

function formatSectionLines(title, items, prefix) {
  if (items.length === 0) return [];
  return [title, ...items.map((item) => `${prefix}${item}`)];
}

function formatSummary(result) {
  const header = result.dryRun
    ? `[DRY RUN] Release preparation preview: ${result.currentVersion} -> ${result.nextVersion} (${result.tag}, ${result.date})`
    : `Prepared release: ${result.currentVersion} -> ${result.nextVersion} (${result.tag}, ${result.date})`;
  const filesLabel = result.dryRun ? "Planned files:" : "Updated files:";
  const lines = [
    header,
    "",
    ...formatSectionLines(filesLabel, result.modifiedFiles, "  - "),
    `Changelog source: ${result.changelogSource}`,
    "",
    "Changelog entry:",
    result.changelogSection
  ];
  const verifiedLines = formatSectionLines("Verified steps:", result.verifiedSteps, "  - ");
  if (verifiedLines.length > 0) lines.push("", ...verifiedLines);
  lines.push(
    "",
    "Next steps (review CHANGELOG.md and optionally run npm run test:e2e first):",
    ...result.nextSteps.map((cmd) => `  ${cmd}`)
  );
  return lines.join("\n");
}

function resolveReleaseOptions(options) {
  const opts = options || {};
  const rootDir = path.resolve(opts.rootDir || path.join(__dirname, "..", ".."));
  return {
    target: opts.target,
    rootDir,
    allowDirty: Boolean(opts.allowDirty),
    dryRun: Boolean(opts.dryRun),
    date: opts.date,
    gitClient: opts.gitClient || createDefaultGitClient(rootDir),
    commandRunner: opts.commandRunner || createDefaultCommandRunner(rootDir)
  };
}

function prepareRelease(options) {
  const opts = resolveReleaseOptions(options);
  const context = readVersionContext(opts.rootDir);
  const baseVersion = resolveBaseVersion(context.currentVersion, opts.gitClient);
  const resolved = resolveTargetVersion(baseVersion, opts.target);
  const releaseDate = formatIsoDate(opts.date);
  assertGitPreflight(opts.gitClient, resolved.tag, opts.allowDirty);
  const branchName = resolveBranchName(opts.gitClient);
  const commits = opts.gitClient.getCommitsSinceLastTag();
  const plan = buildFilePlan(context, opts.rootDir, resolved.nextVersion, releaseDate, commits);
  const modifiedFiles = plan.snapshots.map((snapshot) => snapshot.relPath);
  const nextSteps = buildNextSteps(resolved.tag, modifiedFiles, branchName);
  const meta = Object.assign({ dryRun: opts.dryRun, releaseDate }, resolved);
  if (opts.dryRun) return buildResultObject(meta, plan, [], nextSteps);
  applySnapshots(plan.snapshots);
  const verifiedSteps = runVerificationSteps(opts.commandRunner, resolved.tag, plan.snapshots);
  return buildResultObject(meta, plan, verifiedSteps, nextSteps);
}

module.exports = {
  createDefaultGitClient,
  createDefaultCommandRunner,
  buildNextSteps,
  formatSummary,
  prepareRelease
};
