"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_ARTIFACT_DIR = path.resolve(__dirname, "..", "..", "..", "test-results", "e2e");
const DEFAULT_HOST_SELECTOR = "#gh-issue-dependency-graph-host";
const MAX_SHADOW_DOM_CHARS = 65536;
const DISABLED_ENV_VALUES = new Set(["0", "false", "off", "no"]);
let artifactSequence = 0;

function readEnvArtifactDir() {
  const envDir = String(process.env.E2E_ARTIFACT_DIR || "").trim();
  return envDir ? path.resolve(envDir) : DEFAULT_ARTIFACT_DIR;
}

function resolveArtifactDir(explicitDir) {
  return explicitDir ? path.resolve(explicitDir) : readEnvArtifactDir();
}

function resolveTraceEnabled(explicitOption) {
  if (typeof explicitOption === "boolean") return explicitOption;
  const raw = String(process.env.E2E_TRACE || "").trim().toLowerCase();
  return !DISABLED_ENV_VALUES.has(raw);
}

function sanitizeArtifactName(name) {
  const cleaned = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return cleaned || "e2e-failure";
}

function buildArtifactPrefix(testName) {
  artifactSequence += 1;
  return `${sanitizeArtifactName(testName)}-p${process.pid}-${artifactSequence}-${Date.now()}`;
}

function errorMessageOf(error) {
  if (error && typeof error.message === "string") return error.message;
  return String(error);
}

function errorStackOf(error) {
  return error && typeof error.stack === "string" ? error.stack : "";
}

function formatConsoleEntry(msg) {
  return {
    timestamp: new Date().toISOString(),
    type: msg.type(),
    text: msg.text()
  };
}

async function readPageTitleSafe(page) {
  try {
    return await page.title();
  } catch (_) {
    return "";
  }
}

async function capturePageScreenshot(page, targetPath) {
  try {
    await page.screenshot({ path: targetPath, fullPage: true });
    return { file: path.basename(targetPath), error: "" };
  } catch (error) {
    return { file: "", error: errorMessageOf(error) };
  }
}

function resolveMaxShadowDomChars(maxChars) {
  return Number.isInteger(maxChars) && maxChars > 0 ? maxChars : MAX_SHADOW_DOM_CHARS;
}

function compactShadowDomHtml(rawHtml, maxChars) {
  const limit = resolveMaxShadowDomChars(maxChars);
  const withoutStyles = String(rawHtml || "").replace(
    /<style\b[^>]*>[\s\S]*?<\/style>/gi,
    "<!-- style omitted -->"
  );
  const compact = withoutStyles.replace(/>\s+</g, ">\n<").trim();
  if (compact.length <= limit) {
    return {
      html: `${compact}\n`,
      truncated: false,
      length: compact.length,
      originalLength: compact.length
    };
  }
  return {
    html: `${compact.slice(0, limit)}\n<!-- truncated (${compact.length} chars total) -->\n`,
    truncated: true,
    length: limit,
    originalLength: compact.length
  };
}

function readShadowDomInPage(hostSelector) {
  const readAttr = (el, name) => (el ? el.getAttribute(name) || "" : "");
  const readTextProp = (el, key) => (el && el[key] ? String(el[key]) : "");
  const readBoolProp = (el, key) => Boolean(el && el[key]);
  const host = document.querySelector(hostSelector);
  if (!host || !host.shadowRoot) return { present: false };
  const root = host.shadowRoot;
  const panel = root.getElementById("panel");
  const status = root.getElementById("status");
  const zoom = root.getElementById("zoom-reset");
  return {
    present: true,
    html: root.innerHTML,
    panelHidden: readBoolProp(panel, "hidden"),
    theme: readAttr(panel, "data-theme"),
    statusText: readTextProp(status, "textContent"),
    statusClass: readAttr(status, "class"),
    statusTitle: readAttr(status, "title"),
    zoomText: readTextProp(zoom, "textContent"),
    nodeCount: root.querySelectorAll("#canvas a.node[data-node-id]").length,
    edgeCount: root.querySelectorAll("svg.edges path.edge").length,
    isolatedCount: root.querySelectorAll("#isolated-grid a.node").length
  };
}

async function readShadowDomSafe(page, hostSelector) {
  try {
    const data = await page.evaluate(readShadowDomInPage, hostSelector || DEFAULT_HOST_SELECTOR);
    return { data, error: "" };
  } catch (error) {
    return { data: null, error: errorMessageOf(error) };
  }
}

