const test = require("node:test");
const assert = require("node:assert/strict");
const {
  GRAPHQL_ENDPOINT,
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
} = require("../lib/github-graphql.js");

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

function makeConnection(nodes, hasNextPage, endCursor, extra) {
  return Object.assign({
    pageInfo: { hasNextPage: Boolean(hasNextPage), endCursor: endCursor || null },
    nodes
  }, extra || {});
}

function jsonResponse(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ "Content-Type": "application/json" }, headers || {})
  });
}

function createGraphqlMock(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : null;
    const call = { url, method: init && init.method, headers: init && init.headers, body };
    calls.push(call);
    return handler(call, calls.length - 1);
  };
  return { calls, fetchImpl };
}

test("GraphQL query builders expose required variables, fragments, and reject invalid directions", () => {
  const repoQuery = buildRepoIssuesQuery();
  assert.match(repoQuery, /\$owner: String!/);
  assert.match(repoQuery, /\$states: \[IssueState!\]/);
  assert.match(repoQuery, /fragment IssueCoreFields on Issue/);
  assert.match(repoQuery, /fragment IssueSummaryFields on Issue/);

  const searchQuery = buildSearchIssuesQuery();
  assert.match(searchQuery, /type: ISSUE_ADVANCED/);
  assert.match(searchQuery, /\.\.\. on Issue/);
  assert.match(searchQuery, /issueDependenciesSummary/);

  const detailQuery = buildDetailRootQuery();
  assert.match(detailQuery, /issue\(number: \$number\)/);
  assert.match(detailQuery, /blockedBy\(first: \$depFirst\)/);
  assert.match(detailQuery, /blocking\(first: \$depFirst\)/);

  const blockedOnly = buildBatchDependenciesQuery("blockedBy");
  assert.match(blockedOnly, /blockedBy\(first: \$depFirst\)/);
  assert.doesNotMatch(blockedOnly, /blocking\(first: \$depFirst\)/);

  const blockingOnly = buildBatchDependenciesQuery("blocking");
  assert.match(blockingOnly, /blocking\(first: \$depFirst\)/);
  assert.doesNotMatch(blockingOnly, /blockedBy\(first: \$depFirst\)/);

  const both = buildBatchDependenciesQuery("both");
  assert.match(both, /blockedBy\(first: \$depFirst\)/);
  assert.match(both, /blocking\(first: \$depFirst\)/);
  assert.throws(() => buildBatchDependenciesQuery("invalid"), /Richtung/);

  assert.match(buildNodeDependencyPageQuery("blockedBy"), /node\(id: \$id\)/);
  assert.match(buildNodeDependencyPageQuery("blocking"), /blocking\(first: \$first, after: \$after\)/);
  assert.throws(() => buildNodeDependencyPageQuery("both"), /richtung/i);
});

test("GraphQL mapping helpers normalize states, summaries, issues, and filter non-issue nodes", () => {
  assert.deepEqual(statesForFilter("open"), ["OPEN"]);
  assert.deepEqual(statesForFilter("closed"), ["CLOSED"]);
  assert.deepEqual(statesForFilter("all"), ["OPEN", "CLOSED"]);
  assert.deepEqual(statesForFilter("unknown"), ["OPEN"]);

  assert.equal(normalizeGraphqlState("CLOSED"), "closed");
  assert.equal(normalizeGraphqlState("OPEN"), "open");
  assert.equal(normalizeGraphqlState(null), "open");

  assert.equal(mapGraphqlSummary(null), null);
  assert.deepEqual(
    mapGraphqlSummary({ blockedBy: 1, totalBlockedBy: 2, blocking: 3, totalBlocking: 4 }),
    { blocked_by: 1, total_blocked_by: 2, blocking: 3, total_blocking: 4 }
  );

  const raw = mapGraphqlIssueToRaw(makeGqlIssue("o", "r", 7, {
    state: "CLOSED",
    issueDependenciesSummary: { blockedBy: 0, totalBlockedBy: 1, blocking: 1, totalBlocking: 1 }
  }));
  assert.equal(raw.graphqlId, "I_o_r_7");
  assert.equal(raw.state, "closed");
  assert.equal(raw.repository_url, "https://api.github.com/repos/o/r");
  assert.equal(raw.pull_request, null);
  assert.equal(raw.issue_dependencies_summary.total_blocked_by, 1);

  const fallbackRaw = mapGraphqlIssueToRaw({ number: 9, title: "Fallback" }, { owner: "a", name: "b" });
  assert.equal(fallbackRaw.repository_url, "https://api.github.com/repos/a/b");
  assert.equal(fallbackRaw.html_url, "https://github.com/a/b/issues/9");

  assert.equal(isGraphqlIssueNode(null), false);
  assert.equal(isGraphqlIssueNode({ __typename: "PullRequest", number: 5 }), false);
  assert.equal(isGraphqlIssueNode({ __typename: "Issue", number: 5 }), true);
  assert.equal(isGraphqlIssueNode({ number: 5 }), true);
});

