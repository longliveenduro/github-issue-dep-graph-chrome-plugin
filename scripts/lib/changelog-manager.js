"use strict";

const CHANGELOG_HEADER = [
  "# Changelog",
  "",
  "All notable changes to this project will be documented in this file.",
  "",
  "The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)."
].join("\n");

const UNRELEASED_EMPTY_MARKER = "_No unreleased changes yet._";
const PLACEHOLDER_BODY = "### Changed\n\n- _Describe release changes here._";
const SECTION_ORDER = Object.freeze(["Added", "Changed", "Fixed"]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SKIP_COMMIT_RE = /^(?:Merge\b|chore\(release\):)/i;
const CONVENTIONAL_RE = /^([a-z]+)(?:\([^)]+\))?(!)?:\s+(.+)$/i;
const UNRELEASED_HEADING_RE = /^## \[Unreleased\][ \t]*$/m;
const VERSION_HEADING_RE = /^## \[/gm;

function formatDateObject(dateObj) {
  if (Number.isNaN(dateObj.getTime())) {
    throw new Error("Release date is invalid");
  }
  return dateObj.toISOString().slice(0, 10);
}

function validateIsoDateString(value) {
  if (!ISO_DATE_RE.test(value)) {
    throw new Error(`Invalid release date "${value}" (expected YYYY-MM-DD)`);
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error(`Invalid calendar date "${value}" (expected YYYY-MM-DD)`);
  }
  return value;
}