function extractShadowSummary(raw) {
  return {
    panelHidden: raw.panelHidden,
    theme: raw.theme,
    statusText: raw.statusText,
    statusClass: raw.statusClass,
    statusTitle: raw.statusTitle,
    zoomText: raw.zoomText,
    nodeCount: raw.nodeCount,
    edgeCount: raw.edgeCount,
    isolatedCount: raw.isolatedCount
  };
}

function isShadowPresent(data) {
  return Boolean(data && data.present);
}

async function capturePageShadowDom(page, targetPath, hostSelector, maxChars) {
  const result = await readShadowDomSafe(page, hostSelector);
  if (result.error) return { present: false, file: "", error: result.error };
  if (!isShadowPresent(result.data)) return { present: false, file: "", error: "" };
  const compacted = compactShadowDomHtml(result.data.html, maxChars);
  fs.writeFileSync(targetPath, compacted.html, "utf8");
  return {
    present: true,
    file: path.basename(targetPath),
    truncated: compacted.truncated,
    length: compacted.length,
    originalLength: compacted.originalLength,
    summary: extractShadowSummary(result.data),
    error: ""
  };
}

async function captureTraceSafely(saveTrace, targetPath) {
  if (typeof saveTrace !== "function") return { enabled: false, file: "", error: "" };
  try {
    await saveTrace(targetPath);
    return { enabled: true, file: path.basename(targetPath), error: "" };
  } catch (error) {
    return { enabled: true, file: "", error: errorMessageOf(error) };
  }
}

async function readStorageSafe(readStorage) {
  if (typeof readStorage !== "function") return null;
  try {
    return await readStorage(null);
  } catch (error) {
    return { error: errorMessageOf(error) };
  }
}

function buildClosedPageDiagnostics(entry, index, url) {
  return {
    index: index + 1,
    url,
    title: "",
    closed: true,
    screenshot: { file: "", error: "page closed" },
    shadowDom: { present: false, file: "", error: "page closed" },
    pageErrors: entry.pageErrors.slice(),
    consoleMessages: entry.consoleMessages.slice()
  };
}

async function collectPageDiagnostics(entry, index, dir, prefix, artifactOptions) {
  const page = entry.page;
  const url = page.url();
  if (page.isClosed()) return buildClosedPageDiagnostics(entry, index, url);
  const title = await readPageTitleSafe(page);
  const baseName = `${prefix}-page-${index + 1}`;
  const screenshot = await capturePageScreenshot(page, path.join(dir, `${baseName}.png`));
  const shadowDom = await capturePageShadowDom(
    page,
    path.join(dir, `${baseName}-shadow-dom.html`),
    artifactOptions.hostSelector,
    artifactOptions.maxShadowDomChars
  );
  return {
    index: index + 1,
    url,
    title,
    closed: false,
    screenshot,
    shadowDom,
    pageErrors: entry.pageErrors.slice(),
    consoleMessages: entry.consoleMessages.slice()
  };
}

function appendFormattedLines(lines, header, items, formatItem) {
  lines.push(`${header}: ${items.length}`);
  for (const item of items) {
    lines.push(formatItem(item));
  }
}

function formatRequestLine(req) {
  const op = req.operationName ? ` (${req.operationName})` : "";
  return `  ${req.method} ${req.status || 200} ${req.url}${op}`;
}

function formatConsoleLine(prefix, msg) {
  return `  ${prefix}${msg.type}: ${msg.text}`;
}

function isTraceEnabled(trace) {
  return Boolean(trace && trace.enabled);
}

function formatMissingTrace(trace) {
  return `Trace: none (${trace.error || "unavailable"})`;
}

function formatTraceLine(trace) {
  if (!isTraceEnabled(trace)) return "Trace: disabled";
  return trace.file ? `Trace: ${trace.file}` : formatMissingTrace(trace);
}

function formatShadowSummary(summary) {
  if (!summary) return "";
  const theme = summary.theme || "auto";
  return ` (panelHidden=${summary.panelHidden}, theme=${theme}, nodes=${summary.nodeCount}, edges=${summary.edgeCount})`;
}

function formatMissingShadowDom(shadowDom) {
  if (shadowDom.error) return `  shadowDom: none (${shadowDom.error})`;
  return "  shadowDom: absent";
}

function formatShadowDomLine(shadowDom) {
  if (!shadowDom) return "  shadowDom: absent";
  if (shadowDom.file) return `  shadowDom: ${shadowDom.file}${formatShadowSummary(shadowDom.summary)}`;
  return formatMissingShadowDom(shadowDom);
}

function appendConsoleMessages(lines, messages) {
  for (const msg of messages) lines.push(formatConsoleLine("console.", msg));
}

