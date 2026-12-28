"use strict";

const fs = require("fs");
const path = require("path");

const RASTER_ICON_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".bmp", ".ico"]);
const VERSION_SEGMENT_RE = /^(0|[1-9]\d*)$/;
const ICON_SIZE_KEY_RE = /^[1-9]\d*$/;
const RELEASE_TAG_RE = /^v?(\d+(?:\.\d+){0,3})$/;
const EXTERNAL_URL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const IMPORT_SCRIPTS_RE = /\bimportScripts\s*\(([^)]*)\)/g;
const STRING_LITERAL_RE = /["']([^"']+)["']/g;
const SCRIPT_SRC_RE = /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi;
const COMMENT_TOKEN_RE = /(["'])(?:\\.|(?!\1).)*\1|\/\*[\s\S]*?\*\/|\/\/.*$/gm;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasBadPathSegment(relPath) {
  return relPath.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}

function containsUnsafePathChars(relPath) {
  return relPath.includes("\\") || relPath.includes(":") || relPath.includes("\0");
}

function isUnsafePath(relPath) {
  return relPath.startsWith("/") || containsUnsafePathChars(relPath) || hasBadPathSegment(relPath);
}

function isSafeRelativePath(relPath) {
  if (typeof relPath !== "string" || relPath.length === 0) return false;
  return !isUnsafePath(relPath);
}

function isValidVersionSegment(segment) {
  return VERSION_SEGMENT_RE.test(segment) && Number(segment) <= 65535;
}

function hasValidVersionSegments(segments) {
  return segments.length <= 4 && segments.every(isValidVersionSegment);
}

function validateChromeVersion(version) {
  if (typeof version !== "string" || version.length === 0) {
    return { ok: false, error: "version must be a non-empty string" };
  }
  const segments = version.split(".");
  if (!hasValidVersionSegments(segments)) {
    return { ok: false, error: `version "${version}" must use 1-4 dot-separated integers in 0..65535 without leading zeros` };
  }
  if (!segments.some((segment) => Number(segment) > 0)) {
    return { ok: false, error: `version "${version}" must be greater than 0` };
  }
  return { ok: true, error: null };
}

function parseReleaseTag(tag) {
  if (typeof tag !== "string") return null;
  const match = RELEASE_TAG_RE.exec(tag);
  if (!match) return null;
  const version = match[1];
  return validateChromeVersion(version).ok ? version : null;
}

function stripJsComments(source) {
  return source.replace(COMMENT_TOKEN_RE, (match, quote) => (quote ? match : " "));
}

function pushLiteralMatches(argList, results) {
  STRING_LITERAL_RE.lastIndex = 0;
  let match = STRING_LITERAL_RE.exec(argList);
  while (match !== null) {
    results.push(match[1]);
    match = STRING_LITERAL_RE.exec(argList);
  }
}

function extractServiceWorkerImports(source) {
  const cleaned = stripJsComments(String(source || ""));
  const results = [];
  IMPORT_SCRIPTS_RE.lastIndex = 0;
  let match = IMPORT_SCRIPTS_RE.exec(cleaned);
  while (match !== null) {
    pushLiteralMatches(match[1], results);
    match = IMPORT_SCRIPTS_RE.exec(cleaned);
  }
  return results;
}

function firstDefinedCapture(match) {
  if (match[1] !== undefined) return match[1];
  return match[2] !== undefined ? match[2] : match[3];
}

function extractPopupScripts(html) {
  const cleaned = String(html || "").replace(/<!--[\s\S]*?-->/g, " ");
  const results = [];
  SCRIPT_SRC_RE.lastIndex = 0;
  let match = SCRIPT_SRC_RE.exec(cleaned);
  while (match !== null) {
    results.push(firstDefinedCapture(match));
    match = SCRIPT_SRC_RE.exec(cleaned);
  }
  return results;
}

function isExternalUrl(ref) {
  return typeof ref === "string" && EXTERNAL_URL_RE.test(ref);
}

function addSafeRef(relPath, fieldName, errors, refs) {
  if (!isSafeRelativePath(relPath)) {
    errors.push(`${fieldName} must be a safe relative path (got "${String(relPath)}")`);
    return false;
  }
  refs.add(relPath);
  return true;
}

function validateIconRef(iconPath, fieldName, errors, refs, iconRefs) {
  if (!addSafeRef(iconPath, fieldName, errors, refs)) return;
  const ext = path.posix.extname(iconPath).toLowerCase();
  if (ext === ".svg") {
    errors.push(`${fieldName} must not use SVG icon "${iconPath}" (Chrome MV3 requires raster icons)`);
    return;
  }
  if (!RASTER_ICON_EXTENSIONS.has(ext)) {
    errors.push(`${fieldName} must use a supported raster icon format (got "${iconPath}")`);
    return;
  }
  iconRefs.add(iconPath);
}

function collectIconMapEntries(iconMap, fieldName, errors, refs, iconRefs) {
  const entries = Object.entries(iconMap);
  if (entries.length === 0) {
    errors.push(`${fieldName} must not be empty`);
    return;
  }
  for (const [sizeKey, iconPath] of entries) {
    if (!ICON_SIZE_KEY_RE.test(sizeKey)) {
      errors.push(`${fieldName} size key "${sizeKey}" must be a positive integer string`);
    }
    validateIconRef(iconPath, `${fieldName}.${sizeKey}`, errors, refs, iconRefs);
  }
}

function collectIconEntries(iconField, fieldName, errors, refs, iconRefs) {
  if (typeof iconField === "string") {
    validateIconRef(iconField, fieldName, errors, refs, iconRefs);
    return;
  }
  if (isPlainObject(iconField)) {
    collectIconMapEntries(iconField, fieldName, errors, refs, iconRefs);
    return;
  }
  errors.push(`${fieldName} must be a string path or an object mapping sizes to paths`);
}

function validateNonEmptyStringArray(value, fieldName, errors) {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${fieldName} must be a non-empty array of strings`);
    return false;
  }
  const hasInvalid = value.some((item) => typeof item !== "string" || item.length === 0);
  if (hasInvalid) errors.push(`${fieldName} entries must be non-empty strings`);
  return !hasInvalid;
}

function addRefArray(value, fieldName, errors, refs) {
  if (!validateNonEmptyStringArray(value, fieldName, errors)) return;
  for (const entry of value) {
    addSafeRef(entry, fieldName, errors, refs);
  }
}

function validateContentScriptEntry(entry, index, errors, refs) {
  const label = `content_scripts[${index}]`;
  if (!isPlainObject(entry)) {
    errors.push(`${label} must be an object`);
    return;
  }
  validateNonEmptyStringArray(entry.matches, `${label}.matches`, errors);
  addRefArray(entry.js, `${label}.js`, errors, refs);
  if (entry.css !== undefined) addRefArray(entry.css, `${label}.css`, errors, refs);
}

function collectContentScriptRefs(contentScripts, errors, refs) {
  if (!Array.isArray(contentScripts) || contentScripts.length === 0) {
    errors.push("content_scripts must be a non-empty array");
    return;
  }
  contentScripts.forEach((entry, index) => validateContentScriptEntry(entry, index, errors, refs));
}

function validateResourceEntry(resource, label, errors, refs) {
  if (typeof resource === "string" && resource.includes("*")) return;
  addSafeRef(resource, label, errors, refs);
}

function collectWebAccessibleRefs(entries, errors, refs) {
  if (!Array.isArray(entries)) {
    errors.push("web_accessible_resources must be an array");
    return;
  }
  entries.forEach((entry, index) => validateWebAccessibleItem(entry, index, errors, refs));
}

function validateWebAccessibleItem(entry, index, errors, refs) {
  const label = `web_accessible_resources[${index}]`;
  if (!isPlainObject(entry) || !Array.isArray(entry.resources)) {
    errors.push(`${label}.resources must be an array of strings`);
    return;
  }
  entry.resources.forEach((resource) => validateResourceEntry(resource, `${label}.resources`, errors, refs));
}

function collectBackgroundRefs(background, errors, refs) {
  if (!isPlainObject(background) || background.service_worker === undefined) return;
  addSafeRef(background.service_worker, "background.service_worker", errors, refs);
}

function collectActionRefs(action, errors, refs, iconRefs) {
  if (!isPlainObject(action)) return;
  if (action.default_popup !== undefined) {
    addSafeRef(action.default_popup, "action.default_popup", errors, refs);
  }
  if (action.default_icon !== undefined) {
    collectIconEntries(action.default_icon, "action.default_icon", errors, refs, iconRefs);
  }
}

function collectOptionalSection(value, handler) {
  if (value !== undefined) handler(value);
}

function collectManifestFileRefs(manifest, errors) {
  const refs = new Set();
  const iconRefs = new Set();
  collectOptionalSection(manifest.background, (v) => collectBackgroundRefs(v, errors, refs));
  collectOptionalSection(manifest.action, (v) => collectActionRefs(v, errors, refs, iconRefs));
  collectOptionalSection(manifest.icons, (v) => collectIconEntries(v, "icons", errors, refs, iconRefs));
  collectOptionalSection(manifest.content_scripts, (v) => collectContentScriptRefs(v, errors, refs));
  collectOptionalSection(manifest.web_accessible_resources, (v) => collectWebAccessibleRefs(v, errors, refs));
  return { refs, iconRefs };
}

function validatePermissionsArray(value, fieldName, errors) {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    errors.push(`${fieldName} must be an array of non-empty strings`);
    return;
  }
  if (value.some((item) => typeof item !== "string" || item.length === 0)) {
    errors.push(`${fieldName} entries must be non-empty strings`);
  }
}

function validateNonEmptyTextField(manifest, fieldName, errors) {
  const value = manifest[fieldName];
  if (typeof value !== "string" || value.trim().length === 0) {
    errors.push(`${fieldName} must be a non-empty string`);
  }
}

function validateRequiredFields(manifest, errors) {
  if (manifest.manifest_version !== 3) {
    errors.push(`manifest_version must be integer 3 (got ${JSON.stringify(manifest.manifest_version)})`);
  }
  validateNonEmptyTextField(manifest, "name", errors);
  validateNonEmptyTextField(manifest, "description", errors);
  const versionCheck = validateChromeVersion(manifest.version);
  if (!versionCheck.ok) errors.push(versionCheck.error);
}

function validateExpectedVersion(version, expectedVersion, errors) {
  if (typeof expectedVersion !== "string" || typeof version !== "string") return;
  if (version !== expectedVersion) {
    errors.push(`manifest.json version "${version}" does not match package.json version "${expectedVersion}"`);
  }
}

function validateTagMatchesVersion(version, expectedTag, tagVersion, errors) {
  if (typeof version === "string" && version !== tagVersion) {
    errors.push(`release tag "${expectedTag}" does not match manifest.json version "${version}"`);
  }
}

function validateExpectedTag(version, expectedTag, errors) {
  if (expectedTag === undefined || expectedTag === null) return;
  const tagVersion = parseReleaseTag(expectedTag);
  if (!tagVersion) {
    errors.push(`release tag "${String(expectedTag)}" must match [v]<major>[.<minor>[.<patch>[.<build>]]]`);
    return;
  }
  validateTagMatchesVersion(version, expectedTag, tagVersion, errors);
}

function resolveInsideRoot(rootDir, relPath) {
  const rootAbs = path.resolve(rootDir);
  const rootPrefix = rootAbs.endsWith(path.sep) ? rootAbs : rootAbs + path.sep;
  const targetAbs = path.resolve(rootAbs, ...relPath.split("/"));
  return targetAbs.startsWith(rootPrefix) ? targetAbs : null;
}

function isRegularFileOnDisk(rootDir, relPath) {
  const targetAbs = resolveInsideRoot(rootDir, relPath);
  if (!targetAbs) return false;
  try {
    return fs.statSync(targetAbs).isFile();
  } catch (_) {
    return false;
  }
}

function readLocalFileIfPresent(rootDir, relPath) {
  if (!isSafeRelativePath(relPath) || !isRegularFileOnDisk(rootDir, relPath)) return null;
  return fs.readFileSync(resolveInsideRoot(rootDir, relPath), "utf8");
}

function validateServiceWorkerImports(rootDir, manifest, errors, runtimeRefs) {
  const swPath = isPlainObject(manifest.background) ? manifest.background.service_worker : undefined;
  const source = readLocalFileIfPresent(rootDir, swPath);
  if (source === null) return;
  for (const importPath of extractServiceWorkerImports(source)) {
    validateLocalScriptRef(rootDir, importPath, `${swPath} importScripts`, errors, runtimeRefs);
  }
}

function validatePopupScriptTags(rootDir, manifest, errors, runtimeRefs) {
  const popupPath = isPlainObject(manifest.action) ? manifest.action.default_popup : undefined;
  const html = readLocalFileIfPresent(rootDir, popupPath);
  if (html === null) return;
  for (const src of extractPopupScripts(html)) {
    validatePopupScriptRef(rootDir, src, popupPath, errors, runtimeRefs);
  }
}

function validatePopupScriptRef(rootDir, src, popupPath, errors, runtimeRefs) {
  if (isExternalUrl(src)) {
    errors.push(`${popupPath} must not load external script "${src}"`);
    return;
  }
  validateLocalScriptRef(rootDir, src, `${popupPath} <script>`, errors, runtimeRefs);
}

function validateLocalScriptRef(rootDir, relPath, sourceLabel, errors, runtimeRefs) {
  if (!addSafeRef(relPath, sourceLabel, errors, runtimeRefs)) return;
  if (!isRegularFileOnDisk(rootDir, relPath)) {
    errors.push(`referenced file "${relPath}" from ${sourceLabel} does not exist`);
  }
}

function validateReferencedFilesOnDisk(rootDir, refs, manifest, errors) {
  const runtimeRefs = new Set(refs);
  for (const relPath of refs) {
    if (!isRegularFileOnDisk(rootDir, relPath)) {
      errors.push(`referenced file "${relPath}" does not exist`);
    }
  }
  validateServiceWorkerImports(rootDir, manifest, errors, runtimeRefs);
  validatePopupScriptTags(rootDir, manifest, errors, runtimeRefs);
  return runtimeRefs;
}

function validateAllowedCoverage(runtimeRefs, allowedFiles, errors) {
  if (!allowedFiles) return;
  const allowedSet = allowedFiles instanceof Set ? allowedFiles : new Set(allowedFiles);
  for (const relPath of runtimeRefs) {
    if (!allowedSet.has(relPath)) {
      errors.push(`referenced runtime file "${relPath}" is not included in the package allowlist`);
    }
  }
}

function collectRuntimeRefs(rootDir, refs, manifest, errors) {
  if (!rootDir) return new Set(refs);
  return validateReferencedFilesOnDisk(rootDir, refs, manifest, errors);
}

function validateManifestObject(manifest, options = {}) {
  const errors = [];
  if (!isPlainObject(manifest)) {
    return { ok: false, errors: ["manifest.json root must be a JSON object"], version: null, referencedFiles: [], iconFiles: [] };
  }
  validateRequiredFields(manifest, errors);
  validateExpectedVersion(manifest.version, options.expectedVersion, errors);
  validateExpectedTag(manifest.version, options.expectedTag, errors);
  validatePermissionsArray(manifest.permissions, "permissions", errors);
  validatePermissionsArray(manifest.host_permissions, "host_permissions", errors);
  const { refs, iconRefs } = collectManifestFileRefs(manifest, errors);
  const runtimeRefs = collectRuntimeRefs(options.rootDir, refs, manifest, errors);
  validateAllowedCoverage(runtimeRefs, options.allowedFiles, errors);
  return {
    ok: errors.length === 0,
    errors,
    version: typeof manifest.version === "string" ? manifest.version : null,
    referencedFiles: Array.from(runtimeRefs).sort(),
    iconFiles: Array.from(iconRefs).sort()
  };
}

function readJsonFile(filePath, label) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    return { ok: false, error: `unable to read ${label}: ${error.message}` };
  }
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch (error) {
    return { ok: false, error: `invalid JSON in ${label}: ${error.message}` };
  }
}

function readPackageVersion(pkgPath) {
  if (!fs.existsSync(pkgPath)) return { ok: true, version: undefined };
  const parsed = readJsonFile(pkgPath, "package.json");
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return { ok: true, version: isPlainObject(parsed.value) ? parsed.value.version : undefined };
}

function resolveExpectedVersion(rootDir, options) {
  if (options.expectedVersion !== undefined) return { ok: true, version: options.expectedVersion };
  if (options.checkPackageVersion === false) return { ok: true, version: undefined };
  return readPackageVersion(path.join(rootDir, "package.json"));
}

function makeFailureResult(errorMessage) {
  return { ok: false, errors: [errorMessage], version: null, referencedFiles: [], iconFiles: [] };
}

function validateManifestFile(rootDir, options = {}) {
  const manifestResult = readJsonFile(path.join(rootDir, "manifest.json"), "manifest.json");
  if (!manifestResult.ok) return makeFailureResult(manifestResult.error);
  const versionResult = resolveExpectedVersion(rootDir, options);
  if (!versionResult.ok) return makeFailureResult(versionResult.error);
  return validateManifestObject(manifestResult.value, {
    rootDir,
    expectedVersion: versionResult.version,
    expectedTag: options.expectedTag,
    allowedFiles: options.allowedFiles
  });
}

module.exports = {
  RASTER_ICON_EXTENSIONS,
  isSafeRelativePath,
  validateChromeVersion,
  parseReleaseTag,
  extractServiceWorkerImports,
  extractPopupScripts,
  validateManifestObject,
  validateManifestFile
};