function formatIsoDate(dateInput) {
  if (dateInput === undefined) return formatDateObject(new Date());
  if (dateInput instanceof Date) return formatDateObject(dateInput);
  if (typeof dateInput === "string") return validateIsoDateString(dateInput);
  throw new Error("Release date must be a YYYY-MM-DD string or Date instance");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasVersionEntry(markdown, version) {
  const pattern = new RegExp(`^## \\[${escapeRegExp(version)}\\](?:\\s|$)`, "m");
  return pattern.test(String(markdown));
}

function mapCommitType(type) {
  if (type === "feat") return "Added";
  if (type === "fix") return "Fixed";
  return "Changed";
}

function shouldSkipSubject(trimmed) {
  return trimmed.length === 0 || SKIP_COMMIT_RE.test(trimmed);
}

function classifyCommitSubject(subject) {
  const trimmed = typeof subject === "string" ? subject.trim() : "";
  if (shouldSkipSubject(trimmed)) return null;
  const match = CONVENTIONAL_RE.exec(trimmed);
  if (!match) return { section: "Changed", text: trimmed };
  const description = match[3].trim();
  const text = match[2] ? `BREAKING: ${description}` : description;
  return { section: mapCommitType(match[1].toLowerCase()), text };
}

function groupCommitsBySection(subjects) {
  const groups = { Added: new Set(), Changed: new Set(), Fixed: new Set() };
  for (const subject of subjects) {
    const entry = classifyCommitSubject(subject);
    if (entry) groups[entry.section].add(entry.text);
  }
  return groups;
}

function formatSectionBlock(section, items) {
  if (items.size === 0) return null;
  const bullets = Array.from(items, (item) => `- ${item}`).join("\n");
  return `### ${section}\n\n${bullets}`;
}

function formatCommitsAsSections(subjects) {
  const list = Array.isArray(subjects) ? subjects : [];
  const groups = groupCommitsBySection(list);
  const blocks = SECTION_ORDER
    .map((section) => formatSectionBlock(section, groups[section]))
    .filter(Boolean);
  if (blocks.length === 0) return { body: PLACEHOLDER_BODY, usedCommits: false };
  return { body: blocks.join("\n\n"), usedCommits: true };
}

function findHeadingIndex(markdown, fromIndex) {
  VERSION_HEADING_RE.lastIndex = fromIndex;
  const match = VERSION_HEADING_RE.exec(markdown);
  return match ? match.index : -1;
}

function hasMeaningfulBody(body) {
  const cleaned = body.replace(/<!--[\s\S]*?-->/g, "").trim();
  return cleaned.length > 0 && cleaned !== UNRELEASED_EMPTY_MARKER;
}

function extractUnreleasedSection(markdown) {
  const match = UNRELEASED_HEADING_RE.exec(markdown);
  if (!match) {
    return { found: false, headingStart: -1, sectionEnd: -1, body: "", hasContent: false };
  }
  const bodyStart = match.index + match[0].length;
  const nextHeading = findHeadingIndex(markdown, bodyStart);
  const sectionEnd = nextHeading === -1 ? markdown.length : nextHeading;
  const body = markdown.slice(bodyStart, sectionEnd).trim();
  return {
    found: true,
    headingStart: match.index,
    sectionEnd,
    body,
    hasContent: hasMeaningfulBody(body)
  };
}

function normalizeExistingMarkdown(existingContent) {
  if (typeof existingContent !== "string") return "";
  return existingContent.replace(/\r\n/g, "\n").trim();
}

function selectReleaseBody(unreleased, commits) {
  if (unreleased.found && unreleased.hasContent) {
    return { body: unreleased.body, source: "unreleased" };
  }
  const generated = formatCommitsAsSections(commits);
  return {
    body: generated.body,
    source: generated.usedCommits ? "commits" : "placeholder"
  };
}

function replaceUnreleasedBlock(normalized, sectionMarkdown, unreleased) {
  const before = normalized.slice(0, unreleased.headingStart);
  const after = normalized.slice(unreleased.sectionEnd).replace(/^\n+/, "");
  const tail = after ? `\n\n${after}` : "";
  return `${before}## [Unreleased]\n\n${sectionMarkdown}${tail}`;
}

function insertBeforeFirstRelease(normalized, sectionMarkdown) {
  const firstHeading = findHeadingIndex(normalized, 0);
  if (firstHeading === -1) {
    return `${normalized}\n\n## [Unreleased]\n\n${sectionMarkdown}`;
  }
  const before = normalized.slice(0, firstHeading).trimEnd();
  const after = normalized.slice(firstHeading);
  return `${before}\n\n## [Unreleased]\n\n${sectionMarkdown}\n\n${after}`;
}

function buildUpdatedContent(normalized, sectionMarkdown, unreleased) {
  const raw = unreleased.found
    ? replaceUnreleasedBlock(normalized, sectionMarkdown, unreleased)
    : insertBeforeFirstRelease(normalized, sectionMarkdown);
  return `${raw.replace(/\n*$/, "")}\n`;
}

function assertValidVersionString(version) {
  if (typeof version !== "string" || version.trim().length === 0) {
    throw new Error("Changelog version must be a non-empty string");
  }
}

function createInitialChangelog(sectionMarkdown, commits) {
  const generated = formatCommitsAsSections(commits);
  const releaseSection = sectionMarkdown(generated.body);
  const content = `${CHANGELOG_HEADER}\n\n## [Unreleased]\n\n${releaseSection}\n`;
  return {
    content,
    sectionMarkdown: releaseSection,
    source: generated.usedCommits ? "commits" : "placeholder",
    created: true
  };
}

function updateChangelogContent(existingContent, options) {
  const opts = options || {};
  assertValidVersionString(opts.version);
  const date = formatIsoDate(opts.date);
  const commits = Array.isArray(opts.commits) ? opts.commits : [];
  const makeSection = (body) => `## [${opts.version}] - ${date}\n\n${body}`;
  const normalized = normalizeExistingMarkdown(existingContent);
  if (!normalized) return createInitialChangelog(makeSection, commits);
  if (hasVersionEntry(normalized, opts.version)) {
    throw new Error(`CHANGELOG.md already contains an entry for version "${opts.version}"`);
  }
  const unreleased = extractUnreleasedSection(normalized);
  const selected = selectReleaseBody(unreleased, commits);
  const releaseSection = makeSection(selected.body);
  return {
    content: buildUpdatedContent(normalized, releaseSection, unreleased),
    sectionMarkdown: releaseSection,
    source: selected.source,
    created: false
  };
}

module.exports = {
  CHANGELOG_HEADER,
  PLACEHOLDER_BODY,
  UNRELEASED_EMPTY_MARKER,
  formatIsoDate,
  hasVersionEntry,
  classifyCommitSubject,
  formatCommitsAsSections,
  extractUnreleasedSection,
  updateChangelogContent
};
