importScripts("lib/url-parser.js", "lib/github-api.js", "lib/github-graphql.js", "lib/graph-builder.js");

async function getToken() {
  const stored = await chrome.storage.local.get("githubToken");
  return typeof stored.githubToken === "string" ? stored.githubToken.trim() : "";
}

async function handleMessage(message) {
  const token = await getToken();
  if (message.type === "LOAD_DEPENDENCY_GRAPH") {
    return GhDepGraphBuilder.buildDependencyGraph(message.repo, token);
  }
  return GhDepGraphBuilder.buildListDependencyGraph(message.repo, token);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message) return undefined;
  const isDetail = message.type === "LOAD_DEPENDENCY_GRAPH";
  const isList = message.type === "LOAD_LIST_DEPENDENCY_GRAPH";
  if (!isDetail && !isList) return undefined;

  handleMessage(message).then(sendResponse).catch((error) => {
    sendResponse({ ok: false, error: (error && error.message) || "Unbekannter Fehler" });
  });
  return true;
});
