const test = require("node:test");
const assert = require("node:assert/strict");
const { mapApiError } = require("../lib/github-api.js");
const {
  GRAPHQL_LIST_MAX_PAGES,
  GRAPHQL_LIST_MAX_ISSUES,
  GRAPHQL_LIST_MAX_BATCH_REQUESTS,
  GRAPHQL_LIST_MAX_NODES,
  repositoryFromIssue,
  nodeFromIssue,
  buildDependencyGraph,
  buildListDependencyGraph
} = require("../lib/graph-builder.js");
const { GRAPHQL_ENDPOINT } = require("../lib/github-graphql.js");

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

function makeGqlIssue(owner, repo, number, extras) {
  return Object.assign({
    __typename: "Issue",
    id: `I_${owner}_${repo}_${number}`,
    number,
    title: `Issue ${number}`,
    state: "OPEN",
    url: `https://github.com/${owner}/${repo}/issues/${number}`,
    repository: { name: repo, owner: { login: owner } }
  }, extras || {});
}

function makeGqlSummary(blockedBy, totalBlockedBy, blocking, totalBlocking) {
  return { blockedBy, totalBlockedBy, blocking, totalBlocking };
}

function makeGqlConn(nodes, hasNextPage, endCursor, extra) {
  return Object.assign({
    pageInfo: { hasNextPage: Boolean(hasNextPage), endCursor: endCursor || null },
    nodes
  }, extra || {});
}

test("buildListDependencyGraph uses GraphQL batching, skips redundant calls, adds context nodes, and keeps output free of graphqlId", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, query: body.query, variables: body.variables });
    if (body.query.includes("RepoIssuesPage")) {
      const page1 = body.variables.after === null;
      const nodes = page1
        ? [
          makeGqlIssue("o", "r", 1, { issueDependenciesSummary: makeGqlSummary(0, 0, 1, 1) }),
          makeGqlIssue("o", "r", 2, { issueDependenciesSummary: makeGqlSummary(1, 2, 0, 0) })
        ]
        : [makeGqlIssue("o", "r", 3, { issueDependenciesSummary: makeGqlSummary(0, 0, 0, 0) })];
      return jsonResponse({
        data: {
          repository: {
            issues: makeGqlConn(nodes, page1, page1 ? "c1" : null, { totalCount: 3 })
          }
        }
      });
    }
    if (body.query.includes("BatchIssueDependencies")) {
      return jsonResponse({
        data: {
          nodes: [
            makeGqlIssue("o", "r", 2, {
              blockedBy: makeGqlConn([makeGqlIssue("o", "r", 1)], true, "dep1")
            })
          ]
        }
      });
    }
    return jsonResponse({
      data: {
        node: {
          id: "I_o_r_2",
          blockedBy: makeGqlConn([makeGqlIssue("ext", "other", 99, { state: "CLOSED" })], false, null)
        }
      }
    });
  };

  const graph = await buildListDependencyGraph({ owner: "o", name: "r", query: "" }, "tok", { fetchImpl });
  assert.equal(graph.apiMode, "graphql");
  assert.equal(graph.fallbackUsed, false);
  assert.equal(graph.listedCount, 3);
  assert.equal(graph.contextCount, 1);
  assert.equal(graph.isolatedCount, 1);
  assert.deepEqual(graph.isolatedNodes.map((node) => node.number), [3]);
  assert.equal(graph.edges.length, 2);
  assert.equal(graph.limits.maxPages, GRAPHQL_LIST_MAX_PAGES);
  assert.equal(graph.limits.maxIssues, GRAPHQL_LIST_MAX_ISSUES);
  assert.equal(graph.limits.maxBatchRequests, GRAPHQL_LIST_MAX_BATCH_REQUESTS);
  assert.equal(graph.limits.maxNodes, GRAPHQL_LIST_MAX_NODES);
  for (const node of [...graph.nodes, ...graph.isolatedNodes]) {
    assert.equal("graphqlId" in node, false);
  }
  assert.equal(calls.length, 4);
  assert.equal(calls.every((call) => call.url === GRAPHQL_ENDPOINT), true);
  assert.equal(calls.some((call) => call.query.includes("blocking(")), false);
});

