((globalScope) => {
  const GRAPHQL_ENDPOINT = "https://api.github.com/graphql";
  const DEFAULT_PAGE_SIZE = 100;
  const DEFAULT_DEP_BATCH_SIZE = 25;
  const DEFAULT_DEP_PAGE_SIZE = 50;
  const DEFAULT_DEP_FOLLOWUP_PAGE_SIZE = 100;
  const DEFAULT_MAX_DEP_PAGES_PER_NODE = 10;

  const STATE_FILTER_MAP = {
    open: ["OPEN"],
    closed: ["CLOSED"],
    all: ["OPEN", "CLOSED"]
  };

  const ISSUE_CORE_FRAGMENT = `
fragment IssueCoreFields on Issue {
  id
  number
  title
  state
  url
  repository {
    name
    owner {
      login
    }
  }
}`;

  const ISSUE_SUMMARY_FRAGMENT = `
fragment IssueSummaryFields on Issue {
  issueDependenciesSummary {
    blockedBy
    blocking
    totalBlockedBy
    totalBlocking
  }
}`;

  const RATE_LIMIT_SELECTION = `rateLimit {
    cost
    remaining
    limit
    resetAt
  }`;

  function getApi() {
    if (typeof require === "function") return require("./github-api.js");
    return globalScope.GhDepGraphApi;
  }

  function dependencySelection(fieldName) {
    return `${fieldName}(first: $depFirst) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          ...IssueCoreFields
        }
      }`;
  }

  function buildRepoIssuesQuery() {
    return `query RepoIssuesPage($owner: String!, $name: String!, $first: Int!, $after: String, $states: [IssueState!]) {
  ${RATE_LIMIT_SELECTION}
  repository(owner: $owner, name: $name) {
    issues(first: $first, after: $after, states: $states, orderBy: { field: CREATED_AT, direction: DESC }) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...IssueCoreFields
        ...IssueSummaryFields
      }
    }
  }
}
${ISSUE_CORE_FRAGMENT}
${ISSUE_SUMMARY_FRAGMENT}`;
  }

  function buildSearchIssuesQuery() {
    return `query SearchIssuesPage($searchQuery: String!, $first: Int!, $after: String) {
  ${RATE_LIMIT_SELECTION}
  search(query: $searchQuery, type: ISSUE_ADVANCED, first: $first, after: $after) {
    issueCount
    pageInfo {
      hasNextPage
      endCursor
    }
    nodes {
      __typename
      ... on Issue {
        ...IssueCoreFields
        ...IssueSummaryFields
      }
    }
  }
}
${ISSUE_CORE_FRAGMENT}
${ISSUE_SUMMARY_FRAGMENT}`;
  }

  function buildDetailRootQuery() {
    return `query DetailRootIssue($owner: String!, $name: String!, $number: Int!, $depFirst: Int!) {
  ${RATE_LIMIT_SELECTION}
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      ...IssueCoreFields
      ${dependencySelection("blockedBy")}
      ${dependencySelection("blocking")}
    }
  }
}
${ISSUE_CORE_FRAGMENT}`;
  }

  function batchDirectionSelections(direction) {
    if (direction === "blockedBy") return [dependencySelection("blockedBy")];
    if (direction === "blocking") return [dependencySelection("blocking")];
    if (direction === "both") {
      return [dependencySelection("blockedBy"), dependencySelection("blocking")];
    }
    throw new Error("Ungültige GraphQL-Batch-Richtung.");
  }

  function buildBatchDependenciesQuery(direction) {
    const selections = batchDirectionSelections(direction).join("\n      ");
    return `query BatchIssueDependencies($ids: [ID!]!, $depFirst: Int!) {
  ${RATE_LIMIT_SELECTION}
  nodes(ids: $ids) {
    ... on Issue {
      id
      number
      repository {
        name
        owner {
          login
        }
      }
      ${selections}
    }
  }
}
${ISSUE_CORE_FRAGMENT}`;
  }

  function buildNodeDependencyPageQuery(direction) {
    if (direction !== "blockedBy" && direction !== "blocking") {
      throw new Error("Ungültige GraphQL-Abhängigkeitsrichtung.");
    }
    return `query IssueDependencyPage($id: ID!, $first: Int!, $after: String!) {
  ${RATE_LIMIT_SELECTION}
  node(id: $id) {
    ... on Issue {
      id
      ${direction}(first: $first, after: $after) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          ...IssueCoreFields
        }
      }
    }
  }
}
${ISSUE_CORE_FRAGMENT}`;
  }

  function buildRateLimitQuery() {
    return `query GraphqlRateLimit {
  ${RATE_LIMIT_SELECTION}
}`;
  }

  function toIntegerCandidate(value) {
    if (typeof value === "number") return value;
    if (typeof value === "string" && value.trim() !== "") return Number(value);
    return NaN;
  }

  function parseFiniteInt(value, minValue) {
    const parsed = toIntegerCandidate(value);
    return Number.isInteger(parsed) && parsed >= minValue ? parsed : null;
  }

  function normalizeCost(rawCost) {
    return typeof rawCost === "number" && Number.isFinite(rawCost) && rawCost >= 0
      ? rawCost
      : null;
  }

  function normalizeResetAt(value) {
    return typeof value === "string" ? value : "";
  }

  function normalizeRateLimit(raw) {
    if (!raw || typeof raw !== "object") return null;
    const remaining = parseFiniteInt(raw.remaining, 0);
    const limit = parseFiniteInt(raw.limit, 1);
    if (remaining === null || limit === null) return null;
    return {
      remaining,
      limit,
      resetAt: normalizeResetAt(raw.resetAt),
      cost: normalizeCost(raw.cost)
    };
  }

  function parseResetHeader(value) {
    const epochSeconds = parseFiniteInt(value, 1);
    return epochSeconds === null ? "" : new Date(epochSeconds * 1000).toISOString();
  }

  function extractRateLimitFromHeaders(headers) {
    if (!headers || typeof headers.get !== "function") return null;
    return normalizeRateLimit({
      remaining: headers.get("X-RateLimit-Remaining"),
      limit: headers.get("X-RateLimit-Limit"),
      resetAt: parseResetHeader(headers.get("X-RateLimit-Reset")),
      cost: null
    });
  }

  function extractRateLimit(payloadData, headers) {
    const fromBody = normalizeRateLimit(payloadData && payloadData.rateLimit);
    return fromBody || extractRateLimitFromHeaders(headers);
  }

  function reportRateLimit(onRateLimit, payloadData, headers) {
    if (typeof onRateLimit !== "function") return;
    const rateLimit = extractRateLimit(payloadData, headers);
    if (rateLimit) onRateLimit(rateLimit);
  }

  function hasDifferentResetWindow(current, next) {
    return Boolean(current.resetAt && next.resetAt && current.resetAt !== next.resetAt);
  }

  function isNewerRateLimit(current, next) {
    if (!current) return true;
    if (hasDifferentResetWindow(current, next)) return next.resetAt > current.resetAt;
    return next.remaining <= current.remaining;
  }

  function createRateLimitTracker() {
    let latest = null;
    let totalCost = 0;
    let hasCost = false;

    function record(entry) {
      const normalized = normalizeRateLimit(entry);
      if (!normalized) return;
      if (isNewerRateLimit(latest, normalized)) latest = normalized;
      if (normalized.cost !== null) {
        totalCost += normalized.cost;
        hasCost = true;
      }
    }

    function snapshot() {
      if (!latest) return null;
      return {
        remaining: latest.remaining,
        limit: latest.limit,
        resetAt: latest.resetAt,
        cost: hasCost ? totalCost : null
      };
    }

    return { record, snapshot };
  }

  function graphqlHeaders(token) {
    return {
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    };
  }

  function isAllowedPartialType(err) {
    return err.type === "NOT_FOUND" || err.type === "FORBIDDEN";
  }

  function hasIndexedPath(err) {
    if (!Array.isArray(err.path) || err.path.length < 2) return false;
    return err.path.some((segment) => typeof segment === "number");
  }

  function isNonFatalPartialError(err) {
    if (!err || typeof err !== "object") return false;
    return isAllowedPartialType(err) && hasIndexedPath(err);
  }

  function hasPayloadErrors(payload) {
    return Boolean(payload && Array.isArray(payload.errors) && payload.errors.length > 0);
  }

  function findFatalGraphqlError(payload) {
    if (!hasPayloadErrors(payload)) return null;
    if (!payload.data) return payload.errors[0];
    return payload.errors.find((err) => !isNonFatalPartialError(err)) || null;
  }

  function createHttpGraphqlError(response, api) {
    const remaining = response.headers.get("X-RateLimit-Remaining");
    const error = new Error(api.mapApiError(response.status, remaining));
    error.status = response.status;
    error.isAuthError = response.status === 401;
    return error;
  }

  function createGraphqlPayloadError(entry) {
    const message = entry && entry.message ? entry.message : "GraphQL-Fehler von GitHub.";
    const error = new Error(message);
    error.isGraphqlError = true;
    error.graphqlType = entry && entry.type ? entry.type : "";
    return error;
  }

  async function parseGraphqlPayload(response, onRateLimit) {
    const payload = await response.json();
    if (!payload || typeof payload !== "object") {
      reportRateLimit(onRateLimit, null, response.headers);
      throw new Error("Ungültige GraphQL-Antwort von GitHub.");
    }
    reportRateLimit(onRateLimit, payload.data, response.headers);
    const fatal = findFatalGraphqlError(payload);
    if (fatal) throw createGraphqlPayloadError(fatal);
    return payload.data || {};
  }

  async function postGraphql(query, variables, token, fetchImpl, onRateLimit) {
    if (!token) {
      throw new Error("Kein GitHub-Token für GraphQL-Anfragen hinterlegt.");
    }
    const api = getApi();
    const doFetch = fetchImpl || fetch;
    const response = await doFetch(GRAPHQL_ENDPOINT, {
      method: "POST",
      headers: graphqlHeaders(token),
      body: JSON.stringify({ query, variables })
    });
    if (!response.ok) {
      reportRateLimit(onRateLimit, null, response.headers);
      throw createHttpGraphqlError(response, api);
    }
    return parseGraphqlPayload(response, onRateLimit);
  }

  async function fetchRateLimitGraphql(token, options) {
    const opts = options || {};
    let observed = null;
    await postGraphql(buildRateLimitQuery(), {}, token, opts.fetchImpl, (entry) => {
      observed = entry;
    });
    if (!observed) {
      throw new Error("Rate-Limit-Daten konnten nicht aus der GraphQL-Antwort gelesen werden.");
    }
    return observed;
  }

  function statesForFilter(state) {
    const key = typeof state === "string" ? state.toLowerCase() : "open";
    return STATE_FILTER_MAP[key] || STATE_FILTER_MAP.open;
  }

  function normalizeGraphqlState(state) {
    return typeof state === "string" ? state.toLowerCase() : "open";
  }

  function mapGraphqlSummary(summary) {
    if (!summary || typeof summary !== "object") return null;
    return {
      blocked_by: summary.blockedBy,
      total_blocked_by: summary.totalBlockedBy,
      blocking: summary.blocking,
      total_blocking: summary.totalBlocking
    };
  }

  function ownerLoginFrom(gqlIssue) {
    const repo = gqlIssue && gqlIssue.repository;
    return repo && repo.owner && repo.owner.login ? repo.owner.login : "";
  }

  function repoNameFrom(gqlIssue) {
    const repo = gqlIssue && gqlIssue.repository;
    return repo && repo.name ? repo.name : "";
  }

  function fallbackString(primary, fallback) {
    return primary || fallback || "";
  }

  function resolveIssueRepo(gqlIssue, fallbackRepo) {
    const fallback = fallbackRepo || {};
    return {
      owner: fallbackString(ownerLoginFrom(gqlIssue), fallback.owner),
      name: fallbackString(repoNameFrom(gqlIssue), fallback.name)
    };
  }

  function mapGraphqlIssueToRaw(gqlIssue, fallbackRepo) {
    const api = getApi();
    const { owner, name } = resolveIssueRepo(gqlIssue, fallbackRepo);
    const number = Number(gqlIssue.number);
    return {
      graphqlId: gqlIssue.id || "",
      number,
      title: gqlIssue.title || `Issue #${number}`,
      state: normalizeGraphqlState(gqlIssue.state),
      html_url: gqlIssue.url || `https://github.com/${owner}/${name}/issues/${number}`,
      repository_url: `${api.API_ROOT}/repos/${owner}/${name}`,
      pull_request: null,
      issue_dependencies_summary: mapGraphqlSummary(gqlIssue.issueDependenciesSummary)
    };
  }

  function isGraphqlIssueNode(item) {
    if (!item || typeof item !== "object" || typeof item.number !== "number") return false;
    return !item.__typename || item.__typename === "Issue";
  }

  function normalizePageInfo(pageInfo) {
    const info = pageInfo && typeof pageInfo === "object" ? pageInfo : {};
    return {
      hasNextPage: Boolean(info.hasNextPage),
      endCursor: info.endCursor ? String(info.endCursor) : null
    };
  }

  function emptyConnection() {
    return { items: [], pageInfo: { hasNextPage: false, endCursor: null } };
  }

  function mapIssueConnection(connection, fallbackRepo) {
    if (!connection || typeof connection !== "object") return emptyConnection();
    const nodes = Array.isArray(connection.nodes) ? connection.nodes : [];
    return {
      items: nodes.filter(isGraphqlIssueNode).map((item) => mapGraphqlIssueToRaw(item, fallbackRepo)),
      pageInfo: normalizePageInfo(connection.pageInfo)
    };
  }

  function appendCapped(target, items, maxItems) {
    for (const item of items) {
      if (target.length >= maxItems) return true;
      target.push(item);
    }
    return false;
  }

  function readNumericOption(value, fallback) {
    return typeof value === "number" ? value : fallback;
  }

  function readListFetchOptions(options) {
    const opts = options || {};
    return {
      fetchImpl: opts.fetchImpl,
      onRateLimit: opts.onRateLimit,
      onPage: opts.onPage,
      maxPages: readNumericOption(opts.maxPages, 5),
      maxItems: readNumericOption(opts.maxItems, 500),
      pageSize: readNumericOption(opts.pageSize, DEFAULT_PAGE_SIZE)
    };
  }

  function reportPageProgress(onPage, page, maxPages, loadedCount) {
    if (typeof onPage === "function") {
      onPage({ page, maxPages, loadedCount });
    }
  }

  function shouldStopAfterPage(hitCap, cursor) {
    return hitCap || !cursor;
  }

  function isCountTruncated(totalCount, seenCount, hasNextPage) {
    if (hasNextPage) return true;
    return typeof totalCount === "number" && totalCount > seenCount;
  }

  function rawNodesFrom(connection) {
    return connection && Array.isArray(connection.nodes) ? connection.nodes : [];
  }

  function readTotalCount(conn, countKey, current) {
    return typeof conn[countKey] === "number" ? conn[countKey] : current;
  }

  function mapConnectionNodes(rawNodes, fallbackRepo) {
    return rawNodes
      .filter(isGraphqlIssueNode)
      .map((item) => mapGraphqlIssueToRaw(item, fallbackRepo));
  }

  async function collectGraphqlIssues(fetchPage, fallbackRepo, opts, countKey) {
    const issues = [];
    let cursor = null;
    let pages = 0;
    let seenRaw = 0;
    let hasNextPage = true;
    let totalCount = null;
    let hitCap = false;

    while (hasNextPage && pages < opts.maxPages) {
      const conn = await fetchPage(cursor);
      pages += 1;
      const rawNodes = rawNodesFrom(conn);
      seenRaw += rawNodes.length;
      totalCount = readTotalCount(conn, countKey, totalCount);
      const pageInfo = normalizePageInfo(conn.pageInfo);
      hitCap = appendCapped(issues, mapConnectionNodes(rawNodes, fallbackRepo), opts.maxItems);
      reportPageProgress(opts.onPage, pages, opts.maxPages, issues.length);
      hasNextPage = pageInfo.hasNextPage;
      cursor = pageInfo.endCursor;
      if (shouldStopAfterPage(hitCap, cursor)) break;
    }

    return {
      issues,
      truncated: hitCap || isCountTruncated(totalCount, seenRaw, hasNextPage)
    };
  }

  async function fetchRepoIssuesGraphql(owner, name, state, token, options) {
    const opts = readListFetchOptions(options);
    const query = buildRepoIssuesQuery();
    const states = statesForFilter(state);
    const fetchPage = async (after) => {
      const data = await postGraphql(
        query,
        { owner, name, first: opts.pageSize, after, states },
        token,
        opts.fetchImpl,
        opts.onRateLimit
      );
      if (!data.repository || !data.repository.issues) {
        throw new Error("Repository oder Issues konnten über GraphQL nicht geladen werden.");
      }
      return data.repository.issues;
    };
    return collectGraphqlIssues(fetchPage, { owner, name }, opts, "totalCount");
  }

  async function fetchSearchIssuesGraphql(searchQuery, token, options) {
    const opts = readListFetchOptions(options);
    const query = buildSearchIssuesQuery();
    const fetchPage = async (after) => {
      const data = await postGraphql(
        query,
        { searchQuery, first: opts.pageSize, after },
        token,
        opts.fetchImpl,
        opts.onRateLimit
      );
      if (!data.search) {
        throw new Error("Suchergebnis konnte über GraphQL nicht geladen werden.");
      }
      return data.search;
    };
    return collectGraphqlIssues(fetchPage, {}, opts, "issueCount");
  }

  async function fetchDetailRootGraphql(owner, name, number, token, options) {
    const opts = options || {};
    const depFirst = readNumericOption(opts.depPageSize, DEFAULT_DEP_PAGE_SIZE);
    const data = await postGraphql(
      buildDetailRootQuery(),
      { owner, name, number: Number(number), depFirst },
      token,
      opts.fetchImpl,
      opts.onRateLimit
    );
    if (!data.repository || !data.repository.issue) {
      throw new Error("Issue konnte über GraphQL nicht geladen werden.");
    }
    const gqlIssue = data.repository.issue;
    const fallbackRepo = { owner, name };
    return {
      issue: mapGraphqlIssueToRaw(gqlIssue, fallbackRepo),
      blockedBy: mapIssueConnection(gqlIssue.blockedBy, fallbackRepo),
      blocking: mapIssueConnection(gqlIssue.blocking, fallbackRepo)
    };
  }

  function mapBatchEntry(node, includeBlockedBy, includeBlocking) {
    const fallbackRepo = resolveIssueRepo(node, {});
    return {
      graphqlId: node.id || "",
      issue: mapGraphqlIssueToRaw(node, fallbackRepo),
      blockedBy: includeBlockedBy ? mapIssueConnection(node.blockedBy, fallbackRepo) : emptyConnection(),
      blocking: includeBlocking ? mapIssueConnection(node.blocking, fallbackRepo) : emptyConnection()
    };
  }

  function directionFlags(direction) {
    return {
      includeBlockedBy: direction === "blockedBy" || direction === "both",
      includeBlocking: direction === "blocking" || direction === "both"
    };
  }

  async function fetchBatchDependenciesGraphql(ids, direction, token, options) {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const opts = options || {};
    const depFirst = readNumericOption(opts.depPageSize, DEFAULT_DEP_PAGE_SIZE);
    const query = buildBatchDependenciesQuery(direction);
    const data = await postGraphql(query, { ids, depFirst }, token, opts.fetchImpl, opts.onRateLimit);
    const nodes = Array.isArray(data.nodes) ? data.nodes : [];
    const { includeBlockedBy, includeBlocking } = directionFlags(direction);
    return nodes
      .filter(isGraphqlIssueNode)
      .map((node) => mapBatchEntry(node, includeBlockedBy, includeBlocking));
  }

  function readNodePageOptions(options) {
    const opts = options || {};
    return {
      fetchImpl: opts.fetchImpl,
      onRateLimit: opts.onRateLimit,
      pageSize: readNumericOption(opts.pageSize, DEFAULT_DEP_FOLLOWUP_PAGE_SIZE),
      maxPages: readNumericOption(opts.maxPages, DEFAULT_MAX_DEP_PAGES_PER_NODE),
      fallbackRepo: opts.fallbackRepo || {}
    };
  }

  function hasMoreNodePages(hasNextPage, cursor, pagesUsed, maxPages) {
    return hasNextPage && Boolean(cursor) && pagesUsed < maxPages;
  }

  async function fetchNodeDependencyPagesGraphql(graphqlId, direction, startCursor, token, options) {
    const opts = readNodePageOptions(options);
    const query = buildNodeDependencyPageQuery(direction);
    const items = [];
    let cursor = startCursor;
    let pagesUsed = 0;
    let hasNextPage = Boolean(startCursor);

    while (hasMoreNodePages(hasNextPage, cursor, pagesUsed, opts.maxPages)) {
      const data = await postGraphql(
        query,
        { id: graphqlId, first: opts.pageSize, after: cursor },
        token,
        opts.fetchImpl,
        opts.onRateLimit
      );
      pagesUsed += 1;
      const conn = data.node && data.node[direction];
      if (!conn) return { items, pagesUsed, truncated: true };
      const mapped = mapIssueConnection(conn, opts.fallbackRepo);
      items.push(...mapped.items);
      hasNextPage = mapped.pageInfo.hasNextPage;
      cursor = mapped.pageInfo.endCursor;
    }

    return { items, pagesUsed, truncated: Boolean(hasNextPage) };
  }

  const api = {
    GRAPHQL_ENDPOINT,
    DEFAULT_PAGE_SIZE,
    DEFAULT_DEP_BATCH_SIZE,
    DEFAULT_DEP_PAGE_SIZE,
    DEFAULT_DEP_FOLLOWUP_PAGE_SIZE,
    DEFAULT_MAX_DEP_PAGES_PER_NODE,
    buildRepoIssuesQuery,
    buildSearchIssuesQuery,
    buildDetailRootQuery,
    buildBatchDependenciesQuery,
    buildNodeDependencyPageQuery,
    buildRateLimitQuery,
    normalizeRateLimit,
    extractRateLimitFromHeaders,
    extractRateLimit,
    createRateLimitTracker,
    graphqlHeaders,
    findFatalGraphqlError,
    postGraphql,
    fetchRateLimitGraphql,
    statesForFilter,
    normalizeGraphqlState,
    mapGraphqlSummary,
    mapGraphqlIssueToRaw,
    isGraphqlIssueNode,
    fetchRepoIssuesGraphql,
    fetchSearchIssuesGraphql,
    fetchDetailRootGraphql,
    fetchBatchDependenciesGraphql,
    fetchNodeDependencyPagesGraphql
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    globalScope.GhDepGraphGraphql = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
