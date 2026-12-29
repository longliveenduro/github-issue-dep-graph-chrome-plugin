"use strict";

const REPO_OWNER = "e2e-owner";
const REPO_NAME = "e2e-repo";
const GITHUB_ORIGIN = "https://github.com";
const API_ORIGIN = "https://api.github.com";
const ALLOWED_SCHEMES = ["chrome-extension:", "about:", "data:", "blob:"];

const ISSUE_HTML_PATHS = new Set([
  `/${REPO_OWNER}/${REPO_NAME}/issues/10`,
  `/${REPO_OWNER}/${REPO_NAME}/issues`,
  `/${REPO_OWNER}/${REPO_NAME}/pulls`
]);

function makeRestIssue(number, title, summary, overrides) {
  const issue = {
    number,
    title,
    state: "open",
    html_url: `${GITHUB_ORIGIN}/${REPO_OWNER}/${REPO_NAME}/issues/${number}`,
    repository_url: `${API_ORIGIN}/repos/${REPO_OWNER}/${REPO_NAME}`,
    pull_request: null
  };
  if (summary) issue.issue_dependencies_summary = summary;
  return overrides ? Object.assign(issue, overrides) : issue;
}

function makeExternalRestIssue(owner, repo, number, title, overrides) {
  const externalMeta = {
    html_url: `${GITHUB_ORIGIN}/${owner}/${repo}/issues/${number}`,
    repository_url: `${API_ORIGIN}/repos/${owner}/${repo}`
  };
  return makeRestIssue(number, title, null, Object.assign(externalMeta, overrides));
}

function makeSummary(blockedBy, blocking) {
  return {
    blocked_by: blockedBy,
    total_blocked_by: blockedBy,
    blocking,
    total_blocking: blocking
  };
}

function makeGqlSummary(blockedBy, blocking) {
  return {
    blockedBy,
    totalBlockedBy: blockedBy,
    blocking,
    totalBlocking: blocking
  };
}

function makeGqlIssue(id, number, title, summary, overrides) {
  const issue = {
    __typename: "Issue",
    id,
    number,
    title,
    state: "OPEN",
    url: `${GITHUB_ORIGIN}/${REPO_OWNER}/${REPO_NAME}/issues/${number}`,
    repository: {
      name: REPO_NAME,
      owner: { login: REPO_OWNER }
    }
  };
  if (summary) issue.issueDependenciesSummary = summary;
  return overrides ? Object.assign(issue, overrides) : issue;
}

function makeConnection(nodes, pageInfo) {
  return {
    pageInfo: pageInfo || { hasNextPage: false, endCursor: null },
    nodes
  };
}

const ISSUE_5 = makeRestIssue(5, "Blocker Foundation");
const ISSUE_10 = makeRestIssue(10, "Root Feature");
const ISSUE_12 = makeRestIssue(12, "Follow-up Rollout");
const ISSUE_20 = makeRestIssue(20, "API Schema", makeSummary(0, 1));
const ISSUE_21 = makeRestIssue(21, "UI Integration", makeSummary(1, 0));
const ISSUE_22 = makeRestIssue(22, "Isolated Docs", makeSummary(0, 0));
const ISSUE_23 = makeRestIssue(23, "Isolated Cleanup", makeSummary(0, 0));

const GQL_5 = makeGqlIssue("I_e2e_5", 5, "Blocker Foundation");
const GQL_10 = makeGqlIssue("I_e2e_10", 10, "Root Feature");
const GQL_12 = makeGqlIssue("I_e2e_12", 12, "Follow-up Rollout");
const GQL_20 = makeGqlIssue("I_e2e_20", 20, "API Schema", makeGqlSummary(0, 1));
const GQL_21 = makeGqlIssue("I_e2e_21", 21, "UI Integration", makeGqlSummary(1, 0));
const GQL_22 = makeGqlIssue("I_e2e_22", 22, "Isolated Docs", makeGqlSummary(0, 0));
const GQL_23 = makeGqlIssue("I_e2e_23", 23, "Isolated Cleanup", makeGqlSummary(0, 0));