test("buildListDependencyGraph uses ISSUE_ADVANCED GraphQL search and enforces batch request and node caps", async () => {
  const queries = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    queries.push(body.query);
    if (body.query.includes("SearchIssuesPage")) {
      return jsonResponse({
        data: {
          search: makeGqlConn([
            makeGqlIssue("o", "r", 1, { issueDependenciesSummary: makeGqlSummary(1, 1, 1, 1) }),
            makeGqlIssue("o", "r", 2, { issueDependenciesSummary: makeGqlSummary(1, 1, 0, 0) })
          ], false, null, { issueCount: 2 })
        }
      });
    }
    return jsonResponse({
      data: {
        nodes: [
          makeGqlIssue("o", "r", 1, {
            blockedBy: makeGqlConn([makeGqlIssue("o", "r", 10)], false, null)
          })
        ]
      }
    });
  };

  const graph = await buildListDependencyGraph({ owner: "o", name: "r", query: "label:api" }, "tok", {
    fetchImpl,
    batchSize: 1,
    maxBatchRequests: 1,
    maxNodes: 2
  });
  assert.equal(graph.apiMode, "graphql");
  assert.match(queries[0], /type: ISSUE_ADVANCED/);
  assert.equal(graph.truncated, true);
  assert.equal(graph.nodes.length, 2);
});

test("buildDependencyGraph uses GraphQL BFS frontier batching and keeps output clean", async () => {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (body.query.includes("DetailRootIssue")) {
      return jsonResponse({
        data: {
          repository: {
            issue: makeGqlIssue("o", "r", 2, {
              blockedBy: makeGqlConn([makeGqlIssue("o", "r", 1)], false, null),
              blocking: makeGqlConn([makeGqlIssue("o", "r", 3)], false, null)
            })
          }
        }
      });
    }
    return jsonResponse({
      data: {
        nodes: [
          makeGqlIssue("o", "r", 1, {
            blockedBy: makeGqlConn([], false, null),
            blocking: makeGqlConn([makeGqlIssue("o", "r", 2)], false, null)
          }),
          makeGqlIssue("o", "r", 3, {
            blockedBy: makeGqlConn([makeGqlIssue("o", "r", 2)], false, null),
            blocking: makeGqlConn([makeGqlIssue("o", "r", 4)], false, null)
          })
        ]
      }
    });
  };

  const graph = await buildDependencyGraph({ owner: "o", name: "r", number: "2" }, "tok", {
    fetchImpl,
    maxDepth: 2,
    maxNodes: 10
  });
  assert.equal(graph.apiMode, "graphql");
  assert.equal(graph.fallbackUsed, false);
  assert.equal(graph.nodes.length, 4);
  assert.equal(graph.edges.length, 3);
  assert.equal(graph.blockedByCount, 1);
  assert.equal(graph.blockingCount, 2);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].variables.ids, ["I_o_r_1", "I_o_r_3"]);
  for (const node of graph.nodes) {
    assert.equal("graphqlId" in node, false);
  }
});

test("buildListDependencyGraph and buildDependencyGraph skip GraphQL without token or when disabled", async () => {
  const base = "https://api.github.com/repos/o/r/issues";
  const mock = createMockFetch({
    [`${base}?state=open&per_page=100`]: () => jsonResponse([]),
    [`${base}/2`]: () => jsonResponse(makeIssue("o", "r", 2)),
    [`${base}/2/dependencies/blocked_by?per_page=100`]: () => jsonResponse([]),
    [`${base}/2/dependencies/blocking?per_page=100`]: () => jsonResponse([])
  });

  const list = await buildListDependencyGraph({ owner: "o", name: "r", query: "" }, "", { fetchImpl: mock.fetchImpl });
  const detail = await buildDependencyGraph({ owner: "o", name: "r", number: "2" }, "tok", {
    fetchImpl: mock.fetchImpl,
    preferGraphql: false
  });
  assert.equal(list.apiMode, "rest");
  assert.equal(list.fallbackUsed, false);
  assert.equal(list.manualRest, false);
  assert.equal("rateLimit" in list, false);
  assert.equal(detail.apiMode, "rest");
  assert.equal(detail.fallbackUsed, false);
  assert.equal(detail.manualRest, true);
  assert.equal("rateLimit" in detail, false);
  assert.equal(mock.calls.includes(GRAPHQL_ENDPOINT), false);
});