test("postGraphql validates token, sends bearer POST, and handles HTTP status errors", async () => {
  await assert.rejects(() => postGraphql("query { viewer { login } }", {}, ""), /Token/);

  const okMock = createGraphqlMock(() => jsonResponse({ data: { ok: true } }));
  const data = await postGraphql("query { ok }", { x: 1 }, "secret", okMock.fetchImpl);
  assert.deepEqual(data, { ok: true });
  assert.equal(okMock.calls[0].url, GRAPHQL_ENDPOINT);
  assert.equal(okMock.calls[0].method, "POST");
  assert.equal(okMock.calls[0].headers.Authorization, "Bearer secret");
  assert.deepEqual(okMock.calls[0].body.variables, { x: 1 });

  const authMock = createGraphqlMock(() => jsonResponse({ message: "Bad credentials" }, 401));
  await assert.rejects(
    () => postGraphql("query { ok }", {}, "bad", authMock.fetchImpl),
    (err) => err.status === 401 && err.isAuthError === true
  );

  const limitMock = createGraphqlMock(() => jsonResponse({}, 403, { "X-RateLimit-Remaining": "0" }));
  await assert.rejects(() => postGraphql("query { ok }", {}, "tok", limitMock.fetchImpl), /API-Limit/);

  const serverMock = createGraphqlMock(() => jsonResponse({}, 500));
  await assert.rejects(() => postGraphql("query { ok }", {}, "tok", serverMock.fetchImpl), /500/);

  const invalidBodyMock = createGraphqlMock(() => jsonResponse(null, 200));
  await assert.rejects(() => postGraphql("query { ok }", {}, "tok", invalidBodyMock.fetchImpl), /Ungültige/);
});

test("findFatalGraphqlError distinguishes fatal errors from partial indexed node errors", () => {
  assert.equal(findFatalGraphqlError({ data: { nodes: [] } }), null);
  assert.equal(findFatalGraphqlError({ data: null, errors: [{ type: "NOT_FOUND", message: "missing" }] }).type, "NOT_FOUND");
  assert.equal(
    findFatalGraphqlError({ data: { nodes: [null] }, errors: [{ type: "RATE_LIMITED", message: "limited" }] }).type,
    "RATE_LIMITED"
  );
  assert.equal(
    findFatalGraphqlError({ data: { repository: null }, errors: [{ type: "NOT_FOUND", path: ["repository"] }] }).type,
    "NOT_FOUND"
  );
  assert.equal(
    findFatalGraphqlError({
      data: { nodes: [null] },
      errors: [
        { type: "NOT_FOUND", path: ["nodes", 0], message: "missing node" },
        { type: "FORBIDDEN", path: ["nodes", 1], message: "private cross-repo" }
      ]
    }),
    null
  );
});

