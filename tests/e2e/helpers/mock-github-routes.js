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

function makeRestIssue(number, title, summary) {
  const issue = {
    number,
    title,
    state: "open",
    html_url: `${GITHUB_ORIGIN}/${REPO_OWNER}/${REPO_NAME}/issues/${number}`,
    repository_url: `${API_ORIGIN}/repos/${REPO_OWNER}/${REPO_NAME}`,
    pull_request: null
  };
  if (summary) issue.issue_dependencies_summary = summary;
  return issue;
}

function makeSummary(blockedBy, blocking) {
  return {
    blocked_by: blockedBy,
    total_blocked_by: blockedBy,
    blocking,
    total_blocking: blocking
  };
}

function makeGqlIssue(id, number, title) {
  return {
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
}

function makeConnection(nodes) {
  return {
    pageInfo: { hasNextPage: false, endCursor: null },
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
  ["I_e2e_12", Object.assign({}, GQL_12, { blockedBy: makeConnection([GQL_10]), blocking: makeConnection([]) })]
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

function rateLimitHeaders(remaining, resetHeader) {
  return {
    "X-RateLimit-Remaining": String(remaining),
    "X-RateLimit-Limit": "5000",
    "X-RateLimit-Reset": resetHeader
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

function recordApiRequest(state, request, operationName) {
  const headers = request.headers();
  state.apiRequests.push({
    method: request.method(),
    url: request.url(),
    authorization: headers.authorization || "",
    operationName: operationName || ""
  });
}

function handleUnexpected(state, route) {
  const request = route.request();
  state.unexpectedRequests.push(`${request.method()} ${request.url()}`);
  return route.abort("blockedbyclient");
}

function handleGithubPage(state, route, parsed) {
  if (parsed.pathname === "/favicon.ico") {
    return route.fulfill({ status: 204, body: "" });
  }
  if (!ISSUE_HTML_PATHS.has(parsed.pathname)) {
    return handleUnexpected(state, route);
  }
  state.pageRequests.push(parsed.pathname);
  return route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: buildMockHtml(parsed.pathname)
  });
}

function handleRestRequest(state, route, parsed) {
  const request = route.request();
  if (request.method() !== "GET") return handleUnexpected(state, route);
  if (parsed.pathname === `${REPO_PREFIX}/issues` && parsed.searchParams.get("state") === "open") {
    recordApiRequest(state, request, "");
    return jsonResponse(route, 200, [ISSUE_20, ISSUE_21, ISSUE_22, ISSUE_23]);
  }
  if (!REST_GET_FIXTURES.has(parsed.pathname)) {
    return handleUnexpected(state, route);
  }
  recordApiRequest(state, request, "");
  return jsonResponse(route, 200, REST_GET_FIXTURES.get(parsed.pathname));
}

function handleGraphqlRequest(state, route) {
  const request = route.request();
  if (request.method() !== "POST") return handleUnexpected(state, route);
  const body = parseRequestJson(request);
  const operationName = detectOperationName(body.query);
  const result = buildGraphqlResponse(operationName, body.variables);
  if (!result) return handleUnexpected(state, route);
  recordApiRequest(state, request, operationName);
  return jsonResponse(route, 200, result.payload, result.headers);
}

function createMockGithubRoutes() {
  const state = {
    apiRequests: [],
    pageRequests: [],
    unexpectedRequests: []
  };

  function reset() {
    state.apiRequests.length = 0;
    state.pageRequests.length = 0;
    state.unexpectedRequests.length = 0;
  }

  function handleApiRoute(route, parsed) {
    if (parsed.pathname === "/graphql") return handleGraphqlRequest(state, route);
    return handleRestRequest(state, route, parsed);
  }

  function handleRoute(route) {
    const urlString = route.request().url();
    if (isAllowedInternalUrl(urlString)) return route.continue();
    const parsed = new URL(urlString);
    if (parsed.origin === GITHUB_ORIGIN) return handleGithubPage(state, route, parsed);
    if (parsed.origin === API_ORIGIN) return handleApiRoute(route, parsed);
    return handleUnexpected(state, route);
  }

  return { state, handleRoute, reset };
}

module.exports = {
  REPO_OWNER,
  REPO_NAME,
  GITHUB_ORIGIN,
  API_ORIGIN,
  createMockGithubRoutes
};
