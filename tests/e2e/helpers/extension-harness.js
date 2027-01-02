"use strict";

// Enable Playwright routing for requests initiated by the MV3 extension service worker.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = "1";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { before, after, beforeEach, test } = require("node:test");
const { chromium } = require("playwright");
const { TEST_TOKEN } = require("./e2e-fixtures");
const { createMockGithubRoutes } = require("./mock-github-routes");
const {
  resolveArtifactDir,
  resolveTraceEnabled,
  formatConsoleEntry,
  captureFailureArtifacts
} = require("./e2e-artifacts");

const HOST_SELECTOR = "#gh-issue-dependency-graph-host";
const UNPACKED_DIR = path.resolve(__dirname, "..", "..", "..", "dist", "unpacked");

function assertUnpackedExtensionExists() {
  const manifestPath = path.join(UNPACKED_DIR, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Unpacked extension missing at ${manifestPath}. Run "npm run package" first.`);
  }
}

async function resolveServiceWorker(context) {
  const existing = context.serviceWorkers();
  if (existing.length > 0) return existing[0];
  return context.waitForEvent("serviceworker", { timeout: 15000 });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shadowLocator(page, selector) {
  return page.locator(`${HOST_SELECTOR} ${selector}`);
}

function cardLocator(page, id) {
  return shadowLocator(page, `#canvas a.node[data-node-id="${id}"]`);
}

function edgeLocator(page, key) {
  return shadowLocator(page, `svg.edges path.edge[data-edge-key="${key}"]`);
}

function navigateSpa(page, nextPath) {
  return page.evaluate((targetPath) => {
    history.pushState({}, "", targetPath);
    document.dispatchEvent(new CustomEvent("turbo:load"));
  }, nextPath);
}

function setColorMode(page, mode) {
  return page.evaluate((nextMode) => {
    document.documentElement.setAttribute("data-color-mode", nextMode);
  }, mode);
}

function resolveTimeout(timeoutMs) {
  return timeoutMs || 10000;
}

function shouldKeepWaiting(result, deadline) {
  return !result && Date.now() < deadline;
}

async function waitForCondition(checkFn, timeoutMs, describeFailure) {
  const deadline = Date.now() + resolveTimeout(timeoutMs);
  let result = await checkFn();
  while (shouldKeepWaiting(result, deadline)) {
    await delay(50);
    result = await checkFn();
  }
  if (result) return result;
  throw new Error(describeFailure());
}

async function waitForText(locator, substring, timeoutMs) {
  let lastText = "";
  const readMatch = async () => {
    lastText = (await locator.textContent()) || "";
    return lastText.includes(substring);
  };
  await waitForCondition(
    readMatch,
    timeoutMs,
    () => `Timed out waiting for text "${substring}". Last text: "${lastText}"`
  );
  return lastText;
}

async function waitForInputValue(locator, expected, timeoutMs) {
  let lastValue = "";
  const readMatch = async () => {
    lastValue = await locator.inputValue();
    return lastValue === expected;
  };
  await waitForCondition(
    readMatch,
    timeoutMs,
    () => `Timed out waiting for input value "${expected}". Last value: "${lastValue}"`
  );
}

async function waitForPopupReady(page, timeoutMs) {
  const rateLimitValue = page.locator("#rate-limit-value");
  const isHydrated = async () => Boolean(((await rateLimitValue.textContent()) || "").trim());
  await waitForCondition(
    isHydrated,
    timeoutMs,
    () => "Timed out waiting for popup initial storage hydration (#rate-limit-value)."
  );
}

async function waitForAttribute(locator, name, expected, timeoutMs) {
  let lastValue = null;
  const readMatch = async () => {
    lastValue = await locator.getAttribute(name);
    return lastValue === expected;
  };
  await waitForCondition(
    readMatch,
    timeoutMs,
    () => `Timed out waiting for attribute ${name}="${expected}". Last value: "${lastValue}"`
  );
}

async function waitForBackgroundColor(locator, expected, timeoutMs) {
  let lastValue = "";
  const readMatch = async () => {
    lastValue = await locator.evaluate((el) => getComputedStyle(el).backgroundColor);
    return lastValue === expected;
  };
  await waitForCondition(
    readMatch,
    timeoutMs,
    () => `Timed out waiting for backgroundColor "${expected}". Last value: "${lastValue}"`
  );
}

function readStyleProperty(locator, property) {
  return locator.evaluate((el, prop) => getComputedStyle(el)[prop], property);
}

async function waitForComputedStyle(locator, property, expected, timeoutMs) {
  let lastValue = "";
  const readMatch = async () => {
    lastValue = await readStyleProperty(locator, property);
    return lastValue === expected;
  };
  await waitForCondition(
    readMatch,
    timeoutMs,
    () => `Timed out waiting for style ${property}="${expected}". Last value: "${lastValue}"`
  );
}

async function readViewportMetrics(page) {
  const viewport = shadowLocator(page, "#viewport");
  const box = await viewport.boundingBox();
  const metrics = await viewport.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      clientWidth: el.clientWidth,
      clientHeight: el.clientHeight,
      scrollWidth: el.scrollWidth,
      scrollHeight: el.scrollHeight,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      pannable: el.classList.contains("pannable"),
      panning: el.classList.contains("panning"),
      cursor: style.cursor,
      userSelect: style.userSelect
    };
  });
  return Object.assign({ box }, metrics);
}