test("fetchRepoIssuesGraphql paginates by cursor and detects truncation", async () => {
  const mock = createGraphqlMock((call, idx) => {
    if (idx === 0) {
      assert.equal(call.body.variables.after, null);
      return jsonResponse({
        data: {
          repository: {
            issues: makeConnection([makeGqlIssue("o", "r", 1)], true, "c1", { totalCount: 3 })
          }
        }
      });
    }
    assert.equal(call.body.variables.after, "c1");
    return jsonResponse({
      data: {
        repository: {
          issues: makeConnection([makeGqlIssue("o", "r", 2)], true, "c2", { totalCount: 3 })
        }
      }
    });
  });

  const result = await fetchRepoIssuesGraphql("o", "r", "open", "tok", {
    fetchImpl: mock.fetchImpl,
    maxPages: 2,
    maxItems: 10
  });
  assert.deepEqual(result.issues.map((item) => item.number), [1, 2]);
  assert.equal(result.truncated, true);
  assert.equal(mock.calls.length, 2);
});

test("fetchSearchIssuesGraphql filters pull requests and checks issueCount truncation", async () => {
  const mock = createGraphqlMock(() => jsonResponse({
    data: {
      search: makeConnection([
        makeGqlIssue("o", "r", 10),
        { __typename: "PullRequest", number: 11 }
      ], false, "c1", { issueCount: 4 })
    }
  }));

  const result = await fetchSearchIssuesGraphql("repo:o/r is:issue", "tok", {
    fetchImpl: mock.fetchImpl,
    maxPages: 2,
    maxItems: 10
  });
  assert.deepEqual(result.issues.map((item) => item.number), [10]);
  assert.equal(result.truncated, true);
});

test("fetchDetailRootGraphql, fetchBatchDependenciesGraphql, and fetchNodeDependencyPagesGraphql handle empty, partial, and multi-page results", async () => {
  const emptyBatch = await fetchBatchDependenciesGraphql([], "both", "tok");
  assert.deepEqual(emptyBatch, []);

  const mock = createGraphqlMock((call) => {
    if (call.body.query.includes("DetailRootIssue")) {
      return jsonResponse({
        data: {
          repository: {
            issue: makeGqlIssue("o", "r", 1, {
              blockedBy: makeConnection([makeGqlIssue("o", "r", 2)], false, null),
              blocking: makeConnection([], false, null)
            })
          }
        }
      });
    }
    if (call.body.query.includes("BatchIssueDependencies")) {
      return jsonResponse({
        data: {
          nodes: [
            null,
            makeGqlIssue("o", "r", 2, {
              blockedBy: makeConnection([makeGqlIssue("o", "r", 3)], true, "p2")
            })
          ]
        },
        errors: [{ type: "FORBIDDEN", path: ["nodes", 0], message: "denied" }]
      });
    }
    return jsonResponse({
      data: {
        node: {
          id: "I_o_r_2",
          blockedBy: makeConnection([makeGqlIssue("o", "r", 4)], true, "p3")
        }
      }
    });
  });

  const root = await fetchDetailRootGraphql("o", "r", 1, "tok", { fetchImpl: mock.fetchImpl });
  assert.equal(root.issue.number, 1);
  assert.deepEqual(root.blockedBy.items.map((item) => item.number), [2]);

  const batch = await fetchBatchDependenciesGraphql(["missing", "I_o_r_2"], "blockedBy", "tok", {
    fetchImpl: mock.fetchImpl
  });
  assert.equal(batch.length, 1);
  assert.equal(batch[0].issue.number, 2);
  assert.equal(batch[0].blocking.items.length, 0);

  const paged = await fetchNodeDependencyPagesGraphql("I_o_r_2", "blockedBy", "p2", "tok", {
    fetchImpl: mock.fetchImpl,
    maxPages: 1
  });
  assert.deepEqual(paged.items.map((item) => item.number), [4]);
  assert.equal(paged.pagesUsed, 1);
  assert.equal(paged.truncated, true);
});

