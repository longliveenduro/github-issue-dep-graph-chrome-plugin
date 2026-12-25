importScripts("lib/url-parser.js", "lib/github-api.js", "lib/github-graphql.js", "lib/graph-builder.js");

const SUPPORTED_MESSAGE_TYPES = new Set([
  "LOAD_DEPENDENCY_GRAPH",
  "LOAD_LIST_DEPENDENCY_GRAPH",
  "CHECK_GRAPHQL_RATE_LIMIT"
]);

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

async function handleRateLimitCheck(token) {
  if (!token) {
    return { ok: false, error: "Bitte zuerst einen GitHub-Token speichern." };
  }
  const rateLimit = await GhDepGraphGraphql.fetchRateLimitGraphql(token);
  const stored = stampRateLimit(rateLimit);
  await saveRateLimitBestEffort(stored);
  return { ok: true, rateLimit: stored };
}

async function handleGraphLoad(message, settings) {
  const options = { preferGraphql: settings.loadMode !== "rest" };
  const result = message.type === "LOAD_DEPENDENCY_GRAPH"
    ? await GhDepGraphBuilder.buildDependencyGraph(message.repo, settings.token, options)
    : await GhDepGraphBuilder.buildListDependencyGraph(message.repo, settings.token, options);
  if (result && result.rateLimit) {
    await saveRateLimitBestEffort(stampRateLimit(result.rateLimit));
  }
  return result;
}

async function handleMessage(message) {
  const settings = await getSettings();
  if (message.type === "CHECK_GRAPHQL_RATE_LIMIT") {
    return handleRateLimitCheck(settings.token);
  }
  return handleGraphLoad(message, settings);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !SUPPORTED_MESSAGE_TYPES.has(message.type)) return undefined;

  handleMessage(message).then(sendResponse).catch((error) => {
    sendResponse({ ok: false, error: (error && error.message) || "Unbekannter Fehler" });
  });
  return true;
});