const REPO_PREFIX = `/repos/${REPO_OWNER}/${REPO_NAME}`;
const REST_GET_FIXTURES = new Map([
  [`${REPO_PREFIX}/issues/10`, ISSUE_10],
  [`${REPO_PREFIX}/issues/10/dependencies/blocked_by`, [ISSUE_5]],
  [`${REPO_PREFIX}/issues/10/dependencies/blocking`, [ISSUE_12]],
  [`${REPO_PREFIX}/issues/5/dependencies/blocked_by`, []],
  [`${REPO_PREFIX}/issues/5/dependencies/blocking`, [ISSUE_10]],
  [`${REPO_PREFIX}/issues/12/dependencies/blocked_by`, [ISSUE_10]],
  [`${REPO_PREFIX}/issues/12/dependencies/blocking`, []],
  [`${REPO_PREFIX}/issues/21/dependencies/blocked_by`, [ISSUE_20]],
  [`${REPO_PREFIX}/issues/20/dependencies/blocking`, [ISSUE_21]]
]);

const GQL_BATCH_BY_ID = new Map([
  ["I_e2e_5", Object.assign({}, GQL_5, { blockedBy: makeConnection([]), blocking: makeConnection([GQL_10]) })],
  ["I_e2e_12", Object.assign({}, GQL_12, { blockedBy: makeConnection([GQL_10]), blocking: makeConnection([]) })],
  ["I_e2e_20", Object.assign({}, GQL_20, { blockedBy: makeConnection([]), blocking: makeConnection([GQL_21]) })],
  ["I_e2e_21", Object.assign({}, GQL_21, { blockedBy: makeConnection([GQL_20]), blocking: makeConnection([]) })]
]);

function isAllowedInternalUrl(urlString) {
  return ALLOWED_SCHEMES.some((scheme) => urlString.startsWith(scheme));
}

function buildMockHtml(pathname) {
  return [
    "<!doctype html>",
    '<html lang="en" data-color-mode="light">',
    "<head>",
    '<meta charset="utf-8">',
    `<title>Mock GitHub ${pathname}</title>`,
    "</head>",
    `<body><main><h1>${pathname}</h1></main></body>`,
    "</html>"
  ].join("");
}

function futureResetWindow() {
  const epochSeconds = Math.floor(Date.now() / 1000) + 3600;
  return {
    resetAt: new Date(epochSeconds * 1000).toISOString(),
    resetHeader: String(epochSeconds)
  };
}

function jsonResponse(route, status, payload, extraHeaders) {
  const headers = Object.assign({ "Content-Type": "application/json; charset=utf-8" }, extraHeaders);
  return route.fulfill({
    status,
    headers,
    body: JSON.stringify(payload)
  });
}

function rateLimitHeaders(remaining, resetHeader, limit) {
  return {
    "X-RateLimit-Remaining": String(remaining),
    "X-RateLimit-Limit": String(limit || 5000),
    "X-RateLimit-Reset": resetHeader
  };
}

function makeHttpErrorResponse(status, message, extraHeaders) {
  return {
    status,
    body: { message: message || "Error" },
    headers: extraHeaders || {}
  };
}

function makeRateLimitExhaustedResponse(limit) {
  const { resetHeader } = futureResetWindow();
  return {
    status: 403,
    body: { message: "API rate limit exceeded" },
    headers: rateLimitHeaders(0, resetHeader, limit)
  };
}

function resolveGraphqlErrorHeaders(options) {
  const opts = options || {};
  if (opts.headers) return opts.headers;
  if (opts.remaining !== undefined) {
    return rateLimitHeaders(opts.remaining, futureResetWindow().resetHeader, opts.limit);
  }
  return {};
}

function makeGraphqlSuccessResponse(data, options) {
  const opts = Object.assign({ remaining: 4990, limit: 5000, cost: 1 }, options);
  const { resetAt, resetHeader } = futureResetWindow();
  const rateLimit = { cost: opts.cost, remaining: opts.remaining, limit: opts.limit, resetAt };
  return {
    status: 200,
    body: { data: Object.assign({ rateLimit }, data) },
    headers: rateLimitHeaders(opts.remaining, resetHeader, opts.limit)
  };
}

function makeGraphqlErrorResponse(message, options) {
  const type = (options && options.type) || "SERVICE_UNAVAILABLE";
  return {
    status: 200,
    body: { errors: [{ message, type }] },
    headers: resolveGraphqlErrorHeaders(options)
  };
}

function detectOperationName(query) {
  const match = String(query || "").match(/\bquery\s+([A-Za-z0-9_]+)/);
  return match ? match[1] : "";
}

function parseRequestJson(request) {
  const raw = request.postData();
  if (!raw) return {};
  return JSON.parse(raw);
}

function buildBatchNodes(variables) {
  const ids = Array.isArray(variables && variables.ids) ? variables.ids : [];
  return ids.map((id) => GQL_BATCH_BY_ID.get(id)).filter(Boolean);
}