test("aggregates rateLimit across multi-request GraphQL loads and preserves it across REST fallback", async () => {
  const listFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.query.includes("RepoIssuesPage")) {
      return jsonResponse({
        data: {
          rateLimit: { remaining: 4990, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 2 },
          repository: {
            issues: makeGqlConn([
              makeGqlIssue("o", "r", 1, { issueDependenciesSummary: makeGqlSummary(1, 1, 0, 0) })
            ], false, null, { totalCount: 1 })
          }
        }
      });
    }
    return jsonResponse({
      data: {
        rateLimit: { remaining: 4987, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 3 },
        nodes: [makeGqlIssue("o", "r", 1, { blockedBy: makeGqlConn([], false, null) })]
      }
    });
  };
  const listGraph = await buildListDependencyGraph({ owner: "o", name: "r", query: "" }, "tok", {
    fetchImpl: listFetch
  });
  assert.equal(listGraph.manualRest, false);
  assert.deepEqual(listGraph.rateLimit, {
    remaining: 4987,
    limit: 5000,
    resetAt: "2026-12-25T19:00:00Z",
    cost: 5
  });

  const detailFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.query.includes("DetailRootIssue")) {
      return jsonResponse({
        data: {
          rateLimit: { remaining: 4980, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 1 },
          repository: {
            issue: makeGqlIssue("o", "r", 2, {
              blockedBy: makeGqlConn([makeGqlIssue("o", "r", 1)], false, null),
              blocking: makeGqlConn([], false, null)
            })
          }
        }
      });
    }
    return jsonResponse({
      data: {
        rateLimit: { remaining: 4978, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 2 },
        nodes: [
          makeGqlIssue("o", "r", 1, {
            blockedBy: makeGqlConn([], false, null),
            blocking: makeGqlConn([], false, null)
          })
        ]
      }
    });
  };
  const detailGraph = await buildDependencyGraph({ owner: "o", name: "r", number: "2" }, "tok", {
    fetchImpl: detailFetch,
    maxDepth: 2
  });
  assert.equal(detailGraph.manualRest, false);
  assert.deepEqual(detailGraph.rateLimit, {
    remaining: 4978,
    limit: 5000,
    resetAt: "2026-12-25T19:00:00Z",
    cost: 3
  });

  const base = "https://api.github.com/repos/o/r/issues";
  const exhaustedFetch = async (url) => {
    if (url === GRAPHQL_ENDPOINT) {
      return jsonResponse(
        { data: null, errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] },
        200,
        { "X-RateLimit-Remaining": "0", "X-RateLimit-Limit": "5000", "X-RateLimit-Reset": "1798225200" }
      );
    }
    if (url === `${base}?state=open&per_page=100`) return jsonResponse([]);
    return jsonResponse([]);
  };
  const fallbackGraph = await buildListDependencyGraph({ owner: "o", name: "r", query: "" }, "tok", {
    fetchImpl: exhaustedFetch
  });
  assert.equal(fallbackGraph.fallbackUsed, true);
  assert.equal(fallbackGraph.manualRest, false);
  assert.equal(fallbackGraph.rateLimit.remaining, 0);
  assert.equal(fallbackGraph.rateLimit.limit, 5000);
});

