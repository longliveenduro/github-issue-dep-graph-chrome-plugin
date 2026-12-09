const API_ROOT = "https://api.github.com";
const API_VERSION = "2026-03-10";
const MAX_DEPTH = 4;
const MAX_NODES = 50;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== "LOAD_DEPENDENCY_GRAPH") return undefined;

  buildDependencyGraph(message.repo).then(sendResponse).catch((error) => {
    sendResponse({ ok: false, error: error?.message || "Unbekannter Fehler" });
  });
  return true;
});

function validateRepo(repo) {
  if (!repo || typeof repo.owner !== "string" || typeof repo.name !== "string") {
    throw new Error("Repository konnte nicht aus der GitHub-URL gelesen werden.");
  }
  if (!/^\d+$/.test(String(repo.number))) {
    throw new Error("Ungültige Issue-Nummer.");
  }
  const validPart = /^[A-Za-z0-9_.-]+$/;
  if (!validPart.test(repo.owner) || !validPart.test(repo.name)) {
    throw new Error("Ungültiger Repository-Name.");
  }
}

async function getToken() {
  const stored = await chrome.storage.local.get("githubToken");
  return typeof stored.githubToken === "string" ? stored.githubToken.trim() : "";
}

function headersFor(token) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function apiGet(url, token) {
  const response = await fetch(url, { method: "GET", headers: headersFor(token) });
  if (!response.ok) {
    let message = `GitHub-API-Fehler (${response.status}).`;
    if (response.status === 401) {
      message = "GitHub hat den Token abgelehnt. Bitte den Token in den Erweiterungsoptionen prüfen.";
    } else if (response.status === 403) {
      const remaining = response.headers.get("X-RateLimit-Remaining");
      message = remaining === "0"
        ? "GitHub-API-Limit erreicht. Bitte später erneut versuchen oder einen Token hinterlegen."
        : "Zugriff verweigert. Für private Repositories benötigt der Token mindestens Issues: Read-only.";
    } else if (response.status === 404) {
      message = "Issue oder Repository nicht gefunden. Bei privaten Repositories bitte einen passenden Token hinterlegen.";
    } else if (response.status === 410) {
      message = "GitHub stellt diesen Abhängigkeits-Endpunkt für diese Ressource nicht bereit (410).";
    }
    throw new Error(message);
  }
  return response;
}

async function getJson(url, token) {
  const response = await apiGet(url, token);
  return response.json();
}

async function getAllPages(url, token) {
  const results = [];
  let nextUrl = url;
  while (nextUrl) {
    const response = await apiGet(nextUrl, token);
    const page = await response.json();
    if (Array.isArray(page)) results.push(...page);
    const link = response.headers.get("Link") || "";
    const nextMatch = link.match(/<([^>]+)>;\s*rel="next"/);
    nextUrl = nextMatch ? nextMatch[1] : null;
    if (results.length >= 1000) break;
  }
  return results;
}

function repositoryFromIssue(issue, fallback) {
  try {
    const url = new URL(issue.repository_url);
    if (url.hostname !== "api.github.com") throw new Error("Unexpected API host");
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length >= 3 && parts[0] === "repos") {
      return { owner: parts[1], name: parts[2] };
    }
  } catch (_) {
    // Use the current repository for older or incomplete API responses.
  }
  return fallback;
}

function nodeFromIssue(issue, fallbackRepo, depth) {
  const repository = repositoryFromIssue(issue, fallbackRepo);
  const number = Number(issue.number);
  const owner = repository.owner;
  const name = repository.name;
  return {
    id: `${owner}/${name}#${number}`,
    owner,
    repo: name,
    number,
    title: issue.title || `Issue #${number}`,
    state: issue.state || "open",
    htmlUrl: issue.html_url || `https://github.com/${owner}/${name}/issues/${number}`,
    depth,
    isPullRequest: Boolean(issue.pull_request)
  };
}

function dependenciesUrl(node, direction) {
  if (direction !== "blocked_by" && direction !== "blocking") {
    throw new Error("Ungültige Abhängigkeitsrichtung.");
  }
  return `${API_ROOT}/repos/${encodeURIComponent(node.owner)}/${encodeURIComponent(node.repo)}/issues/${node.number}/dependencies/${direction}?per_page=100`;
}

async function blockedByFor(node, token) {
  return getAllPages(dependenciesUrl(node, "blocked_by"), token);
}

async function blockingFor(node, token) {
  return getAllPages(dependenciesUrl(node, "blocking"), token);
}

async function buildDependencyGraph(repo) {
  validateRepo(repo);
  const token = await getToken();
  const rootUrl = `${API_ROOT}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues/${repo.number}`;
  const rootIssue = await getJson(rootUrl, token);
  const root = nodeFromIssue(rootIssue, repo, 0);
  const nodes = new Map([[root.id, root]]);
  const edges = new Map();
  let frontier = [root];
  let truncated = false;

  // Traverse both sides of the current issue. Negative depths are blockers
  // (above the root); positive depths are issues blocked by the root (below it).
  for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0; depth += 1) {
    const dependencyLists = await Promise.all(frontier.map(async (node) => {
      const [blockedBy, blocking] = await Promise.all([
        blockedByFor(node, token),
        blockingFor(node, token)
      ]);
      return { node, blockedBy, blocking };
    }));
    const nextFrontier = [];

    for (const { node, blockedBy, blocking } of dependencyLists) {
      for (const dependency of blockedBy) {
        const candidate = nodeFromIssue(
          dependency,
          { owner: node.owner, name: node.repo },
          node.depth - 1
        );
        const edgeId = `${candidate.id}->${node.id}`;
        if (!edges.has(edgeId)) edges.set(edgeId, { from: candidate.id, to: node.id });

        if (!nodes.has(candidate.id)) {
          if (nodes.size >= MAX_NODES) {
            truncated = true;
            continue;
          }
          nodes.set(candidate.id, candidate);
          nextFrontier.push(candidate);
        }
      }

      for (const dependent of blocking) {
        const candidate = nodeFromIssue(
          dependent,
          { owner: node.owner, name: node.repo },
          node.depth + 1
        );
        const edgeId = `${node.id}->${candidate.id}`;
        if (!edges.has(edgeId)) edges.set(edgeId, { from: node.id, to: candidate.id });

        if (!nodes.has(candidate.id)) {
          if (nodes.size >= MAX_NODES) {
            truncated = true;
            continue;
          }
          nodes.set(candidate.id, candidate);
          nextFrontier.push(candidate);
        }
      }
    }
    frontier = nextFrontier;
  }

  // A non-empty frontier after the final traversal means there may be more
  // levels beyond the configured depth limit.
  if (frontier.length > 0) truncated = true;

  const nodeList = Array.from(nodes.values());
  return {
    ok: true,
    rootId: root.id,
    nodes: nodeList,
    edges: Array.from(edges.values()),
    blockedByCount: nodeList.filter((node) => node.depth < 0).length,
    blockingCount: nodeList.filter((node) => node.depth > 0).length,
    truncated,
    limits: { maxDepth: MAX_DEPTH, maxNodes: MAX_NODES }
  };
}