const GQL_HANDLERS = new Map([
  ["DetailRootIssue", (_variables, resetAt) => ({
    remaining: 4991,
    data: {
      rateLimit: { cost: 1, remaining: 4991, limit: 5000, resetAt },
      repository: {
        issue: Object.assign({}, GQL_10, {
          blockedBy: makeConnection([GQL_5]),
          blocking: makeConnection([GQL_12])
        })
      }
    }
  })],
  ["RepoIssuesPage", (_variables, resetAt) => ({
    remaining: 4991,
    data: {
      rateLimit: { cost: 1, remaining: 4991, limit: 5000, resetAt },
      repository: {
        issues: {
          totalCount: 4,
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [GQL_20, GQL_21, GQL_22, GQL_23]
        }
      }
    }
  })],
  ["BatchIssueDependencies", (variables, resetAt) => ({
    remaining: 4990,
    data: {
      rateLimit: { cost: 1, remaining: 4990, limit: 5000, resetAt },
      nodes: buildBatchNodes(variables)
    }
  })],
  ["GraphqlRateLimit", (_variables, resetAt) => ({
    remaining: 4990,
    data: {
      rateLimit: { cost: 0, remaining: 4990, limit: 5000, resetAt }
    }
  })]
]);

function buildGraphqlResponse(operationName, variables) {
  const handler = GQL_HANDLERS.get(operationName);
  if (!handler) return null;
  const { resetAt, resetHeader } = futureResetWindow();
  const outcome = handler(variables, resetAt);
  return {
    headers: rateLimitHeaders(outcome.remaining, resetHeader),
    payload: { data: outcome.data }
  };
}

function resolveOverride(byKey, key, fallback) {
  return byKey.has(key) ? byKey.get(key) : fallback;
}

function materializeOverride(spec, context) {
  return typeof spec === "function" ? spec(context) : spec;
}

function fulfillOverride(route, response) {
  return jsonResponse(route, response.status || 200, response.body || {}, response.headers);
}

function isOpenIssuesList(parsed) {
  return parsed.pathname === `${REPO_PREFIX}/issues` && parsed.searchParams.get("state") === "open";
}

function resolveDefaultRestPayload(parsed) {
  if (isOpenIssuesList(parsed)) return [ISSUE_20, ISSUE_21, ISSUE_22, ISSUE_23];
  return REST_GET_FIXTURES.has(parsed.pathname) ? REST_GET_FIXTURES.get(parsed.pathname) : undefined;
}

function numericOrDefault(value, fallback) {
  return typeof value === "number" ? value : fallback;
}

function parsePositiveIndex(raw) {
  if (!/^\d+$/.test(String(raw || ""))) return -1;
  return Number.parseInt(raw, 10);
}

function readPageNumber(parsed) {
  const raw = parsed.searchParams.get("page") || "1";
  const value = Number.parseInt(raw, 10);
  return Number.isInteger(value) && value >= 1 ? value : 1;
}

function resolveCursorIndex(after, cursorPrefix) {
  if (!after) return 0;
  const prefix = `${cursorPrefix || "cursor"}-`;
  return after.startsWith(prefix) ? parsePositiveIndex(after.slice(prefix.length)) : -1;
}

function countNestedItems(pages) {
  let total = 0;
  for (const page of pages) total += page.length;
  return total;
}

function hasQueryMismatch(expectedQuery, actualQuery) {
  return Boolean(expectedQuery) && actualQuery !== expectedQuery;
}

function isOutOfBounds(index, length) {
  return index < 0 || index >= length;
}

function buildLinkHeader(parsed, nextPage) {
  const nextUrl = new URL(parsed.toString());
  nextUrl.searchParams.set("page", String(nextPage));
  return { Link: `<${nextUrl.toString()}>; rel="next"` };
}

function resolvePageHeaders(parsed, pageNum, totalPages, hasMoreAfterLastPage) {
  const hasNext = pageNum < totalPages || Boolean(hasMoreAfterLastPage);
  return hasNext ? buildLinkHeader(parsed, pageNum + 1) : {};
}

function createRestPagesHandler(pages, options) {
  const opts = options || {};
  return ({ parsed }) => {
    const pageNum = readPageNumber(parsed);
    if (isOutOfBounds(pageNum - 1, pages.length)) return { unexpected: true };
    const headers = resolvePageHeaders(parsed, pageNum, pages.length, opts.hasMoreAfterLastPage);
    return { status: 200, body: pages[pageNum - 1], headers };
  };
}