test("GraphQL errors fall back to REST while HTTP 401 aborts without fallback", async () => {
  const base = "https://api.github.com/repos/o/r/issues";
  const fallbackMock = async (url) => {
    if (url === GRAPHQL_ENDPOINT) {
      return jsonResponse({ data: null, errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] });
    }
    if (url === `${base}?state=open&per_page=100`) return jsonResponse([]);
    if (url === `${base}/2`) return jsonResponse(makeIssue("o", "r", 2));
    return jsonResponse([]);
  };

  const list = await buildListDependencyGraph({ owner: "o", name: "r", query: "" }, "tok", { fetchImpl: fallbackMock });
  assert.equal(list.apiMode, "rest");
  assert.equal(list.fallbackUsed, true);
  assert.match(list.fallbackReason, /rate limit/i);

  const detail = await buildDependencyGraph({ owner: "o", name: "r", number: "2" }, "tok", { fetchImpl: fallbackMock });
  assert.equal(detail.apiMode, "rest");
  assert.equal(detail.fallbackUsed, true);

  const authCalls = [];
  const authMock = async (url) => {
    authCalls.push(url);
    return jsonResponse({ message: "Bad credentials" }, 401);
  };
  await assert.rejects(
    () => buildListDependencyGraph({ owner: "o", name: "r", query: "" }, "bad", { fetchImpl: authMock }),
    /Token abgelehnt/
  );
  assert.deepEqual(authCalls, [GRAPHQL_ENDPOINT]);

  const doubleFailMock = async (url) => {
    if (url === GRAPHQL_ENDPOINT) throw new Error("network down");
    return jsonResponse({ message: "boom" }, 500);
  };
  await assert.rejects(
    () => buildListDependencyGraph({ owner: "o", name: "r", query: "" }, "tok", { fetchImpl: doubleFailMock }),
    /500/
  );
});

test("validates repo/issue inputs and falls back on malformed repository_url and issue fields", async () => {
  await assert.rejects(() => buildDependencyGraph(null, ""), /Repository konnte nicht/);
  await assert.rejects(() => buildDependencyGraph({ owner: "o", name: 123, number: "1" }, ""), /Repository konnte nicht/);
  await assert.rejects(() => buildDependencyGraph({ owner: "bad/owner", name: "r", number: "1" }, ""), /Ungültiger Repository-Name/);
  await assert.rejects(() => buildDependencyGraph({ owner: "o", name: "r", number: "abc" }, ""), /Ungültige Issue-Nummer/);
  await assert.rejects(() => buildListDependencyGraph({ owner: "o", name: "r", query: 123 }, ""), /Ungültiger Suchfilter/);

  const fallback = { owner: "fb", name: "repo" };
  assert.deepEqual(repositoryFromIssue({ repository_url: "not-a-url" }, fallback), fallback);
  assert.deepEqual(repositoryFromIssue({ repository_url: "https://evil.example/repos/a/b" }, fallback), fallback);
  assert.deepEqual(repositoryFromIssue({ repository_url: "https://api.github.com/users/foo" }, fallback), fallback);
  assert.deepEqual(repositoryFromIssue({ repository_url: "https://api.github.com/repos/a/b" }, fallback), { owner: "a", name: "b" });

  const normalized = nodeFromIssue({ number: 7 }, fallback, 0);
  assert.equal(normalized.title, "Issue #7");
  assert.equal(normalized.state, "open");
  assert.equal(normalized.htmlUrl, "https://github.com/fb/repo/issues/7");
  assert.equal(normalized.isPullRequest, false);
});

test("formats empty and oversized GraphQL fallback reasons", async () => {
  const base = "https://api.github.com/repos/o/r/issues";
  const emptyErrFetch = async (url) => {
    if (url === GRAPHQL_ENDPOINT) throw new Error("   ");
    return jsonResponse([]);
  };
  const emptyRes = await buildListDependencyGraph({ owner: "o", name: "r" }, "tok", { fetchImpl: emptyErrFetch });
  assert.equal(emptyRes.fallbackUsed, true);
  assert.equal(emptyRes.fallbackReason, "GraphQL-Anfrage fehlgeschlagen");

  const longMessage = "x".repeat(200);
  const longErrFetch = async (url) => {
    if (url === GRAPHQL_ENDPOINT) throw new Error(longMessage);
    if (url === `${base}?state=open&per_page=100`) return jsonResponse([]);
    return jsonResponse([]);
  };
  const longRes = await buildListDependencyGraph({ owner: "o", name: "r" }, "tok", { fetchImpl: longErrFetch });
  assert.equal(longRes.fallbackReason.length, 160);
  assert.equal(longRes.fallbackReason.endsWith("…"), true);
});