test("all GraphQL query builders include rateLimit selection and standalone query works", () => {
  const queries = [
    buildRepoIssuesQuery(),
    buildSearchIssuesQuery(),
    buildDetailRootQuery(),
    buildBatchDependenciesQuery("both"),
    buildNodeDependencyPageQuery("blockedBy"),
    buildRateLimitQuery()
  ];

  for (const query of queries) {
    assert.match(query, /rateLimit\s*\{/);
    assert.match(query, /\bcost\b/);
    assert.match(query, /\bremaining\b/);
    assert.match(query, /\blimit\b/);
    assert.match(query, /\bresetAt\b/);
  }
  assert.match(buildRateLimitQuery(), /query GraphqlRateLimit/);
});

test("normalizes and extracts rateLimit from GraphQL payloads and HTTP headers", () => {
  assert.equal(normalizeRateLimit(null), null);
  assert.equal(normalizeRateLimit({ remaining: -1, limit: 5000 }), null);
  assert.equal(normalizeRateLimit({ remaining: 100, limit: 0 }), null);
  assert.deepEqual(
    normalizeRateLimit({ remaining: "4200", limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 3 }),
    { remaining: 4200, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 3 }
  );
  assert.deepEqual(
    normalizeRateLimit({ remaining: 10, limit: 5000, resetAt: 123, cost: -2 }),
    { remaining: 10, limit: 5000, resetAt: "", cost: null }
  );

  const epochSeconds = 1798225200;
  const headers = new Headers({
    "X-RateLimit-Remaining": "4950",
    "X-RateLimit-Limit": "5000",
    "X-RateLimit-Reset": String(epochSeconds)
  });
  assert.deepEqual(extractRateLimitFromHeaders(headers), {
    remaining: 4950,
    limit: 5000,
    resetAt: new Date(epochSeconds * 1000).toISOString(),
    cost: null
  });
  assert.equal(extractRateLimitFromHeaders(null), null);

  assert.deepEqual(
    extractRateLimit(
      { rateLimit: { remaining: 4800, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 2 } },
      headers
    ),
    { remaining: 4800, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 2 }
  );
  assert.equal(extractRateLimit({}, headers).remaining, 4950);
});

test("createRateLimitTracker handles concurrent out-of-order entries and window resets", () => {
  const tracker = createRateLimitTracker();
  assert.equal(tracker.snapshot(), null);

  tracker.record(null);
  tracker.record({ remaining: 4990, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 2 });
  tracker.record({ remaining: 4995, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 1 });
  tracker.record({ remaining: 4985, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 3 });
  assert.deepEqual(tracker.snapshot(), {
    remaining: 4985,
    limit: 5000,
    resetAt: "2026-12-25T19:00:00Z",
    cost: 6
  });

  tracker.record({ remaining: 5000, limit: 5000, resetAt: "2026-12-25T20:00:00Z", cost: null });
  assert.deepEqual(tracker.snapshot(), {
    remaining: 5000,
    limit: 5000,
    resetAt: "2026-12-25T20:00:00Z",
    cost: 6
  });
});

test("postGraphql reports rateLimit on success, HTTP errors, and HTTP 200 RATE_LIMITED errors", async () => {
  const seen = [];
  const record = (entry) => seen.push(entry);

  const okMock = createGraphqlMock(() => jsonResponse({
    data: { ok: true, rateLimit: { remaining: 4900, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 1 } }
  }));
  const data = await postGraphql("query { ok }", {}, "tok", okMock.fetchImpl, record);
  assert.equal(data.ok, true);
  assert.equal(seen[0].remaining, 4900);

  const limitHeaders = {
    "X-RateLimit-Remaining": "0",
    "X-RateLimit-Limit": "5000",
    "X-RateLimit-Reset": "1798225200"
  };
  const httpErrMock = createGraphqlMock(() => jsonResponse({}, 403, limitHeaders));
  await assert.rejects(() => postGraphql("query { ok }", {}, "tok", httpErrMock.fetchImpl, record), /API-Limit/);
  assert.equal(seen[1].remaining, 0);

  const gqlErrMock = createGraphqlMock(() => jsonResponse(
    { data: null, errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] },
    200,
    limitHeaders
  ));
  await assert.rejects(() => postGraphql("query { ok }", {}, "tok", gqlErrMock.fetchImpl, record), /rate limit/i);
  assert.equal(seen[2].remaining, 0);
});