async function readCanvasMetrics(page) {
  const stage = shadowLocator(page, "#canvas-stage");
  const canvas = shadowLocator(page, "#canvas");
  const stageBox = await stage.boundingBox();
  const stageSize = await stage.evaluate((el) => ({
    width: el.style.width,
    height: el.style.height
  }));
  const canvasInfo = await canvas.evaluate((el) => ({
    width: el.style.width,
    height: el.style.height,
    transform: el.style.transform,
    computedTransform: getComputedStyle(el).transform,
    isHighlighting: el.classList.contains("is-highlighting")
  }));
  return Object.assign({ stageBox, stageWidth: stageSize.width, stageHeight: stageSize.height }, canvasInfo);
}

async function readCardDetails(page, nodeId) {
  const card = cardLocator(page, nodeId);
  return card.evaluate((el) => {
    function textOf(node) {
      return node ? node.textContent : "";
    }
    const style = getComputedStyle(el);
    const stateEl = el.querySelector(".state");
    return {
      classes: Array.from(el.classList),
      href: el.getAttribute("href"),
      draggable: el.draggable,
      nodeIdText: textOf(el.querySelector(".node-id")),
      badgeText: textOf(el.querySelector(".badge")),
      stateText: textOf(stateEl),
      stateClasses: stateEl ? Array.from(stateEl.classList) : [],
      opacity: style.opacity,
      borderTopStyle: style.borderTopStyle,
      borderRightStyle: style.borderRightStyle,
      borderBottomStyle: style.borderBottomStyle,
      borderLeftStyle: style.borderLeftStyle,
      borderTopWidth: style.borderTopWidth,
      borderTopColor: style.borderTopColor
    };
  });
}

async function readEdgeStyle(page, edgeKey) {
  const edge = edgeLocator(page, edgeKey);
  return edge.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      classes: Array.from(el.classList),
      markerEnd: el.getAttribute("marker-end"),
      stroke: style.stroke,
      strokeWidth: style.strokeWidth,
      opacity: style.opacity
    };
  });
}

async function readCardBoxes(page) {
  const cards = shadowLocator(page, "#canvas a.node[data-node-id]");
  const count = await cards.count();
  const boxes = {};
  for (let i = 0; i < count; i += 1) {
    const card = cards.nth(i);
    const id = await card.getAttribute("data-node-id");
    const box = await card.boundingBox();
    const isRoot = await card.evaluate((el) => el.classList.contains("root"));
    boxes[id] = Object.assign({}, box, { isRoot });
  }
  return boxes;
}

async function readEdgeDescriptors(page) {
  const svg = shadowLocator(page, "svg.edges");
  const svgBox = await svg.boundingBox();
  const paths = shadowLocator(page, "svg.edges path.edge");
  const count = await paths.count();
  const edges = [];
  for (let i = 0; i < count; i += 1) {
    const pathEl = paths.nth(i);
    edges.push({
      key: await pathEl.getAttribute("data-edge-key"),
      d: await pathEl.getAttribute("d"),
      markerEnd: await pathEl.getAttribute("marker-end")
    });
  }
  return { svgBox, edges };
}