test("handles GraphQL pagination truncation, missing graphqlId, unknown batch entries, and blocking batches", async () => {
  const detailMock = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.query.includes("DetailRootIssue")) {
      return jsonResponse({
        data: {
          repository: {
            issue: makeGqlIssue("o", "r", 1, {
              blockedBy: makeGqlConn([makeGqlIssue("o", "r", 2, { id: "" })], true, null),
              blocking: makeGqlConn([makeGqlIssue("o", "r", 3)], true, "c1")
            })
          }
        }
      });
    }
    if (body.query.includes("IssueDependencyPage")) {
      return jsonResponse({
        data: {
          node: {
            id: "I_o_r_1",
            blocking: makeGqlConn([makeGqlIssue("o", "r", 4)], true, null)
          }
        }
      });
    }
    return jsonResponse({
      data: {
        nodes: [
          makeGqlIssue("o", "r", 999, { id: "I_unknown" }),
          makeGqlIssue("o", "r", 3, {
            blockedBy: makeGqlConn([], false, null),
            blocking: makeGqlConn([makeGqlIssue("o", "r", 5)], false, null)
          })
        ]
      }
    });
  };
  const detail = await buildDependencyGraph({ owner: "o", name: "r", number: "1" }, "tok", {
    fetchImpl: detailMock,
    maxDepth: 2,
    maxBatchRequests: 2
  });
  assert.equal(detail.truncated, true);
  assert.equal(detail.nodes.some((n) => n.number === 5), true);

  const listBlockingMock = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.query.includes("RepoIssuesPage")) {
      return jsonResponse({
        data: {
          repository: {
            issues: makeGqlConn([
              makeGqlIssue("o", "r", 1, { issueDependenciesSummary: makeGqlSummary(0, 0, 1, 1) }),
              makeGqlIssue("o", "r", 2, { id: "", issueDependenciesSummary: makeGqlSummary(1, 1, 0, 0) })
            ], false, null, { totalCount: 2 })
          }
        }
      });
    }
    return jsonResponse({
      data: {
        nodes: [
          makeGqlIssue("o", "r", 999, { id: "I_not_listed", blocking: makeGqlConn([], false, null) }),
          makeGqlIssue("o", "r", 1, { blocking: makeGqlConn([makeGqlIssue("o", "r", 3)], false, null) })
        ]
      }
    });
  };
  const list = await buildListDependencyGraph({ owner: "o", name: "r" }, "tok", { fetchImpl: listBlockingMock });
  assert.equal(list.truncated, true);
  assert.equal(list.edges.length, 1);
});

test("handles REST list summary fallbacks, empty summaries, null tokens, and blocking budget truncation", async () => {
  const base = "https://api.github.com/repos/o/r/issues";
  const issue1 = makeIssue("o", "r", 1, { issue_dependencies_summary: { blocked_by: 0, blocking: 1 } });
  const issue2 = makeIssue("o", "r", 2, { issue_dependencies_summary: {} });
  const issue3 = makeIssue("o", "r", 3, { issue_dependencies_summary: { blocked_by: 0, blocking: 1 } });
  const mock = createMockFetch({
    [`${base}?state=open&per_page=100`]: () => jsonResponse([issue1, issue2, issue3]),
    [`${base}/2/dependencies/blocked_by?per_page=100`]: () => jsonResponse([]),
    [`${base}/1/dependencies/blocking?per_page=100`]: () => jsonResponse([makeIssue("o", "r", 2)])
  });

  const graph = await buildListDependencyGraph({ owner: "o", name: "r" }, null, {
    fetchImpl: mock.fetchImpl,
    maxDepRequests: 2
  });
  assert.equal(graph.truncated, true);
  assert.equal(graph.edges.length, 1);
});

