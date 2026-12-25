((globalScope) => {
  const DETAIL_MAX_DEPTH = 4;
  const DETAIL_MAX_NODES = 50;
  const LIST_MAX_PAGES = 2;
  const LIST_MAX_ISSUES = 200;
  const LIST_MAX_DEP_REQUESTS = 40;
  const LIST_MAX_NODES = 100;
  const CONCURRENCY = 6;
  const VALID_REPO_PART = /^[A-Za-z0-9_.-]+$/;

  function getApi() {
    if (typeof require === "function") return require("./github-api.js");
    return globalScope.GhDepGraphApi;
  }

  function getUrlHelper() {
    if (typeof require === "function") return require("./url-parser.js");
    return globalScope.GhDepGraphUrl;
  }

  function validateRepoBase(repo) {
    if (!repo || typeof repo.owner !== "string" || typeof repo.name !== "string") {
      throw new Error("Repository konnte nicht aus der GitHub-URL gelesen werden.");
    }
    if (!VALID_REPO_PART.test(repo.owner) || !VALID_REPO_PART.test(repo.name)) {
      throw new Error("Ungültiger Repository-Name.");
    }
  }

  function validateIssueRepo(repo) {
    validateRepoBase(repo);
    if (!/^\d+$/.test(String(repo.number))) {
      throw new Error("Ungültige Issue-Nummer.");
    }
  }

  function validateListRepo(repo) {
    validateRepoBase(repo);
    if (repo.query !== undefined && typeof repo.query !== "string") {
      throw new Error("Ungültiger Suchfilter.");
    }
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
      // Use fallback repository for incomplete API responses.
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

  async function mapWithConcurrency(items, limit, worker) {
    if (items.length === 0) return [];
    const results = new Array(items.length);
    let nextIndex = 0;
    const workerCount = Math.min(limit, items.length);

    async function runWorker() {
      while (nextIndex < items.length) {
        const current = nextIndex;
        nextIndex += 1;
        results[current] = await worker(items[current], current);
      }
    }

    const workers = [];
    for (let i = 0; i < workerCount; i += 1) {
      workers.push(runWorker());
    }
    await Promise.all(workers);
    return results;
  }

  function addDirectedEdge(edges, fromId, toId) {
    const edgeId = `${fromId}->${toId}`;
    if (!edges.has(edgeId)) {
      edges.set(edgeId, { from: fromId, to: toId });
    }
  }

  function recordDetailNeighbor(state, candidate, edgeFromId, edgeToId) {
    addDirectedEdge(state.edges, edgeFromId, edgeToId);
    if (state.nodes.has(candidate.id)) return;
    if (state.nodes.size >= state.maxNodes) {
      state.truncated = true;
      return;
    }
    state.nodes.set(candidate.id, candidate);
    state.nextFrontier.push(candidate);
  }

  function mergeDetailBatch(state, entry) {
    const node = entry.node;
    const fallbackRepo = { owner: node.owner, name: node.repo };
    for (const dependency of entry.blockedBy) {
      const candidate = nodeFromIssue(dependency, fallbackRepo, node.depth - 1);
      recordDetailNeighbor(state, candidate, candidate.id, node.id);
    }
    for (const dependent of entry.blocking) {
      const candidate = nodeFromIssue(dependent, fallbackRepo, node.depth + 1);
      recordDetailNeighbor(state, candidate, node.id, candidate.id);
    }
  }

  async function fetchDetailNodeDependencies(api, node, token, fetchImpl) {
    const [blockedBy, blocking] = await Promise.all([
      api.fetchDependencies(node, "blocked_by", token, fetchImpl),
      api.fetchDependencies(node, "blocking", token, fetchImpl)
    ]);
    return { node, blockedBy, blocking };
  }

  function readDetailOptions(options) {
    const opts = options || {};
    return {
      fetchImpl: opts.fetchImpl,
      maxDepth: opts.maxDepth || DETAIL_MAX_DEPTH,
      maxNodes: opts.maxNodes || DETAIL_MAX_NODES
    };
  }

  async function buildDependencyGraph(repo, token, options) {
    validateIssueRepo(repo);
    const api = getApi();
    const { fetchImpl, maxDepth, maxNodes } = readDetailOptions(options);

    const owner = encodeURIComponent(repo.owner);
    const name = encodeURIComponent(repo.name);
    const rootUrl = `${api.API_ROOT}/repos/${owner}/${name}/issues/${repo.number}`;
    const rootIssue = await api.getJson(rootUrl, token, fetchImpl);
    const root = nodeFromIssue(rootIssue, repo, 0);

    const state = {
      nodes: new Map([[root.id, root]]),
      edges: new Map(),
      nextFrontier: [],
      truncated: false,
      maxNodes
    };

    let frontier = [root];
    for (let depth = 0; depth < maxDepth && frontier.length > 0; depth += 1) {
      const batch = await mapWithConcurrency(
        frontier,
        CONCURRENCY,
        (node) => fetchDetailNodeDependencies(api, node, token, fetchImpl)
      );
      state.nextFrontier = [];
      for (const entry of batch) {
        mergeDetailBatch(state, entry);
      }
      frontier = state.nextFrontier;
    }

    if (frontier.length > 0) state.truncated = true;
    const nodeList = Array.from(state.nodes.values());
    return {
      ok: true,
      mode: "issue",
      rootId: root.id,
      nodes: nodeList,
      edges: Array.from(state.edges.values()),
      blockedByCount: nodeList.filter((node) => node.depth < 0).length,
      blockingCount: nodeList.filter((node) => node.depth > 0).length,
      truncated: state.truncated,
      limits: { maxDepth, maxNodes }
    };
  }

  function summaryCount(summary, totalKey, openKey) {
    if (!summary || typeof summary !== "object") return null;
    if (typeof summary[totalKey] === "number") return summary[totalKey];
    if (typeof summary[openKey] === "number") return summary[openKey];
    return null;
  }

  function needsBlockedByFetch(summary) {
    const count = summaryCount(summary, "total_blocked_by", "blocked_by");
    return count === null || count > 0;
  }

  function needsBlockingFetch(summary, discoveredCount) {
    const count = summaryCount(summary, "total_blocking", "blocking");
    return count === null || count > discoveredCount;
  }

  function takeBudgeted(items, remaining) {
    if (items.length <= remaining) return { selected: items, truncated: false };
    return { selected: items.slice(0, Math.max(0, remaining)), truncated: true };
  }

  function isExternalRepo(node, repo) {
    return node.owner !== repo.owner || node.repo !== repo.name;
  }

  function createContextNode(issue, fallbackRepo, rootRepo) {
    const node = nodeFromIssue(issue, fallbackRepo, 0);
    node.inFilter = false;
    node.isExternal = isExternalRepo(node, rootRepo);
    return node;
  }

  function ensureConnectedNode(state, candidate) {
    if (state.connectedNodes.has(candidate.id)) return true;
    if (state.connectedNodes.size >= state.maxNodes) {
      state.truncated = true;
      return false;
    }
    const listed = state.listedNodes.get(candidate.id);
    state.connectedNodes.set(candidate.id, listed || candidate);
    return true;
  }

  function incrementCounter(map, key) {
    map.set(key, (map.get(key) || 0) + 1);
  }

  function registerEdgeAndNodes(state, sourceNode, targetNode) {
    const hasSource = state.connectedNodes.has(sourceNode.id);
    const hasTarget = state.connectedNodes.has(targetNode.id);
    const needed = (hasSource ? 0 : 1) + (hasTarget ? 0 : 1);
    if (state.connectedNodes.size + needed > state.maxNodes) {
      state.truncated = true;
      return false;
    }
    ensureConnectedNode(state, sourceNode);
    ensureConnectedNode(state, targetNode);
    addDirectedEdge(state.edges, sourceNode.id, targetNode.id);
    return true;
  }

  function mergeBlockedByResults(state, entries) {
    for (const entry of entries) {
      const target = entry.node;
      const fallbackRepo = { owner: target.owner, name: target.repo };
      for (const rawBlocker of entry.items) {
        const blocker = state.listedNodes.get(nodeFromIssue(rawBlocker, fallbackRepo, 0).id)
          || createContextNode(rawBlocker, fallbackRepo, state.repo);
        if (registerEdgeAndNodes(state, blocker, target)) {
          incrementCounter(state.discoveredOutgoing, blocker.id);
        }
      }
    }
  }

  function mergeBlockingResults(state, entries) {
    for (const entry of entries) {
      const source = entry.node;
      const fallbackRepo = { owner: source.owner, name: source.repo };
      for (const rawTarget of entry.items) {
        const target = state.listedNodes.get(nodeFromIssue(rawTarget, fallbackRepo, 0).id)
          || createContextNode(rawTarget, fallbackRepo, state.repo);
        registerEdgeAndNodes(state, source, target);
      }
    }
  }

  async function fetchListIssues(api, urlHelper, repo, token, opts) {
    const query = typeof repo.query === "string" ? repo.query.trim() : "";
    const classification = urlHelper.classifyListQuery(query);
    const apiOpts = {
      fetchImpl: opts.fetchImpl,
      maxPages: opts.maxPages,
      maxItems: opts.maxIssues
    };
    if (classification.strategy === "rest") {
      return api.fetchRepoIssues(repo.owner, repo.name, classification.state, token, apiOpts);
    }
    const searchQuery = urlHelper.buildSearchQuery(repo.owner, repo.name, query);
    return api.fetchSearchIssues(searchQuery, token, apiOpts);
  }

  function indexListedIssues(rawIssues, repo) {
    const listedNodes = new Map();
    const summaryById = new Map();
    for (const rawIssue of rawIssues) {
      const node = nodeFromIssue(rawIssue, repo, 0);
      node.inFilter = true;
      node.isExternal = false;
      listedNodes.set(node.id, node);
      summaryById.set(node.id, rawIssue.issue_dependencies_summary || null);
    }
    return { listedNodes, summaryById };
  }

  function sortByNumber(nodes) {
    return nodes.slice().sort((a, b) => a.number - b.number);
  }

  function readListOptions(options) {
    const opts = options || {};
    return {
      fetchImpl: opts.fetchImpl,
      maxPages: opts.maxPages || LIST_MAX_PAGES,
      maxIssues: opts.maxIssues || LIST_MAX_ISSUES,
      maxDepRequests: opts.maxDepRequests || LIST_MAX_DEP_REQUESTS,
      maxNodes: opts.maxNodes || LIST_MAX_NODES
    };
  }

  async function fetchDirectionBatch(api, selected, direction, token, fetchImpl) {
    return mapWithConcurrency(selected, CONCURRENCY, async (node) => ({
      node,
      items: await api.fetchDependencies(node, direction, token, fetchImpl)
    }));
  }

  function summarizeListResult(state, repo, query, opts) {
    const connected = Array.from(state.connectedNodes.values());
    const isolated = sortByNumber(
      Array.from(state.listedNodes.values()).filter((node) => !state.connectedNodes.has(node.id))
    );
    const contextCount = connected.filter((node) => !node.inFilter).length;
    return {
      ok: true,
      mode: "list",
      repo: { owner: repo.owner, name: repo.name },
      query,
      nodes: connected,
      edges: Array.from(state.edges.values()),
      isolatedNodes: isolated,
      listedCount: state.listedNodes.size,
      connectedCount: connected.length,
      contextCount,
      isolatedCount: isolated.length,
      truncated: state.truncated,
      limits: {
        maxPages: opts.maxPages,
        maxIssues: opts.maxIssues,
        maxDepRequests: opts.maxDepRequests,
        maxNodes: opts.maxNodes
      }
    };
  }

  async function buildListDependencyGraph(repo, token, options) {
    validateListRepo(repo);
    const api = getApi();
    const urlHelper = getUrlHelper();
    const opts = readListOptions(options);
    const query = typeof repo.query === "string" ? repo.query.trim() : "";

    const loaded = await fetchListIssues(api, urlHelper, repo, token, opts);
    const { listedNodes, summaryById } = indexListedIssues(loaded.issues, repo);
    const state = {
      repo,
      listedNodes,
      summaryById,
      connectedNodes: new Map(),
      edges: new Map(),
      discoveredOutgoing: new Map(),
      maxNodes: opts.maxNodes,
      truncated: loaded.truncated
    };

    const allListed = Array.from(listedNodes.values());
    const blockedByCandidates = allListed.filter((node) => needsBlockedByFetch(summaryById.get(node.id)));
    const blockedByBudget = takeBudgeted(blockedByCandidates, opts.maxDepRequests);
    if (blockedByBudget.truncated) state.truncated = true;
    const blockedByResults = await fetchDirectionBatch(
      api, blockedByBudget.selected, "blocked_by", token, opts.fetchImpl
    );
    mergeBlockedByResults(state, blockedByResults);

    const remainingRequests = opts.maxDepRequests - blockedByBudget.selected.length;
    const blockingCandidates = allListed.filter(
      (node) => needsBlockingFetch(summaryById.get(node.id), state.discoveredOutgoing.get(node.id) || 0)
    );
    const blockingBudget = takeBudgeted(blockingCandidates, remainingRequests);
    if (blockingBudget.truncated) state.truncated = true;
    const blockingResults = await fetchDirectionBatch(
      api, blockingBudget.selected, "blocking", token, opts.fetchImpl
    );
    mergeBlockingResults(state, blockingResults);

    return summarizeListResult(state, repo, query, opts);
  }

  const api = {
    DETAIL_MAX_DEPTH,
    DETAIL_MAX_NODES,
    LIST_MAX_PAGES,
    LIST_MAX_ISSUES,
    LIST_MAX_DEP_REQUESTS,
    LIST_MAX_NODES,
    validateIssueRepo,
    validateListRepo,
    repositoryFromIssue,
    nodeFromIssue,
    buildDependencyGraph,
    buildListDependencyGraph
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    globalScope.GhDepGraphBuilder = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