function attachPageListeners(entry, trackedPages) {
  const { page, pageErrors, consoleMessages } = entry;
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (msg) => consoleMessages.push(formatConsoleEntry(msg)));
  page.on("close", () => trackedPages.delete(entry));
}

function attachServiceWorkerLogger(serviceWorker, serviceWorkerLogs) {
  if (typeof serviceWorker.on !== "function") return;
  serviceWorker.on("console", (msg) => serviceWorkerLogs.push(formatConsoleEntry(msg)));
}

async function closeSinglePage(page) {
  if (page.isClosed()) return;
  try {
    await page.close();
  } catch (_) {
    // Page teardown during failure recovery must not mask the original test error.
  }
}

async function captureArtifactsSafely(options) {
  try {
    await captureFailureArtifacts(options);
  } catch (captureError) {
    console.error(`Failed to capture E2E diagnostics for "${options.testName}": ${captureError.message}`);
  }
}

async function startTraceSafely(context, testName, enabled) {
  if (!enabled) return false;
  try {
    await context.tracing.start({ screenshots: true, snapshots: true, sources: true, title: testName });
    return true;
  } catch (error) {
    console.error(`Failed to start Playwright trace for "${testName}": ${error.message}`);
    return false;
  }
}

async function discardTraceSafely(context, testName) {
  try {
    await context.tracing.stop();
  } catch (error) {
    console.error(`Failed to discard Playwright trace for "${testName}": ${error.message}`);
  }
}

async function discardTraceIfActive(context, testName, traceState) {
  if (!traceState.active) return;
  await discardTraceSafely(context, testName);
}

function createTraceSaver(context, traceState) {
  if (!traceState.active) return null;
  return async (tracePath) => {
    traceState.active = false;
    await context.tracing.stop({ path: tracePath });
  };
}

function resolveRunArtifactDir(rawDir, fallbackDir) {
  return rawDir ? resolveArtifactDir(rawDir) : fallbackDir;
}

function resolveRunTrace(rawTrace, fallbackTrace) {
  return typeof rawTrace === "boolean" ? rawTrace : fallbackTrace;
}

async function closePages(pages) {
  for (const page of pages) await closeSinglePage(page);
}

async function openPanelAndWaitStatus(harness, url, expectedStatusSubstring) {
  const { page, pageErrors } = await harness.openPage(url);
  await shadowLocator(page, "#launcher").waitFor({ state: "visible", timeout: 10000 });
  await shadowLocator(page, "#launcher").click();
  await shadowLocator(page, "#panel").waitFor({ state: "visible", timeout: 10000 });
  const statusText = await waitForText(shadowLocator(page, "#status"), expectedStatusSubstring);
  return { page, pageErrors, statusText };
}

async function saveTokenInPopup(popupPage, rawToken) {
  await popupPage.locator("#token").fill(rawToken);
  await popupPage.locator("#save").click();
  await waitForText(popupPage.locator("#status"), "Token lokal gespeichert.");
}

async function openAuthenticatedPanel(harness, url, expectedStatusSubstring, rawToken) {
  const popup = await harness.openPopup();
  await saveTokenInPopup(popup.page, rawToken || TEST_TOKEN);
  const panel = await openPanelAndWaitStatus(harness, url, expectedStatusSubstring);
  return { popup, panel };
}

function asPlainObject(value) {
  return value && typeof value === "object" ? value : {};
}

function normalizeRunOptions(runOptions, defaultArtifactDir, defaultTrace) {
  if (typeof runOptions === "string") {
    return { artifactDir: resolveArtifactDir(runOptions), trace: defaultTrace, maxShadowDomChars: undefined };
  }
  const opts = asPlainObject(runOptions);
  return {
    artifactDir: resolveRunArtifactDir(opts.artifactDir, defaultArtifactDir),
    trace: resolveRunTrace(opts.trace, defaultTrace),
    maxShadowDomChars: opts.maxShadowDomChars
  };
}