test("fetchRateLimitGraphql returns observed rate limit and fails when missing", async () => {
  const okMock = createGraphqlMock(() => jsonResponse({
    data: { rateLimit: { remaining: 4999, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 0 } }
  }));
  const rateLimit = await fetchRateLimitGraphql("tok", { fetchImpl: okMock.fetchImpl });
  assert.deepEqual(rateLimit, {
    remaining: 4999,
    limit: 5000,
    resetAt: "2026-12-25T19:00:00Z",
    cost: 0
  });
  assert.match(okMock.calls[0].body.query, /GraphqlRateLimit/);

  const missingMock = createGraphqlMock(() => jsonResponse({ data: {} }));
  await assert.rejects(
    () => fetchRateLimitGraphql("tok", { fetchImpl: missingMock.fetchImpl }),
    /Rate-Limit-Daten/
  );
});

test("rejects missing repository, search, and issue payload sections", async () => {
  const nullRepoMock = createGraphqlMock(() => jsonResponse({ data: { repository: null } }));
  await assert.rejects(
    () => fetchRepoIssuesGraphql("o", "r", "open", "tok", { fetchImpl: nullRepoMock.fetchImpl }),
    /Repository oder Issues/
  );
  await assert.rejects(
    () => fetchDetailRootGraphql("o", "r", 1, "tok", { fetchImpl: nullRepoMock.fetchImpl }),
    /Issue konnte/
  );

  const emptyRepoMock = createGraphqlMock(() => jsonResponse({ data: { repository: {} } }));
  await assert.rejects(
    () => fetchRepoIssuesGraphql("o", "r", "open", "tok", { fetchImpl: emptyRepoMock.fetchImpl }),
    /Repository oder Issues/
  );
  await assert.rejects(
    () => fetchDetailRootGraphql("o", "r", 1, "tok", { fetchImpl: emptyRepoMock.fetchImpl }),
    /Issue konnte/
  );

  const emptySearchMock = createGraphqlMock(() => jsonResponse({ data: {} }));
  await assert.rejects(
    () => fetchSearchIssuesGraphql("repo:o/r is:issue", "tok", { fetchImpl: emptySearchMock.fetchImpl }),
    /Suchergebnis/
  );
});