function createRestSearchHandler(pages, options) {
  const opts = options || {};
  const totalCount = numericOrDefault(opts.totalCount, countNestedItems(pages));
  const incompleteResults = Boolean(opts.incompleteResults);
  return ({ parsed }) => {
    if (hasQueryMismatch(opts.expectedQuery, parsed.searchParams.get("q"))) return { unexpected: true };
    const pageNum = readPageNumber(parsed);
    if (isOutOfBounds(pageNum - 1, pages.length)) return { unexpected: true };
    const headers = resolvePageHeaders(parsed, pageNum, pages.length, opts.hasMoreAfterLastPage);
    const body = { total_count: totalCount, incomplete_results: incompleteResults, items: pages[pageNum - 1] };
    return { status: 200, body, headers };
  };
}

function buildPagedConnection(pages, pageIndex, opts) {
  const hasNextPage = pageIndex + 1 < pages.length || Boolean(opts.hasMoreAfterLastPage);
  const prefix = opts.cursorPrefix || "cursor";
  const endCursor = hasNextPage ? `${prefix}-${pageIndex + 1}` : null;
  return makeConnection(pages[pageIndex], { hasNextPage, endCursor });
}

function resolvePagedRequestIndex(variables, pageCount, opts) {
  const vars = variables || {};
  if (hasQueryMismatch(opts.expectedQuery, vars.searchQuery)) return -1;
  const pageIndex = resolveCursorIndex(vars.after, opts.cursorPrefix);
  return isOutOfBounds(pageIndex, pageCount) ? -1 : pageIndex;
}

function createGraphqlPagedHandler(pages, options, wrapPayload) {
  const opts = options || {};
  const totalCount = numericOrDefault(opts.totalCount, countNestedItems(pages));
  const remainingStart = numericOrDefault(opts.remainingStart, 4995);
  const limit = numericOrDefault(opts.limit, 5000);
  return ({ variables }) => {
    const pageIndex = resolvePagedRequestIndex(variables, pages.length, opts);
    if (pageIndex < 0) return { unexpected: true };
    const connection = buildPagedConnection(pages, pageIndex, opts);
    const remaining = Math.max(0, remainingStart - pageIndex);
    return makeGraphqlSuccessResponse(wrapPayload(connection, totalCount), { remaining, limit, cost: 1 });
  };
}

function wrapRepoIssuesPayload(connection, totalCount) {
  return { repository: { issues: Object.assign({ totalCount }, connection) } };
}

function wrapSearchIssuesPayload(connection, issueCount) {
  return { search: Object.assign({ issueCount }, connection) };
}

function selectBatchNodes(byId, variables) {
  const ids = Array.isArray(variables && variables.ids) ? variables.ids : [];
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

function createGraphqlBatchHandler(entries, options) {
  const opts = options || {};
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return ({ variables }) => makeGraphqlSuccessResponse({ nodes: selectBatchNodes(byId, variables) }, opts);
}

function recordApiRequest(state, request, meta) {
  const headers = request.headers();
  const info = Object.assign({ operationName: "", status: 200, variables: null }, meta);
  state.apiRequests.push({
    method: request.method(),
    url: request.url(),
    authorization: headers.authorization || "",
    operationName: info.operationName,
    status: info.status,
    variables: info.variables
  });
}

function fulfillOrUnexpected(state, route, request, meta, override) {
  if (override.unexpected) return handleUnexpected(state, route);
  const status = override.status || 200;
  recordApiRequest(state, request, Object.assign({}, meta, { status }));
  return fulfillOverride(route, override);
}

function handleUnexpected(state, route) {
  const request = route.request();
  state.unexpectedRequests.push(`${request.method()} ${request.url()}`);
  return route.abort("blockedbyclient");
}

function isAllowedHtmlPath(config, pathname) {
  return ISSUE_HTML_PATHS.has(pathname) || config.extraHtmlPaths.has(pathname);
}

function handleGithubPage(state, config, route, parsed) {
  if (parsed.pathname === "/favicon.ico") {
    return route.fulfill({ status: 204, body: "" });
  }
  if (!isAllowedHtmlPath(config, parsed.pathname)) {
    return handleUnexpected(state, route);
  }
  state.pageRequests.push(parsed.pathname);
  return route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: buildMockHtml(parsed.pathname)
  });
}

function handleRestRequest(state, config, route, parsed) {
  const request = route.request();
  if (request.method() !== "GET") return handleUnexpected(state, route);
  const spec = resolveOverride(config.restByPath, parsed.pathname, config.restDefault);
  const override = materializeOverride(spec, { request, parsed });
  if (override) return fulfillOrUnexpected(state, route, request, {}, override);
  const payload = resolveDefaultRestPayload(parsed);
  if (payload === undefined) return handleUnexpected(state, route);
  recordApiRequest(state, request, {});
  return jsonResponse(route, 200, payload);
}