function formatPageLogSection(pageInfo) {
  const shot = pageInfo.screenshot.file || `none (${pageInfo.screenshot.error})`;
  const lines = [
    `Page #${pageInfo.index}: ${pageInfo.url}`,
    `  title: ${pageInfo.title}`,
    `  closed: ${pageInfo.closed}`,
    `  screenshot: ${shot}`,
    formatShadowDomLine(pageInfo.shadowDom)
  ];
  for (const err of pageInfo.pageErrors) lines.push(`  pageerror: ${err}`);
  appendConsoleMessages(lines, pageInfo.consoleMessages);
  return lines;
}

function formatDiagnosticsLog(report) {
  const lines = [
    `Test: ${report.testName}`,
    `Timestamp: ${report.timestamp}`,
    `Error: ${report.error.message}`,
    `Stack: ${report.error.stack}`,
    formatTraceLine(report.trace),
    `ServiceWorker: ${report.serviceWorkerUrl}`
  ];
  appendFormattedLines(lines, "UnexpectedRequests", report.mockState.unexpectedRequests, (req) => `  UNEXPECTED ${req}`);
  appendFormattedLines(lines, "ApiRequests", report.mockState.apiRequests, formatRequestLine);
  appendFormattedLines(lines, "ServiceWorkerConsole", report.serviceWorkerLogs, (msg) => formatConsoleLine("sw.", msg));
  for (const pageInfo of report.pages) lines.push(...formatPageLogSection(pageInfo));
  return `${lines.join("\n")}\n`;
}

function pushArtifactFile(list, dir, fileName) {
  if (fileName) list.push(path.join(dir, fileName));
}

async function collectAllPages(trackedPages, dir, prefix, artifactOptions) {
  const pages = [];
  const screenshots = [];
  const shadowSnapshots = [];
  let index = 0;
  for (const entry of trackedPages) {
    const info = await collectPageDiagnostics(entry, index, dir, prefix, artifactOptions);
    pages.push(info);
    pushArtifactFile(screenshots, dir, info.screenshot.file);
    pushArtifactFile(shadowSnapshots, dir, info.shadowDom.file);
    index += 1;
  }
  return { pages, screenshots, shadowSnapshots };
}

function cloneArray(value) {
  return Array.isArray(value) ? value.slice() : [];
}

function cloneMockState(mockState) {
  const state = mockState || {};
  return {
    apiRequests: cloneArray(state.apiRequests),
    pageRequests: cloneArray(state.pageRequests),
    unexpectedRequests: cloneArray(state.unexpectedRequests)
  };
}

function resolveTraceFilePath(dir, trace) {
  return trace.file ? path.join(dir, trace.file) : "";
}

function buildFailureReport(options, trace, pages, storage) {
  return {
    testName: options.testName,
    timestamp: new Date().toISOString(),
    error: {
      message: errorMessageOf(options.error),
      stack: errorStackOf(options.error)
    },
    trace,
    serviceWorkerUrl: options.serviceWorkerUrl || "",
    serviceWorkerLogs: cloneArray(options.serviceWorkerLogs),
    storage,
    mockState: cloneMockState(options.mockState),
    pages
  };
}

function toList(value) {
  return value ? Array.from(value) : [];
}

async function captureFailureArtifacts(options) {
  const dir = resolveArtifactDir(options.artifactDir);
  const prefix = buildArtifactPrefix(options.testName);
  fs.mkdirSync(dir, { recursive: true });

  // Stop tracing before collecting screenshots/DOM snapshots so the trace ends cleanly at test failure.
  const trace = await captureTraceSafely(options.saveTrace, path.join(dir, `${prefix}-trace.zip`));
  const { pages, screenshots, shadowSnapshots } = await collectAllPages(
    toList(options.trackedPages),
    dir,
    prefix,
    { hostSelector: options.hostSelector, maxShadowDomChars: options.maxShadowDomChars }
  );
  const storage = await readStorageSafe(options.readStorage);
  const report = buildFailureReport(options, trace, pages, storage);

  const jsonPath = path.join(dir, `${prefix}-diagnostics.json`);
  const logPath = path.join(dir, `${prefix}-diagnostics.log`);
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  fs.writeFileSync(logPath, formatDiagnosticsLog(report), "utf8");
  return {
    dir,
    prefix,
    jsonPath,
    logPath,
    tracePath: resolveTraceFilePath(dir, trace),
    screenshots,
    shadowSnapshots
  };
}

module.exports = {
  DEFAULT_ARTIFACT_DIR,
  DEFAULT_HOST_SELECTOR,
  MAX_SHADOW_DOM_CHARS,
  resolveArtifactDir,
  resolveTraceEnabled,
  sanitizeArtifactName,
  compactShadowDomHtml,
  formatConsoleEntry,
  captureFailureArtifacts
};
