const test = require("node:test");
const assert = require("node:assert/strict");
const { mapApiError } = require("../lib/github-api.js");
const {
  buildDependencyGraph,
  buildListDependencyGraph
} = require("../lib/graph-builder.js");

function makeIssue(owner, repo, number, extras) {
  return Object.assign({
    number,
    title: `Issue ${number}`,
    state: "open",
    html_url: `https://github.com/${owner}/${repo}/issues/${number}`,
    repository_url: `https://api.github.com/repos/${owner}/${repo}`
  }, extras || {});
}

function makeSummary(blockedBy, totalBlockedBy, blocking, totalBlocking) {
  return {
    blocked_by: blockedBy,
    total_blocked_by: totalBlockedBy,
    blocking,
    total_blocking: totalBlocking
  };
}

function jsonResponse(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ "Content-Type": "application/json" }, headers || {})
  });
}

function createMockFetch(routes) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const handler = routes[url];
    if (!handler) {
      throw new Error(`Unexpected fetch URL: ${url}`);
    }
    return handler();
  };
  return { calls, fetchImpl };
}

test("mapApiError covers auth, rate limit, permissions, 404, 410, 422, and fallback", () => {
  assert.match(mapApiError(401, null), /Token abgelehnt/);
  assert.match(mapApiError(403, "0"), /API-Limit/);
  assert.match(mapApiError(403, "10"), /Zugriff verweigert/);
  assert.match(mapApiError(404, null), /nicht gefunden/);
  assert.match(mapApiError(410, null), /410/);
  assert.match(mapApiError(422, null), /422/);
  assert.match(mapApiError(500, null), /500/);
});

test("buildDependencyGraph traverses both directions, deduplicates edges, and truncates at limits", async () => {
  const base = "https://api.github.com/repos/o/r/issues";
  const mock = createMockFetch({
    [`${base}/2`]: () => jsonResponse(makeIssue("o", "r", 2)),
    [`${base}/2/dependencies/blocked_by?per_page=100`]: () => jsonResponse([makeIssue("o", "r", 1)]),
    [`${base}/2/dependencies/blocking?per_page=100`]: () => jsonResponse([makeIssue("o", "r", 3)]),
    [`${base}/1/dependencies/blocked_by?per_page=100`]: () => jsonResponse([]),
    [`${base}/1/dependencies/blocking?per_page=100`]: () => jsonResponse([makeIssue("o", "r", 2)]),
    [`${base}/3/dependencies/blocked_by?per_page=100`]: () => jsonResponse([makeIssue("o", "r", 2)]),
    [`${base}/3/dependencies/blocking?per_page=100`]: () => jsonResponse([])
  });

  const graph = await buildDependencyGraph({ owner: "o", name: "r", number: "2" }, "tok", {
    fetchImpl: mock.fetchImpl,
    maxDepth: 2,
    maxNodes: 10
  });

  assert.equal(graph.ok, true);
  assert.equal(graph.mode, "issue");
  assert.equal(graph.rootId, "o/r#2");
  assert.equal(graph.nodes.length, 3);
  assert.equal(graph.edges.length, 2);
  assert.equal(graph.blockedByCount, 1);
  assert.equal(graph.blockingCount, 1);
  assert.equal(graph.truncated, false);
});

test("buildDependencyGraph sets truncated when maxNodes or maxDepth is reached", async () => {
  const base = "https://api.github.com/repos/o/r/issues";
  const mock = createMockFetch({
    [`${base}/1`]: () => jsonResponse(makeIssue("o", "r", 1)),
    [`${base}/1/dependencies/blocked_by?per_page=100`]: () => jsonResponse([makeIssue("o", "r", 2)]),
    [`${base}/1/dependencies/blocking?per_page=100`]: () => jsonResponse([makeIssue("o", "r", 3)])
  });

  const graph = await buildDependencyGraph({ owner: "o", name: "r", number: "1" }, "", {
    fetchImpl: mock.fetchImpl,
    maxDepth: 1,
    maxNodes: 2
  });

  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.truncated, true);
});