test("covers rate-limit, header, error, and pagination edge cases", async () => {
  assert.equal(normalizeRateLimit({ remaining: "   ", limit: 5000 }), null);
  assert.equal(normalizeRateLimit({ remaining: {}, limit: 5000 }), null);
  assert.equal(normalizeRateLimit({ remaining: 10, limit: 5000, cost: Infinity }).cost, null);

  const badResetHeaders = new Headers({
    "X-RateLimit-Remaining": "10",
    "X-RateLimit-Limit": "5000",
    "X-RateLimit-Reset": "0"
  });
  assert.equal(extractRateLimitFromHeaders(badResetHeaders).resetAt, "");

  const tracker = createRateLimitTracker();
  tracker.record({ remaining: 4000, limit: 5000, resetAt: "2026-12-25T20:00:00Z", cost: null });
  tracker.record({ remaining: 3000, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: null });
  assert.deepEqual(tracker.snapshot(), {
    remaining: 4000,
    limit: 5000,
    resetAt: "2026-12-25T20:00:00Z",
    cost: null
  });

  assert.equal(findFatalGraphqlError({ data: { nodes: [] }, errors: [null] }), null);
  assert.equal(
    findFatalGraphqlError({ data: { nodes: [] }, errors: [{ type: "NOT_FOUND", path: ["nodes", "foo"] }] }).type,
    "NOT_FOUND"
  );
  assert.deepEqual(statesForFilter(null), ["OPEN"]);

  const seen = [];
  const noLimitMock = createGraphqlMock(() => jsonResponse({ data: null }));
  assert.deepEqual(await postGraphql("query { ok }", {}, "tok", noLimitMock.fetchImpl, (e) => seen.push(e)), {});
  assert.equal(seen.length, 0);

  const fallbackErrMock = createGraphqlMock(() => jsonResponse({ data: null, errors: [{}] }));
  await assert.rejects(() => postGraphql("query { ok }", {}, "tok", fallbackErrMock.fetchImpl), /GraphQL-Fehler von GitHub/);

  const cappedMock = createGraphqlMock(() => jsonResponse({
    data: {
      repository: {
        issues: makeConnection([makeGqlIssue("o", "r", 1), makeGqlIssue("o", "r", 2)], true, "c1")
      }
    }
  }));
  const capped = await fetchRepoIssuesGraphql("o", "r", "open", "tok", { fetchImpl: cappedMock.fetchImpl, maxItems: 1 });
  assert.equal(capped.issues.length, 1);
  assert.equal(capped.truncated, true);

  const missingNodesMock = createGraphqlMock(() => jsonResponse({
    data: { repository: { issues: { pageInfo: { hasNextPage: true, endCursor: null } } } }
  }));
  const missingNodes = await fetchRepoIssuesGraphql("o", "r", "open", "tok", { fetchImpl: missingNodesMock.fetchImpl });
  assert.deepEqual(missingNodes, { issues: [], truncated: true });

  const nullConnsMock = createGraphqlMock(() => jsonResponse({
    data: {
      repository: {
        issue: makeGqlIssue("o", "r", 1, {
          blockedBy: null,
          blocking: { nodes: null, pageInfo: null }
        })
      }
    }
  }));
  const detailNull = await fetchDetailRootGraphql("o", "r", 1, "tok", { fetchImpl: nullConnsMock.fetchImpl });
  assert.deepEqual(detailNull.blockedBy.items, []);
  assert.deepEqual(detailNull.blocking.items, []);

  const blockingBatchMock = createGraphqlMock(() => jsonResponse({ data: {} }));
  assert.deepEqual(await fetchBatchDependenciesGraphql(["I_1"], "blocking", "tok", { fetchImpl: blockingBatchMock.fetchImpl }), []);

  assert.deepEqual(await fetchNodeDependencyPagesGraphql("I_1", "blockedBy", "", "tok", {}), {
    items: [],
    pagesUsed: 0,
    truncated: false
  });
  const missingNodeMock = createGraphqlMock(() => jsonResponse({ data: { node: null } }));
  assert.deepEqual(
    await fetchNodeDependencyPagesGraphql("I_1", "blockedBy", "c1", "tok", { fetchImpl: missingNodeMock.fetchImpl }),
    { items: [], pagesUsed: 1, truncated: true }
  );
});

test("fetchRepoIssuesGraphql and fetchSearchIssuesGraphql report page progress via onPage callback", async () => {
  const repoMock = createGraphqlMock((_call, idx) => jsonResponse({
    data: {
      repository: {
        issues: makeConnection(
          [makeGqlIssue("o", "r", idx + 1)],
          idx === 0,
          idx === 0 ? "c1" : null,
          { totalCount: 2 }
        )
      }
    }
  }));
  const repoPages = [];
  await fetchRepoIssuesGraphql("o", "r", "open", "tok", {
    fetchImpl: repoMock.fetchImpl,
    maxPages: 5,
    onPage: (info) => repoPages.push(info)
  });
  assert.deepEqual(repoPages, [
    { page: 1, maxPages: 5, loadedCount: 1 },
    { page: 2, maxPages: 5, loadedCount: 2 }
  ]);

  const searchMock = createGraphqlMock(() => jsonResponse({
    data: {
      search: makeConnection([makeGqlIssue("o", "r", 10)], false, null, { issueCount: 1 })
    }
  }));
  const searchPages = [];
  await fetchSearchIssuesGraphql("repo:o/r is:issue", "tok", {
    fetchImpl: searchMock.fetchImpl,
    maxPages: 5,
    onPage: (info) => searchPages.push(info)
  });
  assert.deepEqual(searchPages, [{ page: 1, maxPages: 5, loadedCount: 1 }]);
});
