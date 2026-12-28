"use strict";

// Enable Playwright routing for requests initiated by the MV3 extension service worker.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = "1";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const { createMockGithubRoutes } = require("./mock-github-routes");
const {
  resolveArtifactDir,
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

async function waitForCondition(checkFn, timeoutMs, describeFailure) {
  const deadline = Date.now() + (timeoutMs || 10000);
  while (Date.now() < deadline) {
    const result = await checkFn();
    if (result) return result;
    await delay(50);
  }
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

async function launchExtensionHarness(options = {}) {
  assertUnpackedExtensionExists();
  const artifactDir = resolveArtifactDir(options.artifactDir);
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

    function openPopup() {
      return openPage(`chrome-extension://${extensionId}/popup.html`);
    }

    function clearStorage() {
      return serviceWorker.evaluate(() => chrome.storage.local.clear());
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
      mock.reset();
      serviceWorkerLogs.length = 0;
    }

    async function runWithArtifacts(testName, fn, overrideArtifactDir) {
      const targetDir = overrideArtifactDir ? resolveArtifactDir(overrideArtifactDir) : artifactDir;
      try {
        return await fn();
      } catch (error) {
        await captureArtifactsSafely({
          artifactDir: targetDir,
          testName,
          error,
          trackedPages,
          mockState: mock.state,
          serviceWorkerUrl: serviceWorker.url(),
          serviceWorkerLogs,
          readStorage
        });
        throw error;
      } finally {
        await closeOpenPages();
      }
    }

    async function close() {
      await closeOpenPages();
      await context.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }

    return {
      context,
      serviceWorker,
      extensionId,
      mock,
      mockState: mock.state,
      openPage,
      openPopup,
      clearStorage,
      readStorage,
      resetState,
      closeOpenPages,
      runWithArtifacts,
      close
    };
  } catch (error) {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    throw error;
  }
}

module.exports = {
  HOST_SELECTOR,
  UNPACKED_DIR,
  shadowLocator,
  waitForCondition,
  waitForText,
  waitForInputValue,
  waitForAttribute,
  waitForBackgroundColor,
  readCardBoxes,
  readEdgeDescriptors,
  launchExtensionHarness
};