test("buildListDependencyGraph uses REST, skips empty summaries, avoids redundant blocking calls, and separates isolated nodes", async () => {
  const base = "https://api.github.com/repos/o/r/issues";
  const issue1 = makeIssue("o", "r", 1, { issue_dependencies_summary: makeSummary(0, 0, 1, 1) });
  const issue2 = makeIssue("o", "r", 2, { issue_dependencies_summary: makeSummary(1, 1, 0, 0) });
  const issue3 = makeIssue("o", "r", 3, { issue_dependencies_summary: makeSummary(0, 0, 0, 0) });
  const pr4 = makeIssue("o", "r", 4, { pull_request: { url: "x" }, issue_dependencies_summary: makeSummary(1, 1, 0, 0) });

  const mock = createMockFetch({
    [`${base}?state=open&per_page=100`]: () => jsonResponse([issue1, issue2, issue3, pr4]),
    [`${base}/2/dependencies/blocked_by?per_page=100`]: () => jsonResponse([makeIssue("o", "r", 1)])
  });

  const graph = await buildListDependencyGraph({ owner: "o", name: "r", query: "" }, "", {
    fetchImpl: mock.fetchImpl
  });

  assert.equal(graph.ok, true);
  assert.equal(graph.mode, "list");
  assert.equal(graph.listedCount, 3);
  assert.equal(graph.connectedCount, 2);
  assert.equal(graph.contextCount, 0);
  assert.equal(graph.isolatedCount, 1);
  assert.deepEqual(graph.isolatedNodes.map((n) => n.number), [3]);
  assert.deepEqual(graph.edges, [{ from: "o/r#1", to: "o/r#2" }]);
  assert.equal(mock.calls.length, 2);
});

test("buildListDependencyGraph adds out-of-filter blockers and cross-repo blocking targets as context nodes", async () => {
  const searchUrl = "https://api.github.com/search/issues?q=repo%3Ao%2Fr%20is%3Aissue%20label%3Aapi&advanced_search=true&per_page=100";
  const base = "https://api.github.com/repos/o/r/issues";
  const issue10 = makeIssue("o", "r", 10, { issue_dependencies_summary: makeSummary(0, 1, 1, 1) });
  const closedBlocker = makeIssue("o", "r", 5, { state: "closed" });
  const externalTarget = makeIssue("ext", "other", 99, { state: "open" });

  const mock = createMockFetch({
    [searchUrl]: () => jsonResponse({ total_count: 1, incomplete_results: false, items: [issue10] }),
    [`${base}/10/dependencies/blocked_by?per_page=100`]: () => jsonResponse([closedBlocker]),
    [`${base}/10/dependencies/blocking?per_page=100`]: () => jsonResponse([externalTarget])
  });

  const graph = await buildListDependencyGraph({ owner: "o", name: "r", query: "label:api" }, "tok", {
    fetchImpl: mock.fetchImpl
  });

  assert.equal(graph.listedCount, 1);
  assert.equal(graph.contextCount, 2);
  assert.equal(graph.edges.length, 2);
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  assert.equal(byId.get("o/r#5").inFilter, false);
  assert.equal(byId.get("o/r#5").isExternal, false);
  assert.equal(byId.get("ext/other#99").inFilter, false);
  assert.equal(byId.get("ext/other#99").isExternal, true);
});

test("buildListDependencyGraph falls back to fetching dependencies when summary is missing and enforces caps", async () => {
  const base = "https://api.github.com/repos/o/r/issues";
  const issue1 = makeIssue("o", "r", 1);
  const issue2 = makeIssue("o", "r", 2);

  const mock = createMockFetch({
    [`${base}?state=open&per_page=100`]: () => jsonResponse([issue1, issue2]),
    [`${base}/1/dependencies/blocked_by?per_page=100`]: () => jsonResponse([])
  });

  const graph = await buildListDependencyGraph({ owner: "o", name: "r", query: "is:open" }, "", {
    fetchImpl: mock.fetchImpl,
    maxDepRequests: 1
  });

  assert.equal(graph.truncated, true);
  assert.equal(mock.calls.length, 2);
});

test("buildListDependencyGraph surfaces 422 errors from Search API", async () => {
  const searchUrl = "https://api.github.com/search/issues?q=repo%3Ao%2Fr%20is%3Aissue%20bad%3Aquery&advanced_search=true&per_page=100";
  const mock = createMockFetch({
    [searchUrl]: () => jsonResponse({ message: "Validation Failed" }, 422)
  });

  await assert.rejects(
    () => buildListDependencyGraph({ owner: "o", name: "r", query: "bad:query" }, "", {
      fetchImpl: mock.fetchImpl
    }),
    /422/
  );
});

test("buildListDependencyGraph marks truncated when maxNodes cap prevents adding edge endpoints", async () => {
  const base = "https://api.github.com/repos/o/r/issues";
  const issue1 = makeIssue("o", "r", 1, { issue_dependencies_summary: makeSummary(2, 2, 0, 0) });

  const mock = createMockFetch({
    [`${base}?state=open&per_page=100`]: () => jsonResponse([issue1]),
    [`${base}/1/dependencies/blocked_by?per_page=100`]: () => jsonResponse([
      makeIssue("o", "r", 2),
      makeIssue("o", "r", 3)
    ])
  });

  const graph = await buildListDependencyGraph({ owner: "o", name: "r", query: "" }, "", {
    fetchImpl: mock.fetchImpl,
    maxNodes: 2
  });

  assert.equal(graph.truncated, true);
  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.edges.length, 1);
});
