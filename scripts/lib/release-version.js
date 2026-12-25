"use strict";

const { validateChromeVersion } = require("./manifest-validator");

const BUMP_KEYWORDS = Object.freeze(["patch", "minor", "major"]);

function parseVersionSegments(version) {
  const check = validateChromeVersion(version);
  if (!check.ok) {
    throw new Error(`Invalid Chrome MV3 version: ${check.error}`);
  }
  return version.split(".").map(Number);
}

function padSegments(segments) {
  return [0, 1, 2, 3].map((index) => (index < segments.length ? segments[index] : 0));
}

function compareNumber(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function compareVersions(left, right) {
  const leftPadded = padSegments(parseVersionSegments(left));
  const rightPadded = padSegments(parseVersionSegments(right));
  for (let i = 0; i < 4; i += 1) {
    const diff = compareNumber(leftPadded[i], rightPadded[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

function computeNextTuple(segments, kind) {
  const padded = padSegments(segments);
  if (kind === "major") return [padded[0] + 1, 0, 0];
  if (kind === "minor") return [padded[0], padded[1] + 1, 0];
  return [padded[0], padded[1], padded[2] + 1];
}

function bumpVersion(currentVersion, kind) {
  if (!BUMP_KEYWORDS.includes(kind)) {
    throw new Error(`Unsupported bump type "${String(kind)}" (expected patch, minor, or major)`);
  }
  const segments = parseVersionSegments(currentVersion);
  const nextVersion = computeNextTuple(segments, kind).join(".");
  const check = validateChromeVersion(nextVersion);
  if (!check.ok) {
    throw new Error(`Bumped version is invalid: ${check.error}`);
  }
  return nextVersion;
}

function normalizeTargetSpec(targetSpec) {
  if (typeof targetSpec !== "string") {
    throw new Error("Target version must be patch, minor, major, or an explicit Chrome MV3 version");
  }
  const trimmed = targetSpec.trim();
  if (trimmed.length === 0) {
    throw new Error("Target version must not be empty");
  }
  if (/^[vV]/.test(trimmed)) {
    throw new Error(`Pass "${trimmed.slice(1)}" without a leading "v" prefix`);
  }
  return trimmed;
}

function computeCandidateVersion(currentVersion, spec) {
  if (BUMP_KEYWORDS.includes(spec)) {
    return bumpVersion(currentVersion, spec);
  }
  const check = validateChromeVersion(spec);
  if (!check.ok) {
    throw new Error(`Invalid target version "${spec}": ${check.error}`);
  }
  return spec;
}

function assertVersionIncrease(currentVersion, nextVersion) {
  const cmp = compareVersions(nextVersion, currentVersion);
  if (cmp === 0) {
    throw new Error(`Target version "${nextVersion}" matches current version "${currentVersion}"`);
  }
  if (cmp < 0) {
    throw new Error(`Target version "${nextVersion}" is lower than current version "${currentVersion}"`);
  }
}

function resolveTargetVersion(currentVersion, targetSpec) {
  parseVersionSegments(currentVersion);
  const spec = normalizeTargetSpec(targetSpec);
  const nextVersion = computeCandidateVersion(currentVersion, spec);
  assertVersionIncrease(currentVersion, nextVersion);
  return {
    currentVersion,
    nextVersion,
    tag: `v${nextVersion}`
  };
}

module.exports = {
  BUMP_KEYWORDS,
  parseVersionSegments,
  compareVersions,
  bumpVersion,
  resolveTargetVersion
};
