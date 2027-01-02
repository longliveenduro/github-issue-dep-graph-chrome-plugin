((globalScope) => {
  const DETAIL_MAX_DEPTH = 4;
  const DETAIL_MAX_NODES = 50;
  const LIST_MAX_PAGES = 2;
  const LIST_MAX_ISSUES = 200;
  const LIST_MAX_DEP_REQUESTS = 40;
  const LIST_MAX_NODES = 100;
  const GRAPHQL_LIST_MAX_PAGES = 5;
  const GRAPHQL_LIST_MAX_ISSUES = 500;
  const GRAPHQL_LIST_MAX_BATCH_REQUESTS = 20;
  const GRAPHQL_LIST_MAX_NODES = 200;
  const GRAPHQL_DETAIL_MAX_BATCH_REQUESTS = 20;
  const GRAPHQL_DEP_BATCH_SIZE = 25;
  const GRAPHQL_DEP_PAGE_SIZE = 50;
  const GRAPHQL_BATCH_CONCURRENCY = 3;
  const MAX_FALLBACK_REASON_LENGTH = 160;
  const CONCURRENCY = 6;
  const VALID_REPO_PART = /^[A-Za-z0-9_.-]+$/;

  function getApi() {
    if (typeof require === "function") return require("./github-api.js");
    return globalScope.GhDepGraphApi;
  }

  function getGraphql() {
    if (typeof require === "function") return require("./github-graphql.js");
    return globalScope.GhDepGraphGraphql;
  }

  function getUrlHelper() {
    if (typeof require === "function") return require("./url-parser.js");
    return globalScope.GhDepGraphUrl;
  }

  function shouldUseGraphql(token, options) {
    const hasToken = typeof token === "string" && token.trim().length > 0;
    return hasToken && (!options || options.preferGraphql !== false);
  }

  function isFatalAuthError(error) {
    return Boolean(error && (error.isAuthError || error.status === 401));
  }

  function formatFallbackReason(error) {
    const raw = error && typeof error.message === "string" ? error.message.trim() : "";
    if (!raw) return "GraphQL-Anfrage fehlgeschlagen";
    return raw.length > MAX_FALLBACK_REASON_LENGTH
      ? `${raw.slice(0, MAX_FALLBACK_REASON_LENGTH - 1)}…`
      : raw;
  }

  function isManualRestMode(options) {
    return Boolean(options && options.preferGraphql === false);
  }

  function emitProgress(onProgress, payload) {
    if (typeof onProgress !== "function") return;
    try {
      onProgress(payload);
    } catch (_) {
      // Progress reporting must not abort graph loading.
    }
  }

  function makePageProgressCallback(onProgress, apiMode) {
    if (typeof onProgress !== "function") return undefined;
    return (info) => {
      emitProgress(onProgress, Object.assign({ phase: "issues", apiMode }, info));
    };
  }

  function createBatchProgress(onProgress, meta, total) {
    let completed = 0;
    const emit = () => emitProgress(onProgress, Object.assign({}, meta, { completed, total }));
    emit();
    return () => {
      completed += 1;
      emit();
    };
  }

  async function mapBatchesWithProgress(items, concurrency, worker, onProgress, meta) {
    if (items.length === 0) return [];
    const tick = createBatchProgress(onProgress, meta, items.length);
    return mapWithConcurrency(items, concurrency, async (item) => {
      const result = await worker(item);
      tick();
      return result;
    });
  }

  function attachRateLimit(result, tracker) {
    const snapshot = tracker.snapshot();
    if (snapshot) result.rateLimit = snapshot;
    return result;
  }

  function progressCallbackFrom(options) {
    return options ? options.onProgress : undefined;
  }

  async function runWithGraphqlFallback(token, options, runGraphql, runRest) {
    if (!shouldUseGraphql(token, options)) {
      const restResult = await runRest();
      return Object.assign(restResult, {
        apiMode: "rest",
        fallbackUsed: false,
        manualRest: isManualRestMode(options)
      });
    }
    const tracker = getGraphql().createRateLimitTracker();
    const graphqlOptions = Object.assign({}, options, { onRateLimit: tracker.record });
    try {
      return attachRateLimit(await runGraphql(graphqlOptions), tracker);
    } catch (error) {
      if (isFatalAuthError(error)) throw error;
      emitProgress(progressCallbackFrom(options), { phase: "fallback", apiMode: "rest" });
      const restResult = await runRest();
      return attachRateLimit(
        Object.assign(restResult, {
          apiMode: "rest",
          fallbackUsed: true,
          manualRest: false,
          fallbackReason: formatFallbackReason(error)
        }),
        tracker
      );
    }
  }

  function chunkItems(items, size) {
    const chunks = [];
    for (let i = 0; i < items.length; i += size) {
      chunks.push(items.slice(i, i + size));
    }
    return chunks;
  }

  function recordGraphqlId(map, nodeId, graphqlId) {
    if (graphqlId && typeof graphqlId === "string") {
      map.set(nodeId, graphqlId);
    }
  }

  function hasRepoStrings(repo) {
    return Boolean(repo && typeof repo.owner === "string" && typeof repo.name === "string");
  }

  function validateRepoBase(repo) {
    if (!hasRepoStrings(repo)) {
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
      onProgress: opts.onProgress,
      maxDepth: opts.maxDepth || DETAIL_MAX_DEPTH,
      maxNodes: opts.maxNodes || DETAIL_MAX_NODES
    };
  }

  function mergeOptionDefaults(options, defaults) {
    const opts = options || {};
    const result = {
      fetchImpl: opts.fetchImpl,
      onRateLimit: opts.onRateLimit,
      onProgress: opts.onProgress
    };
    for (const [key, fallback] of Object.entries(defaults)) {
      result[key] = opts[key] || fallback;
    }
    return result;
  }

  function readDetailGraphqlOptions(options) {
    return mergeOptionDefaults(options, {
      maxDepth: DETAIL_MAX_DEPTH,
      maxNodes: DETAIL_MAX_NODES,
      maxBatchRequests: GRAPHQL_DETAIL_MAX_BATCH_REQUESTS,
      batchSize: GRAPHQL_DEP_BATCH_SIZE,
      depPageSize: GRAPHQL_DEP_PAGE_SIZE
    });
  }

  function formatDetailResult(root, state, limits, apiMode) {
    const nodeList = Array.from(state.nodes.values());
    const result = {
      ok: true,
      mode: "issue",
      rootId: root.id,
      nodes: nodeList,
      edges: Array.from(state.edges.values()),
      blockedByCount: nodeList.filter((node) => node.depth < 0).length,
      blockingCount: nodeList.filter((node) => node.depth > 0).length,
      truncated: state.truncated,
      limits
    };
    if (apiMode === "graphql") {
      result.apiMode = "graphql";
      result.fallbackUsed = false;
      result.manualRest = false;
    }
    return result;
  }

  function canPaginateConnection(graphqlId, conn, remaining) {
    return Boolean(graphqlId && conn.pageInfo.endCursor && remaining > 0);
  }

  async function expandConnectionPages(graphql, graphqlId, direction, conn, context) {
    const items = conn.items.slice();
    if (!conn.pageInfo.hasNextPage) return items;
    if (!canPaginateConnection(graphqlId, conn, context.budget.remaining)) {
      context.state.truncated = true;
      return items;
    }
    const extra = await graphql.fetchNodeDependencyPagesGraphql(
      graphqlId,
      direction,
      conn.pageInfo.endCursor,
      context.token,
      {
        fetchImpl: context.opts.fetchImpl,
        onRateLimit: context.opts.onRateLimit,
        maxPages: context.budget.remaining,
        fallbackRepo: context.fallbackRepo
      }
    );
    context.budget.remaining -= extra.pagesUsed;
    if (extra.truncated) context.state.truncated = true;
    items.push(...extra.items);
    return items;
  }

  function mergeDetailBatchGraphql(state, graphqlIdByNodeId, entry) {
    const node = entry.node;
    const fallbackRepo = { owner: node.owner, name: node.repo };
    for (const dependency of entry.blockedBy) {
      const candidate = nodeFromIssue(dependency, fallbackRepo, node.depth - 1);
      recordGraphqlId(graphqlIdByNodeId, candidate.id, dependency.graphqlId);
      recordDetailNeighbor(state, candidate, candidate.id, node.id);
    }
    for (const dependent of entry.blocking) {
      const candidate = nodeFromIssue(dependent, fallbackRepo, node.depth + 1);
      recordGraphqlId(graphqlIdByNodeId, candidate.id, dependent.graphqlId);
      recordDetailNeighbor(state, candidate, node.id, candidate.id);
    }
  }

  function collectFrontierIds(nodes, graphqlIdByNodeId, state) {
    const ids = [];
    const nodeByGraphqlId = new Map();
    for (const node of nodes) {
      const graphqlId = graphqlIdByNodeId.get(node.id);
      if (!graphqlId) {
        state.truncated = true;
        continue;
      }
      ids.push(graphqlId);
      nodeByGraphqlId.set(graphqlId, node);
    }
    return { ids, nodeByGraphqlId };
  }

  function takeBudgetedChunks(ids, batchSize, budget, state) {
    const chunks = chunkItems(ids, batchSize);
    const budgeted = takeBudgeted(chunks, budget.remaining);
    if (budgeted.truncated) state.truncated = true;
    budget.remaining -= budgeted.selected.length;
    return budgeted.selected;
  }

  async function expandDetailBatchEntry(graphql, entry, nodeByGraphqlId, context) {
    const node = nodeByGraphqlId.get(entry.graphqlId);
    if (!node) return null;
    const entryContext = Object.assign({}, context, {
      fallbackRepo: { owner: node.owner, name: node.repo }
    });
    const [blockedBy, blocking] = await Promise.all([
      expandConnectionPages(graphql, entry.graphqlId, "blockedBy", entry.blockedBy, entryContext),
      expandConnectionPages(graphql, entry.graphqlId, "blocking", entry.blocking, entryContext)
    ]);
    return { node, blockedBy, blocking };
  }

  async function buildDependencyGraphRest(repo, token, options) {
    const api = getApi();
    const { fetchImpl, onProgress, maxDepth, maxNodes } = readDetailOptions(options);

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
    emitProgress(onProgress, {
      phase: "detail_root",
      apiMode: "rest",
      number: root.number,
      discoveredCount: state.nodes.size
    });

    let frontier = [root];
    for (let depth = 0; depth < maxDepth && frontier.length > 0; depth += 1) {
      const meta = {
        phase: "detail_batches",
        apiMode: "rest",
        depth: depth + 1,
        maxDepth,
        discoveredCount: state.nodes.size
      };
      const batch = await mapBatchesWithProgress(
        frontier,
        CONCURRENCY,
        (node) => fetchDetailNodeDependencies(api, node, token, fetchImpl),
        onProgress,
        meta
      );
      state.nextFrontier = [];
      for (const entry of batch) {
        mergeDetailBatch(state, entry);
      }
      frontier = state.nextFrontier;
    }

    if (frontier.length > 0) state.truncated = true;
    return formatDetailResult(root, state, { maxDepth, maxNodes }, "rest");
  }

  async function fetchDetailFrontier(graphql, frontier, graphqlIdByNodeId, state, context, depth) {
    const { ids, nodeByGraphqlId } = collectFrontierIds(frontier, graphqlIdByNodeId, state);
    const chunks = takeBudgetedChunks(ids, context.opts.batchSize, context.budget, state);
    if (chunks.length === 0) return [];
    const meta = {
      phase: "detail_batches",
      apiMode: "graphql",
      depth,
      maxDepth: context.opts.maxDepth,
      discoveredCount: state.nodes.size
    };
    const batchPages = await mapBatchesWithProgress(
      chunks,
      GRAPHQL_BATCH_CONCURRENCY,
      (chunk) => graphql.fetchBatchDependenciesGraphql(chunk, "both", context.token, context.opts),
      context.opts.onProgress,
      meta
    );
    const expanded = [];
    for (const rawEntry of batchPages.flat()) {
      const entry = await expandDetailBatchEntry(graphql, rawEntry, nodeByGraphqlId, context);
      if (entry) expanded.push(entry);
    }
    return expanded;
  }

  async function buildDependencyGraphGraphql(repo, token, options) {
    const graphql = getGraphql();
    const opts = readDetailGraphqlOptions(options);
    const rootData = await graphql.fetchDetailRootGraphql(repo.owner, repo.name, repo.number, token, opts);
    const root = nodeFromIssue(rootData.issue, repo, 0);
    const graphqlIdByNodeId = new Map();
    recordGraphqlId(graphqlIdByNodeId, root.id, rootData.issue.graphqlId);

    const state = {
      nodes: new Map([[root.id, root]]),
      edges: new Map(),
      nextFrontier: [],
      truncated: false,
      maxNodes: opts.maxNodes
    };
    emitProgress(opts.onProgress, {
      phase: "detail_root",
      apiMode: "graphql",
      number: root.number,
      discoveredCount: state.nodes.size
    });
    const context = {
      state,
      budget: { remaining: opts.maxBatchRequests },
      token,
      opts,
      fallbackRepo: { owner: root.owner, name: root.repo }
    };

    const [rootBlockedBy, rootBlocking] = await Promise.all([
      expandConnectionPages(graphql, rootData.issue.graphqlId, "blockedBy", rootData.blockedBy, context),
      expandConnectionPages(graphql, rootData.issue.graphqlId, "blocking", rootData.blocking, context)
    ]);
    mergeDetailBatchGraphql(state, graphqlIdByNodeId, { node: root, blockedBy: rootBlockedBy, blocking: rootBlocking });
    let frontier = state.nextFrontier;

    for (let depth = 1; depth < opts.maxDepth && frontier.length > 0; depth += 1) {
      const expanded = await fetchDetailFrontier(graphql, frontier, graphqlIdByNodeId, state, context, depth + 1);
      state.nextFrontier = [];
      for (const entry of expanded) {
        mergeDetailBatchGraphql(state, graphqlIdByNodeId, entry);
      }
      frontier = state.nextFrontier;
    }

    if (frontier.length > 0) state.truncated = true;
    return formatDetailResult(
      root,
      state,
      { maxDepth: opts.maxDepth, maxNodes: opts.maxNodes, maxBatchRequests: opts.maxBatchRequests },
      "graphql"
    );
  }

  async function buildDependencyGraph(repo, token, options) {
    validateIssueRepo(repo);
    const cleanToken = typeof token === "string" ? token.trim() : "";
    return runWithGraphqlFallback(
      cleanToken,
      options,
      (graphqlOptions) => buildDependencyGraphGraphql(repo, cleanToken, graphqlOptions),
      () => buildDependencyGraphRest(repo, cleanToken, options)
    );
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

  function mergeBlockedByTarget(state, target, rawItems) {
    const fallbackRepo = { owner: target.owner, name: target.repo };
    for (const rawBlocker of rawItems) {
      const blocker = state.listedNodes.get(nodeFromIssue(rawBlocker, fallbackRepo, 0).id)
        || createContextNode(rawBlocker, fallbackRepo, state.repo);
      if (registerEdgeAndNodes(state, blocker, target)) {
        incrementCounter(state.discoveredOutgoing, blocker.id);
      }
    }
  }

  function mergeBlockedByResults(state, entries) {
    for (const entry of entries) {
      mergeBlockedByTarget(state, entry.node, entry.items);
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
      onPage: makePageProgressCallback(opts.onProgress, "rest"),
      maxPages: opts.maxPages,
      maxItems: opts.maxIssues
    };
    if (classification.strategy === "rest") {
      return api.fetchRepoIssues(repo.owner, repo.name, classification.state, token, apiOpts);
    }
    const searchQuery = urlHelper.buildSearchQuery(repo.owner, repo.name, query);
    return api.fetchSearchIssues(searchQuery, token, apiOpts);
  }

  async function fetchListIssuesGraphql(graphql, urlHelper, repo, token, opts) {
    const query = typeof repo.query === "string" ? repo.query.trim() : "";
    const classification = urlHelper.classifyListQuery(query);
    const apiOpts = {
      fetchImpl: opts.fetchImpl,
      onRateLimit: opts.onRateLimit,
      onPage: makePageProgressCallback(opts.onProgress, "graphql"),
      maxPages: opts.maxPages,
      maxItems: opts.maxIssues
    };
    if (classification.strategy === "rest") {
      return graphql.fetchRepoIssuesGraphql(repo.owner, repo.name, classification.state, token, apiOpts);
    }
    const searchQuery = urlHelper.buildSearchQuery(repo.owner, repo.name, query);
    return graphql.fetchSearchIssuesGraphql(searchQuery, token, apiOpts);
  }

  function indexListedIssues(rawIssues, repo) {
    const listedNodes = new Map();
    const summaryById = new Map();
    const graphqlIdByNodeId = new Map();
    for (const rawIssue of rawIssues) {
      const node = nodeFromIssue(rawIssue, repo, 0);
      node.inFilter = true;
      node.isExternal = false;
      listedNodes.set(node.id, node);
      summaryById.set(node.id, rawIssue.issue_dependencies_summary || null);
      recordGraphqlId(graphqlIdByNodeId, node.id, rawIssue.graphqlId);
    }
    return { listedNodes, summaryById, graphqlIdByNodeId };
  }

  function sortByNumber(nodes) {
    return nodes.slice().sort((a, b) => a.number - b.number);
  }

  function readListOptions(options) {
    return mergeOptionDefaults(options, {
      maxPages: LIST_MAX_PAGES,
      maxIssues: LIST_MAX_ISSUES,
      maxDepRequests: LIST_MAX_DEP_REQUESTS,
      maxNodes: LIST_MAX_NODES
    });
  }

  function readListGraphqlOptions(options) {
    return mergeOptionDefaults(options, {
      maxPages: GRAPHQL_LIST_MAX_PAGES,
      maxIssues: GRAPHQL_LIST_MAX_ISSUES,
      maxBatchRequests: GRAPHQL_LIST_MAX_BATCH_REQUESTS,
      maxNodes: GRAPHQL_LIST_MAX_NODES,
      batchSize: GRAPHQL_DEP_BATCH_SIZE,
      depPageSize: GRAPHQL_DEP_PAGE_SIZE
    });
  }

  async function fetchDirectionBatch(api, selected, direction, token, opts, listedCount) {
    const meta = { phase: "batches", apiMode: "rest", direction, listedCount };
    return mapBatchesWithProgress(
      selected,
      CONCURRENCY,
      async (node) => ({
        node,
        items: await api.fetchDependencies(node, direction, token, opts.fetchImpl)
      }),
      opts.onProgress,
      meta
    );
  }

  async function fetchGraphqlListBatches(graphql, candidates, direction, state, context) {
    const { ids } = collectFrontierIds(candidates, state.graphqlIdByNodeId, state);
    const chunks = takeBudgetedChunks(ids, context.opts.batchSize, context.budget, state);
    if (chunks.length === 0) return [];
    const meta = {
      phase: "batches",
      apiMode: "graphql",
      direction,
      listedCount: state.listedNodes.size
    };
    const batchPages = await mapBatchesWithProgress(
      chunks,
      GRAPHQL_BATCH_CONCURRENCY,
      (chunk) => graphql.fetchBatchDependenciesGraphql(chunk, direction, context.token, context.opts),
      context.opts.onProgress,
      meta
    );
    const results = [];
    for (const rawEntry of batchPages.flat()) {
      const node = state.listedNodes.get(nodeFromIssue(rawEntry.issue, state.repo, 0).id);
      if (!node) continue;
      const entryContext = Object.assign({}, context, {
        fallbackRepo: { owner: node.owner, name: node.repo }
      });
      const items = await expandConnectionPages(graphql, rawEntry.graphqlId, direction, rawEntry[direction], entryContext);
      results.push({ node, items });
    }
    return results;
  }

  function listLimitsFor(opts, apiMode) {
    if (apiMode === "graphql") {
      return {
        maxPages: opts.maxPages,
        maxIssues: opts.maxIssues,
        maxBatchRequests: opts.maxBatchRequests,
        maxNodes: opts.maxNodes
      };
    }
    return {
      maxPages: opts.maxPages,
      maxIssues: opts.maxIssues,
      maxDepRequests: opts.maxDepRequests,
      maxNodes: opts.maxNodes
    };
  }

  function summarizeListResult(state, repo, query, opts, apiMode) {
    const connected = Array.from(state.connectedNodes.values());
    const isolated = sortByNumber(
      Array.from(state.listedNodes.values()).filter((node) => !state.connectedNodes.has(node.id))
    );
    const contextCount = connected.filter((node) => !node.inFilter).length;
    const result = {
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
      limits: listLimitsFor(opts, apiMode)
    };
    if (apiMode === "graphql") {
      result.apiMode = "graphql";
      result.fallbackUsed = false;
      result.manualRest = false;
    }
    return result;
  }

  function createListState(repo, indexed, maxNodes, truncated) {
    return {
      repo,
      listedNodes: indexed.listedNodes,
      summaryById: indexed.summaryById,
      graphqlIdByNodeId: indexed.graphqlIdByNodeId,
      connectedNodes: new Map(),
      edges: new Map(),
      discoveredOutgoing: new Map(),
      maxNodes,
      truncated
    };
  }

  async function buildListDependencyGraphRest(repo, token, options) {
    const api = getApi();
    const urlHelper = getUrlHelper();
    const opts = readListOptions(options);
    const query = typeof repo.query === "string" ? repo.query.trim() : "";

    const loaded = await fetchListIssues(api, urlHelper, repo, token, opts);
    const indexed = indexListedIssues(loaded.issues, repo);
    const state = createListState(repo, indexed, opts.maxNodes, loaded.truncated);
    emitProgress(opts.onProgress, {
      phase: "issues_loaded",
      apiMode: "rest",
      listedCount: indexed.listedNodes.size
    });

    const allListed = Array.from(indexed.listedNodes.values());
    const blockedByCandidates = allListed.filter((node) => needsBlockedByFetch(indexed.summaryById.get(node.id)));
    const blockedByBudget = takeBudgeted(blockedByCandidates, opts.maxDepRequests);
    if (blockedByBudget.truncated) state.truncated = true;
    const blockedByResults = await fetchDirectionBatch(
      api, blockedByBudget.selected, "blocked_by", token, opts, indexed.listedNodes.size
    );
    mergeBlockedByResults(state, blockedByResults);

    const remainingRequests = opts.maxDepRequests - blockedByBudget.selected.length;
    const blockingCandidates = allListed.filter(
      (node) => needsBlockingFetch(indexed.summaryById.get(node.id), state.discoveredOutgoing.get(node.id) || 0)
    );
    const blockingBudget = takeBudgeted(blockingCandidates, remainingRequests);
    if (blockingBudget.truncated) state.truncated = true;
    const blockingResults = await fetchDirectionBatch(
      api, blockingBudget.selected, "blocking", token, opts, indexed.listedNodes.size
    );
    mergeBlockingResults(state, blockingResults);

    return summarizeListResult(state, repo, query, opts, "rest");
  }

  async function buildListDependencyGraphGraphql(repo, token, options) {
    const graphql = getGraphql();
    const urlHelper = getUrlHelper();
    const opts = readListGraphqlOptions(options);
    const query = typeof repo.query === "string" ? repo.query.trim() : "";

    const loaded = await fetchListIssuesGraphql(graphql, urlHelper, repo, token, opts);
    const indexed = indexListedIssues(loaded.issues, repo);
    const state = createListState(repo, indexed, opts.maxNodes, loaded.truncated);
    emitProgress(opts.onProgress, {
      phase: "issues_loaded",
      apiMode: "graphql",
      listedCount: indexed.listedNodes.size
    });
    const context = { state, budget: { remaining: opts.maxBatchRequests }, token, opts };

    const allListed = Array.from(indexed.listedNodes.values());
    const blockedByCandidates = allListed.filter((node) => needsBlockedByFetch(indexed.summaryById.get(node.id)));
    const blockedByResults = await fetchGraphqlListBatches(
      graphql, blockedByCandidates, "blockedBy", state, context
    );
    mergeBlockedByResults(state, blockedByResults);

    const blockingCandidates = allListed.filter(
      (node) => needsBlockingFetch(indexed.summaryById.get(node.id), state.discoveredOutgoing.get(node.id) || 0)
    );
    const blockingResults = await fetchGraphqlListBatches(
      graphql, blockingCandidates, "blocking", state, context
    );
    mergeBlockingResults(state, blockingResults);

    return summarizeListResult(state, repo, query, opts, "graphql");
  }

  async function buildListDependencyGraph(repo, token, options) {
    validateListRepo(repo);
    const cleanToken = typeof token === "string" ? token.trim() : "";
    return runWithGraphqlFallback(
      cleanToken,
      options,
      (graphqlOptions) => buildListDependencyGraphGraphql(repo, cleanToken, graphqlOptions),
      () => buildListDependencyGraphRest(repo, cleanToken, options)
    );
  }

  const api = {
    DETAIL_MAX_DEPTH,
    DETAIL_MAX_NODES,
    LIST_MAX_PAGES,
    LIST_MAX_ISSUES,
    LIST_MAX_DEP_REQUESTS,
    LIST_MAX_NODES,
    GRAPHQL_LIST_MAX_PAGES,
    GRAPHQL_LIST_MAX_ISSUES,
    GRAPHQL_LIST_MAX_BATCH_REQUESTS,
    GRAPHQL_LIST_MAX_NODES,
    GRAPHQL_DETAIL_MAX_BATCH_REQUESTS,
    GRAPHQL_DEP_BATCH_SIZE,
    GRAPHQL_DEP_PAGE_SIZE,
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
