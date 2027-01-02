importScripts("lib/url-parser.js", "lib/github-api.js", "lib/github-graphql.js", "lib/graph-builder.js", "lib/graph-cache.js");

const SUPPORTED_MESSAGE_TYPES = new Set([
  "LOAD_DEPENDENCY_GRAPH",
  "LOAD_LIST_DEPENDENCY_GRAPH",
  "CHECK_GRAPHQL_RATE_LIMIT"
]);

const graphCache = GhDepGraphCache.createGraphCache();

function clearGraphCache() {
  graphCache.clear();
}

function ignoreError() {
  // Best-effort telemetry and progress notifications must not break graph loading.
}

function normalizeLoadMode(value) {
  return value === "rest" ? "rest" : "auto";
}

async function getSettings() {
  const stored = await chrome.storage.local.get(["githubToken", "loadMode"]);
  return {
    token: typeof stored.githubToken === "string" ? stored.githubToken.trim() : "",
    loadMode: normalizeLoadMode(stored.loadMode)
  };
}

function stampRateLimit(rateLimit) {
  return Object.assign({}, rateLimit, { updatedAt: new Date().toISOString() });
}

async function saveRateLimitBestEffort(entry) {
  try {
    await chrome.storage.local.set({ graphqlRateLimit: entry });
  } catch (_) {
    // Telemetry persistence must not break graph loading or rate-limit checks.
  }
}

async function maybeSaveRateLimit(result) {
  if (result && result.rateLimit) {
    await saveRateLimitBestEffort(stampRateLimit(result.rateLimit));
  }
}

function maybeCacheResult(cacheKey, result) {
  if (result && result.ok === true) {
    graphCache.set(cacheKey, result);
  }
}

function formatCachedResult(hit) {
  return Object.assign({}, hit.value, {
    cached: true,
    cachedAt: new Date(hit.cachedAt).toISOString(),
    cacheAgeMs: hit.ageMs
  });
}

function readCachedGraph(cacheKey, message) {
  if (message.forceRefresh) return null;
  const hit = graphCache.get(cacheKey);
  return hit ? formatCachedResult(hit) : null;
}

function hasTabsSendMessage() {
  return Boolean(chrome.tabs && typeof chrome.tabs.sendMessage === "function");
}

function senderTabId(sender) {
  const tab = sender && sender.tab;
  return tab && typeof tab.id === "number" ? tab.id : null;
}

function senderFrameOptions(sender) {
  return sender && typeof sender.frameId === "number"
    ? { frameId: sender.frameId }
    : undefined;
}

function safeCatchPromise(maybePromise) {
  if (maybePromise && typeof maybePromise.catch === "function") {
    maybePromise.catch(ignoreError);
  }
}

function sendProgressToTab(tabId, frameOptions, payload) {
  try {
    const result = frameOptions
      ? chrome.tabs.sendMessage(tabId, payload, frameOptions)
      : chrome.tabs.sendMessage(tabId, payload);
    safeCatchPromise(result);
  } catch (_) {
    // Tab may have navigated or closed while the load was still in flight.
  }
}

function canReportProgress(message, tabId) {
  return hasTabsSendMessage() && tabId !== null && message.requestId !== undefined;
}

function createProgressReporter(message, sender) {
  const tabId = senderTabId(sender);
  if (!canReportProgress(message, tabId)) return undefined;
  const frameOptions = senderFrameOptions(sender);
  const requestId = message.requestId;
  const pageKey = message.pageKey || "";
  return (progress) => {
    sendProgressToTab(tabId, frameOptions, {
      type: "GRAPH_LOAD_PROGRESS",
      requestId,
      pageKey,
      progress
    });
  };
}

function buildLoadOptions(settings, onProgress) {
  const options = { preferGraphql: settings.loadMode !== "rest" };
  if (onProgress) options.onProgress = onProgress;
  return options;
}

function runGraphBuilder(message, token, options) {
  return message.type === "LOAD_DEPENDENCY_GRAPH"
    ? GhDepGraphBuilder.buildDependencyGraph(message.repo, token, options)
    : GhDepGraphBuilder.buildListDependencyGraph(message.repo, token, options);
}

async function handleRateLimitCheck(token) {
  if (!token) {
    return { ok: false, error: "Bitte zuerst einen GitHub-Token speichern." };
  }
  const rateLimit = await GhDepGraphGraphql.fetchRateLimitGraphql(token);
  const stored = stampRateLimit(rateLimit);
  await saveRateLimitBestEffort(stored);
  return { ok: true, rateLimit: stored };
}

async function handleGraphLoad(message, settings, sender) {
  const cacheKey = GhDepGraphCache.buildCacheKey(message, settings);
  const cached = readCachedGraph(cacheKey, message);
  if (cached) return cached;

  const options = buildLoadOptions(settings, createProgressReporter(message, sender));
  const result = await runGraphBuilder(message, settings.token, options);
  await maybeSaveRateLimit(result);
  maybeCacheResult(cacheKey, result);
  return result;
}

async function handleMessage(message, sender) {
  const settings = await getSettings();
  if (message.type === "CHECK_GRAPHQL_RATE_LIMIT") {
    return handleRateLimitCheck(settings.token);
  }
  return handleGraphLoad(message, settings, sender);
}

function handleStorageChange(changes, areaName) {
  if (areaName === "local" && changes && changes.githubToken) {
    clearGraphCache();
  }
}

function registerStorageChangeListener() {
  const storage = chrome.storage;
  if (storage && storage.onChanged && typeof storage.onChanged.addListener === "function") {
    storage.onChanged.addListener(handleStorageChange);
  }
}

registerStorageChangeListener();

function sendErrorResponse(sendResponse, error) {
  sendResponse({ ok: false, error: (error && error.message) || "Unbekannter Fehler" });
}

async function dispatchRuntimeMessage(message, sender, sendResponse) {
  try {
    sendResponse(await handleMessage(message, sender));
  } catch (error) {
    sendErrorResponse(sendResponse, error);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !SUPPORTED_MESSAGE_TYPES.has(message.type)) return undefined;

  dispatchRuntimeMessage(message, sender, sendResponse);
  return true;
});