function handleGraphqlRequest(state, config, route) {
  const request = route.request();
  if (request.method() !== "POST") return handleUnexpected(state, route);
  const body = parseRequestJson(request);
  const operationName = detectOperationName(body.query);
  const spec = resolveOverride(config.graphqlByOperation, operationName, config.graphqlDefault);
  const override = materializeOverride(spec, { request, operationName, variables: body.variables });
  if (override) {
    return fulfillOrUnexpected(state, route, request, { operationName, variables: body.variables }, override);
  }
  const result = buildGraphqlResponse(operationName, body.variables);
  if (!result) return handleUnexpected(state, route);
  recordApiRequest(state, request, { operationName, variables: body.variables });
  return jsonResponse(route, 200, result.payload, result.headers);
}

function createMockGithubRoutes() {
  const state = {
    apiRequests: [],
    pageRequests: [],
    unexpectedRequests: []
  };
  const config = {
    graphqlDefault: null,
    graphqlByOperation: new Map(),
    restDefault: null,
    restByPath: new Map(),
    extraHtmlPaths: new Set()
  };

  function clearOverrides() {
    config.graphqlDefault = null;
    config.restDefault = null;
    config.graphqlByOperation.clear();
    config.restByPath.clear();
    config.extraHtmlPaths.clear();
  }

  function addHtmlPath(pathname) {
    config.extraHtmlPaths.add(pathname);
  }

  function setRestFixtures(entries) {
    for (const [pathname, body] of entries) {
      config.restByPath.set(pathname, { status: 200, body });
    }
  }

  function setRestPages(pathname, pages, options) {
    config.restByPath.set(pathname, createRestPagesHandler(pages, options));
  }

  function setRestSearchPages(pages, options) {
    config.restByPath.set("/search/issues", createRestSearchHandler(pages, options));
  }

  function setGraphqlOperation(operationName, spec) {
    config.graphqlByOperation.set(operationName, spec);
  }

  function setGraphqlRepoIssuePages(pages, options) {
    config.graphqlByOperation.set("RepoIssuesPage", createGraphqlPagedHandler(pages, options, wrapRepoIssuesPayload));
  }

  function setGraphqlSearchPages(pages, options) {
    config.graphqlByOperation.set("SearchIssuesPage", createGraphqlPagedHandler(pages, options, wrapSearchIssuesPayload));
  }

  function setGraphqlBatchNodes(entries, options) {
    config.graphqlByOperation.set("BatchIssueDependencies", createGraphqlBatchHandler(entries, options));
  }

  function setGraphqlError(spec, operationName) {
    if (operationName) {
      config.graphqlByOperation.set(operationName, spec);
      return;
    }
    config.graphqlDefault = spec;
  }

  function setRestError(spec, pathname) {
    if (pathname) {
      config.restByPath.set(pathname, spec);
      return;
    }
    config.restDefault = spec;
  }

  function reset() {
    state.apiRequests.length = 0;
    state.pageRequests.length = 0;
    state.unexpectedRequests.length = 0;
    clearOverrides();
  }

  function handleApiRoute(route, parsed) {
    if (parsed.pathname === "/graphql") return handleGraphqlRequest(state, config, route);
    return handleRestRequest(state, config, route, parsed);
  }

  function handleRoute(route) {
    const urlString = route.request().url();
    if (isAllowedInternalUrl(urlString)) return route.continue();
    const parsed = new URL(urlString);
    if (parsed.origin === GITHUB_ORIGIN) return handleGithubPage(state, config, route, parsed);
    if (parsed.origin === API_ORIGIN) return handleApiRoute(route, parsed);
    return handleUnexpected(state, route);
  }

  return {
    state,
    handleRoute,
    reset,
    clearOverrides,
    setGraphqlError,
    setGraphqlOperation,
    setGraphqlRepoIssuePages,
    setGraphqlSearchPages,
    setGraphqlBatchNodes,
    setRestError,
    setRestFixtures,
    setRestPages,
    setRestSearchPages,
    addHtmlPath
  };
}

module.exports = {
  REPO_OWNER,
  REPO_NAME,
  GITHUB_ORIGIN,
  API_ORIGIN,
  makeRestIssue,
  makeExternalRestIssue,
  makeSummary,
  makeGqlIssue,
  makeGqlSummary,
  makeConnection,
  makeHttpErrorResponse,
  makeRateLimitExhaustedResponse,
  makeGraphqlSuccessResponse,
  makeGraphqlErrorResponse,
  createMockGithubRoutes
};