async function launchExtensionHarness(options = {}) {
  assertUnpackedExtensionExists();
  const artifactDir = resolveArtifactDir(options.artifactDir);
  const defaultTrace = resolveTraceEnabled(options.trace);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-dep-graph-e2e-"));
  const mock = createMockGithubRoutes();
  const trackedPages = new Set();
  const serviceWorkerLogs = [];
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    viewport: { width: 1280, height: 900 },
    args: [
      `--disable-extensions-except=${UNPACKED_DIR}`,
      `--load-extension=${UNPACKED_DIR}`,
      "--no-first-run",
      "--no-default-browser-check"
    ]
  });

  try {
    await context.route("**/*", mock.handleRoute);
    const serviceWorker = await resolveServiceWorker(context);
    const extensionId = new URL(serviceWorker.url()).host;
    attachServiceWorkerLogger(serviceWorker, serviceWorkerLogs);

    async function openPage(url) {
      const page = await context.newPage();
      const entry = { page, pageErrors: [], consoleMessages: [] };
      trackedPages.add(entry);
      attachPageListeners(entry, trackedPages);
      await page.goto(url, { waitUntil: "domcontentloaded" });
      return entry;
    }

    async function openPopup() {
      const entry = await openPage(`chrome-extension://${extensionId}/popup.html`);
      await waitForPopupReady(entry.page);
      return entry;
    }

    function clearStorage() {
      return serviceWorker.evaluate(() => chrome.storage.local.clear());
    }

    function clearGraphCache() {
      return serviceWorker.evaluate(() => globalThis.clearGraphCache && globalThis.clearGraphCache());
    }

    function readStorage(keys) {
      return serviceWorker.evaluate((requestedKeys) => chrome.storage.local.get(requestedKeys), keys);
    }

    async function closeOpenPages() {
      const entries = Array.from(trackedPages);
      trackedPages.clear();
      for (const entry of entries) await closeSinglePage(entry.page);
    }

    async function resetState() {
      await clearStorage();
      await clearGraphCache();
      mock.reset();
      serviceWorkerLogs.length = 0;
    }

    async function runWithArtifacts(testName, fn, runOptions) {
      const resolved = normalizeRunOptions(runOptions, artifactDir, defaultTrace);
      const traceState = { active: await startTraceSafely(context, testName, resolved.trace) };
      const saveTrace = createTraceSaver(context, traceState);
      try {
        return await fn(harnessApi);
      } catch (error) {
        await captureArtifactsSafely({
          artifactDir: resolved.artifactDir,
          testName,
          error,
          trackedPages,
          mockState: mock.state,
          serviceWorkerUrl: serviceWorker.url(),
          serviceWorkerLogs,
          readStorage,
          hostSelector: HOST_SELECTOR,
          maxShadowDomChars: resolved.maxShadowDomChars,
          saveTrace
        });
        throw error;
      } finally {
        await discardTraceIfActive(context, testName, traceState);
        await closeOpenPages();
      }
    }

    async function close() {
      await closeOpenPages();
      await context.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }

    const harnessApi = {
      context,
      serviceWorker,
      extensionId,
      mock,
      mockState: mock.state,
      openPage,
      openPopup,
      clearStorage,
      clearGraphCache,
      readStorage,
      resetState,
      closeOpenPages,
      runWithArtifacts,
      close
    };
    return harnessApi;
  } catch (error) {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    throw error;
  }
}

function createE2eSuite(options) {
  let harness;
  before(async () => {
    harness = await launchExtensionHarness(options);
  });
  after(async () => {
    if (harness) await harness.close();
  });
  beforeEach(async () => {
    await harness.resetState();
  });
  function runE2eTest(title, fn) {
    test(title, (t) => harness.runWithArtifacts(t.name, fn));
  }
  return {
    get harness() {
      return harness;
    },
    runE2eTest
  };
}

module.exports = {
  HOST_SELECTOR,
  UNPACKED_DIR,
  shadowLocator,
  cardLocator,
  edgeLocator,
  navigateSpa,
  setColorMode,
  closePages,
  openPanelAndWaitStatus,
  saveTokenInPopup,
  openAuthenticatedPanel,
  waitForCondition,
  waitForText,
  waitForInputValue,
  waitForPopupReady,
  waitForAttribute,
  waitForBackgroundColor,
  waitForComputedStyle,
  readViewportMetrics,
  readCanvasMetrics,
  readCardDetails,
  readEdgeStyle,
  readCardBoxes,
  readEdgeDescriptors,
  launchExtensionHarness,
  createE2eSuite
};