test("emits progress phases for GraphQL list/detail, REST list/detail, fallback, and ignores throwing callbacks", async () => {
  const gqlListEvents = [];
  const gqlListFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.query.includes("RepoIssuesPage")) {
      return jsonResponse({
        data: {
          repository: {
            issues: makeGqlConn([
              makeGqlIssue("o", "r", 1, { issueDependenciesSummary: makeGqlSummary(1, 1, 0, 0) }),
              makeGqlIssue("o", "r", 2, { issueDependenciesSummary: makeGqlSummary(1, 1, 0, 0) })
            ], false, null, { totalCount: 2 })
          }
        }
      });
    }
    return jsonResponse({
      data: {
        nodes: body.variables.ids.map((id) => ({
          __typename: "Issue",
          id,
          number: id.endsWith("1") ? 1 : 2,
          title: id,
          state: "OPEN",
          url: "https://github.com/o/r/issues/1",
          repository: { name: "r", owner: { login: "o" } },
          blockedBy: makeGqlConn([], false, null)
        }))
      }
    });
  };

  await buildListDependencyGraph({ owner: "o", name: "r", query: "" }, "tok", {
    fetchImpl: gqlListFetch,
    batchSize: 1,
    onProgress: (event) => gqlListEvents.push(event)
  });
  assert.deepEqual(
    gqlListEvents.map((e) => e.phase),
    ["issues", "issues_loaded", "batches", "batches", "batches"]
  );
  assert.deepEqual(
    gqlListEvents.slice(2).map((e) => `${e.completed}/${e.total}`),
    ["0/2", "1/2", "2/2"]
  );

  // REST list fallback after GraphQL error emits fallback + rest progress events.
  const base = "https://api.github.com/repos/o/r/issues";
  const fallbackEvents = [];
  const fallbackFetch = async (url) => {
    if (url === GRAPHQL_ENDPOINT) {
      return jsonResponse({ data: null, errors: [{ type: "SERVICE_UNAVAILABLE", message: "down" }] });
    }
    if (url === `${base}?state=open&per_page=100`) {
      return jsonResponse([makeIssue("o", "r", 1, { issue_dependencies_summary: makeSummary(1, 1, 0, 0) })]);
    }
    return jsonResponse([]);
  };
  await buildListDependencyGraph({ owner: "o", name: "r", query: "" }, "tok", {
    fetchImpl: fallbackFetch,
    onProgress: (event) => fallbackEvents.push(event)
  });
  assert.deepEqual(
    fallbackEvents.map((e) => `${e.phase}:${e.apiMode}`),
    ["fallback:rest", "issues:rest", "issues_loaded:rest", "batches:rest", "batches:rest"]
  );

  // GraphQL detail emits detail_root and detail_batches.
  const gqlDetailEvents = [];
  const gqlDetailFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.query.includes("DetailRootIssue")) {
      return jsonResponse({
        data: {
          repository: {
            issue: makeGqlIssue("o", "r", 1, {
              blockedBy: makeGqlConn([makeGqlIssue("o", "r", 2)], false, null),
              blocking: makeGqlConn([], false, null)
            })
          }
        }
      });
    }
    return jsonResponse({
      data: {
        nodes: [makeGqlIssue("o", "r", 2, {
          blockedBy: makeGqlConn([], false, null),
          blocking: makeGqlConn([], false, null)
        })]
      }
    });
  };
  await buildDependencyGraph({ owner: "o", name: "r", number: "1" }, "tok", {
    fetchImpl: gqlDetailFetch,
    maxDepth: 2,
    onProgress: (event) => gqlDetailEvents.push(event)
  });
  assert.deepEqual(
    gqlDetailEvents.map((e) => e.phase),
    ["detail_root", "detail_batches", "detail_batches"]
  );
  assert.equal(gqlDetailEvents[1].depth, 2);

  // REST detail emits detail_root + detail_batches and survives throwing onProgress.
  const restDetailEvents = [];
  const restDetailFetch = async (url) => {
    if (url === `${base}/1`) return jsonResponse(makeIssue("o", "r", 1));
    return jsonResponse([]);
  };
  await buildDependencyGraph({ owner: "o", name: "r", number: "1" }, "", {
    fetchImpl: restDetailFetch,
    maxDepth: 2,
    onProgress: (event) => restDetailEvents.push(event)
  });
  assert.deepEqual(
    restDetailEvents.map((e) => e.phase),
    ["detail_root", "detail_batches", "detail_batches"]
  );

  const throwingRes = await buildDependencyGraph({ owner: "o", name: "r", number: "1" }, "", {
    fetchImpl: restDetailFetch,
    onProgress: () => {
      throw new Error("progress sink failed");
    }
  });
  assert.equal(throwingRes.ok, true);
});
