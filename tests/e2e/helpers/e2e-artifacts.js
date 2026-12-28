"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_ARTIFACT_DIR = path.resolve(__dirname, "..", "..", "..", "test-results", "e2e");
let artifactSequence = 0;

function resolveArtifactDir(explicitDir) {
  if (explicitDir) return path.resolve(explicitDir);
  const envDir = String(process.env.E2E_ARTIFACT_DIR || "").trim();
  return envDir ? path.resolve(envDir) : DEFAULT_ARTIFACT_DIR;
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

async function readStorageSafe(readStorage) {
  if (typeof readStorage !== "function") return null;
  try {
    return await readStorage(null);
  } catch (error) {
    return { error: errorMessageOf(error) };
  }
}

async function collectPageDiagnostics(entry, index, dir, prefix) {
  const page = entry.page;
  const closed = page.isClosed();
  const url = page.url();
  const title = closed ? "" : await readPageTitleSafe(page);
  const screenshot = closed
    ? { file: "", error: "page closed" }
    : await capturePageScreenshot(page, path.join(dir, `${prefix}-page-${index + 1}.png`));
  return {
    index: index + 1,
    url,
    title,
    closed,
    screenshot,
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

function formatPageLogSection(pageInfo) {
  const shot = pageInfo.screenshot.file || `none (${pageInfo.screenshot.error})`;
  const lines = [
    `Page #${pageInfo.index}: ${pageInfo.url}`,
    `  title: ${pageInfo.title}`,
    `  closed: ${pageInfo.closed}`,
    `  screenshot: ${shot}`
  ];
  for (const err of pageInfo.pageErrors) lines.push(`  pageerror: ${err}`);
  for (const msg of pageInfo.consoleMessages) lines.push(formatConsoleLine("console.", msg));
  return lines;
}

function formatDiagnosticsLog(report) {
  const lines = [
    `Test: ${report.testName}`,
    `Timestamp: ${report.timestamp}`,
    `Error: ${report.error.message}`,
    `Stack: ${report.error.stack}`,
    `ServiceWorker: ${report.serviceWorkerUrl}`
  ];
  appendFormattedLines(lines, "UnexpectedRequests", report.mockState.unexpectedRequests, (req) => `  UNEXPECTED ${req}`);
  appendFormattedLines(lines, "ApiRequests", report.mockState.apiRequests, formatRequestLine);
  appendFormattedLines(lines, "ServiceWorkerConsole", report.serviceWorkerLogs, (msg) => formatConsoleLine("sw.", msg));
  for (const pageInfo of report.pages) lines.push(...formatPageLogSection(pageInfo));
  return `${lines.join("\n")}\n`;
}

async function collectAllPages(trackedPages, dir, prefix) {
  const pages = [];
  const screenshots = [];
  let index = 0;
  for (const entry of trackedPages) {
    const info = await collectPageDiagnostics(entry, index, dir, prefix);
    pages.push(info);
    if (info.screenshot.file) screenshots.push(path.join(dir, info.screenshot.file));
    index += 1;
  }
  return { pages, screenshots };
}

function cloneMockState(mockState) {
  const state = mockState || {};
  return {
    apiRequests: Array.isArray(state.apiRequests) ? state.apiRequests.slice() : [],
    pageRequests: Array.isArray(state.pageRequests) ? state.pageRequests.slice() : [],
    unexpectedRequests: Array.isArray(state.unexpectedRequests) ? state.unexpectedRequests.slice() : []
  };
}

async function captureFailureArtifacts(options) {
  const dir = resolveArtifactDir(options.artifactDir);
  const prefix = buildArtifactPrefix(options.testName);
  fs.mkdirSync(dir, { recursive: true });

  const { pages, screenshots } = await collectAllPages(options.trackedPages || [], dir, prefix);
  const report = {
    testName: options.testName,
    timestamp: new Date().toISOString(),
    error: {
      message: errorMessageOf(options.error),
      stack: errorStackOf(options.error)
    },
    serviceWorkerUrl: options.serviceWorkerUrl || "",
    serviceWorkerLogs: Array.isArray(options.serviceWorkerLogs) ? options.serviceWorkerLogs.slice() : [],
    storage: await readStorageSafe(options.readStorage),
    mockState: cloneMockState(options.mockState),
    pages
  };

  const jsonPath = path.join(dir, `${prefix}-diagnostics.json`);
  const logPath = path.join(dir, `${prefix}-diagnostics.log`);
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  fs.writeFileSync(logPath, formatDiagnosticsLog(report), "utf8");
  return { dir, prefix, jsonPath, logPath, screenshots };
}

module.exports = {
  DEFAULT_ARTIFACT_DIR,
  resolveArtifactDir,
  sanitizeArtifactName,
  formatConsoleEntry,
  captureFailureArtifacts
};
