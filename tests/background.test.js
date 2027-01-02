const test = require("node:test");
const assert = require("node:assert/strict");
const { createBackgroundEnv } = require("./helpers/background-harness.js");

const EXPECTED_IMPORTS = [
  "lib/url-parser.js",
  "lib/github-api.js",
  "lib/github-graphql.js",
  "lib/graph-builder.js",
  "lib/graph-cache.js"
];

function makeJsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "Content-Type": "application/json" }
  });
}

function makeIssuePayload(owner, repo, number) {
  return {
    number,
    title: `Issue ${number}`,
    state: "open",
    html_url: `https://github.com/${owner}/${repo}/issues/${number}`,
    repository_url: `https://api.github.com/repos/${owner}/${repo}`,
    issue_dependencies_summary: {
      blocked_by: 0,
      total_blocked_by: 0,
      blocking: 0,
      total_blocking: 0
    }
  };
}

function rejectWith(value) {
  return () => Promise.reject(value);
}

function throwWith(error) {
  return () => {
    throw error;
  };
}

function resolveWith(payload) {
  return () => Promise.resolve(payload);
}

function createRestMockFetch(calls) {
  const routes = {
    "https://api.github.com/repos/octocat/hello-world/issues/42": () =>
      makeJsonResponse(makeIssuePayload("octocat", "hello-world", 42)),
    "https://api.github.com/repos/octocat/hello-world/issues/42/dependencies/blocked_by?per_page=100": () =>
      makeJsonResponse([]),
    "https://api.github.com/repos/octocat/hello-world/issues/42/dependencies/blocking?per_page=100": () =>
      makeJsonResponse([]),
    "https://api.github.com/repos/octocat/hello-world/issues?state=open&per_page=100": () =>
      makeJsonResponse([makeIssuePayload("octocat", "hello-world", 1)])
  };

  return async (url) => {
    calls.push(url);
    const handler = routes[url];
    if (!handler) throw new Error(`Unexpected fetch URL: ${url}`);
    return handler();
  };
}

test("imports required lib scripts in order and registers a single runtime message listener", () => {
  const env = createBackgroundEnv();

  assert.deepEqual(env.importedScripts, EXPECTED_IMPORTS);
  assert.equal(env.listeners.length, 1);
});

test("routes LOAD_DEPENDENCY_GRAPH to buildDependencyGraph with trimmed token", async () => {
  const expected = { ok: true, mode: "issue", rootId: "octocat/hello-world#42" };
  const env = createBackgroundEnv({
    initialStorage: { githubToken: "  ghp_detail_token \n" },
    onBuildDependencyGraph: resolveWith(expected)
  });
  const repo = { owner: "octocat", name: "hello-world", number: "42" };

  const result = await env.dispatchMessage({ type: "LOAD_DEPENDENCY_GRAPH", repo });

  assert.equal(result.returned, true);
  assert.equal(result.sendResponseCalls.length, 1);
  assert.deepEqual(result.response, expected);
  assert.deepEqual(env.storageCalls.get, [["githubToken", "loadMode"]]);
  assert.deepEqual(env.builderCalls, [
    { method: "buildDependencyGraph", repo, token: "ghp_detail_token", options: { preferGraphql: true } }
  ]);
});

test("routes LOAD_LIST_DEPENDENCY_GRAPH to buildListDependencyGraph with trimmed token", async () => {
  const expected = { ok: true, mode: "list", listedCount: 3 };
  const env = createBackgroundEnv({
    initialStorage: { githubToken: "\tghp_list_token  " },
    onBuildListDependencyGraph: resolveWith(expected)
  });
  const repo = { owner: "octocat", name: "hello-world", query: "label:bug" };

  const result = await env.dispatchMessage({ type: "LOAD_LIST_DEPENDENCY_GRAPH", repo });

  assert.equal(result.returned, true);
  assert.equal(result.sendResponseCalls.length, 1);
  assert.deepEqual(result.response, expected);
  assert.deepEqual(env.storageCalls.get, [["githubToken", "loadMode"]]);
  assert.deepEqual(env.builderCalls, [
    { method: "buildListDependencyGraph", repo, token: "ghp_list_token", options: { preferGraphql: true } }
  ]);
});

test("normalizes missing, empty, whitespace-only, and non-string tokens to empty string", async () => {
  const cases = [
    {},
    { githubToken: "" },
    { githubToken: "   \n\t " },
    { githubToken: null },
    { githubToken: 12345 }
  ];
  const repo = { owner: "octocat", name: "hello-world", number: "1" };

  for (const initialStorage of cases) {
    const env = createBackgroundEnv({ initialStorage });
    const result = await env.dispatchMessage({ type: "LOAD_DEPENDENCY_GRAPH", repo });
    assert.equal(result.returned, true);
    assert.equal(env.builderCalls[0].token, "");
  }
});

test("ignores falsy and unknown messages without touching storage or builders", async () => {
  const env = createBackgroundEnv({
    initialStorage: { githubToken: "ghp_unused" }
  });
  const ignoredMessages = [
    null,
    undefined,
    {},
    { type: "" },
    { type: "UNKNOWN_ACTION" }
  ];

  for (const message of ignoredMessages) {
    const result = await env.dispatchMessage(message);
    assert.equal(result.returned, undefined);
    assert.equal(result.responded, false);
  }

  assert.deepEqual(env.storageCalls.get, []);
  assert.deepEqual(env.builderCalls, []);
});

test("returns structured error payloads for rejected promises, sync throws, and storage errors", async () => {
  const repo = { owner: "octocat", name: "hello-world", number: "42" };
  const apiEnv = createBackgroundEnv({
    onBuildDependencyGraph: rejectWith(new Error("GitHub-API-Limit erreicht."))
  });
  const apiResult = await apiEnv.dispatchMessage({ type: "LOAD_DEPENDENCY_GRAPH", repo });
  assert.deepEqual(apiResult.response, { ok: false, error: "GitHub-API-Limit erreicht." });

  for (const fallbackError of [new Error(""), null, {}]) {
    const fallbackEnv = createBackgroundEnv({
      onBuildDependencyGraph: rejectWith(fallbackError)
    });
    const fallbackResult = await fallbackEnv.dispatchMessage({ type: "LOAD_DEPENDENCY_GRAPH", repo });
    assert.deepEqual(fallbackResult.response, { ok: false, error: "Unbekannter Fehler" });
  }

  const syncEnv = createBackgroundEnv({
    onBuildListDependencyGraph: throwWith(new Error("Sync-Fehler"))
  });
  const syncResult = await syncEnv.dispatchMessage({
    type: "LOAD_LIST_DEPENDENCY_GRAPH",
    repo: { owner: "octocat", name: "hello-world", query: "" }
  });
  assert.deepEqual(syncResult.response, { ok: false, error: "Sync-Fehler" });

  const storageEnv = createBackgroundEnv({
    onGet: rejectWith(new Error("Storage unavailable"))
  });
  const storageResult = await storageEnv.dispatchMessage({ type: "LOAD_DEPENDENCY_GRAPH", repo });
  assert.deepEqual(storageResult.response, { ok: false, error: "Storage unavailable" });
  assert.deepEqual(storageEnv.builderCalls, []);
});

test("wires real lib scripts via importScripts for REST detail, list, and validation errors", async () => {
  const fetchCalls = [];
  const env = createBackgroundEnv({
    loadRealScripts: true,
    fetchImpl: createRestMockFetch(fetchCalls)
  });

  assert.ok(env.context.GhDepGraphUrl);
  assert.ok(env.context.GhDepGraphApi);
  assert.ok(env.context.GhDepGraphGraphql);
  assert.ok(env.context.GhDepGraphBuilder);

  const detail = await env.dispatchMessage({
    type: "LOAD_DEPENDENCY_GRAPH",
    repo: { owner: "octocat", name: "hello-world", number: "42" }
  });
  assert.equal(detail.response.ok, true);
  assert.equal(detail.response.mode, "issue");
  assert.equal(detail.response.rootId, "octocat/hello-world#42");
  assert.equal(detail.response.apiMode, "rest");

  const list = await env.dispatchMessage({
    type: "LOAD_LIST_DEPENDENCY_GRAPH",
    repo: { owner: "octocat", name: "hello-world", query: "" }
  });
  assert.equal(list.response.ok, true);
  assert.equal(list.response.mode, "list");
  assert.equal(list.response.listedCount, 1);
  assert.equal(list.response.apiMode, "rest");

  const invalid = await env.dispatchMessage({
    type: "LOAD_DEPENDENCY_GRAPH",
    repo: { owner: "bad/owner", name: "repo", number: "1" }
  });
  assert.deepEqual(invalid.response, { ok: false, error: "Ungültiger Repository-Name." });
  assert.equal(fetchCalls.length, 4);
});

test("forwards loadMode setting as preferGraphql and normalizes unknown values to auto", async () => {
  const repo = { owner: "octocat", name: "hello-world", number: "7" };
  const restEnv = createBackgroundEnv({
    initialStorage: { githubToken: "ghp_tok", loadMode: "rest" }
  });
  await restEnv.dispatchMessage({ type: "LOAD_DEPENDENCY_GRAPH", repo });
  assert.deepEqual(restEnv.builderCalls[0].options, { preferGraphql: false });

  const invalidEnv = createBackgroundEnv({
    initialStorage: { githubToken: "ghp_tok", loadMode: "invalid" }
  });
  await invalidEnv.dispatchMessage({ type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "octocat", name: "hello-world", query: "" } });
  assert.deepEqual(invalidEnv.builderCalls[0].options, { preferGraphql: true });
});

test("persists returned GraphQL rateLimit with updatedAt and ignores storage.set errors", async () => {
  const rateLimit = { remaining: 4950, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 2 };
  const expected = { ok: true, mode: "issue", rateLimit };
  const env = createBackgroundEnv({
    initialStorage: { githubToken: "ghp_tok" },
    onBuildDependencyGraph: resolveWith(expected)
  });

  const res = await env.dispatchMessage({
    type: "LOAD_DEPENDENCY_GRAPH",
    repo: { owner: "octocat", name: "hello-world", number: "1" }
  });
  assert.deepEqual(res.response, expected);
  assert.equal(env.storageCalls.set.length, 1);
  assert.equal(env.storage.graphqlRateLimit.remaining, 4950);
  assert.equal(env.storage.graphqlRateLimit.limit, 5000);
  assert.equal(env.storage.graphqlRateLimit.cost, 2);
  assert.equal(typeof env.storage.graphqlRateLimit.updatedAt, "string");
  assert.ok(!Number.isNaN(Date.parse(env.storage.graphqlRateLimit.updatedAt)));

  const failingSetEnv = createBackgroundEnv({
    initialStorage: { githubToken: "ghp_tok" },
    onBuildDependencyGraph: resolveWith(expected),
    onSet: rejectWith(new Error("Quota exceeded"))
  });
  const survivingRes = await failingSetEnv.dispatchMessage({
    type: "LOAD_DEPENDENCY_GRAPH",
    repo: { owner: "octocat", name: "hello-world", number: "1" }
  });
  assert.deepEqual(survivingRes.response, expected);
});

test("handles CHECK_GRAPHQL_RATE_LIMIT for missing token, success, and GraphQL errors", async () => {
  const noTokenEnv = createBackgroundEnv();
  const missing = await noTokenEnv.dispatchMessage({ type: "CHECK_GRAPHQL_RATE_LIMIT" });
  assert.equal(missing.returned, true);
  assert.deepEqual(missing.response, {
    ok: false,
    error: "Bitte zuerst einen GitHub-Token speichern."
  });
  assert.deepEqual(noTokenEnv.graphqlCalls, []);

  const okEnv = createBackgroundEnv({
    initialStorage: { githubToken: "  ghp_check  " },
    onFetchRateLimit: resolveWith({ remaining: 4888, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 0 })
  });
  const ok = await okEnv.dispatchMessage({ type: "CHECK_GRAPHQL_RATE_LIMIT" });
  assert.deepEqual(okEnv.graphqlCalls, [{ method: "fetchRateLimitGraphql", token: "ghp_check" }]);
  assert.equal(ok.response.ok, true);
  assert.equal(ok.response.rateLimit.remaining, 4888);
  assert.equal(okEnv.storage.graphqlRateLimit.remaining, 4888);
  assert.equal(typeof ok.response.rateLimit.updatedAt, "string");

  const errEnv = createBackgroundEnv({
    initialStorage: { githubToken: "ghp_bad" },
    onFetchRateLimit: rejectWith(new Error("GitHub hat den Token abgelehnt."))
  });
  const err = await errEnv.dispatchMessage({ type: "CHECK_GRAPHQL_RATE_LIMIT" });
  assert.deepEqual(err.response, { ok: false, error: "GitHub hat den Token abgelehnt." });
});

function createIntegratedGraphqlFetch(calls) {
  return async (url, init) => {
    calls.push(url);
    if (url === "https://api.github.com/graphql") {
      const body = JSON.parse(init.body);
      if (body.query.includes("GraphqlRateLimit")) {
        return makeJsonResponse({
          data: { rateLimit: { remaining: 4999, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 0 } }
        });
      }
      return makeJsonResponse({
        data: {
          rateLimit: { remaining: 4997, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 2 },
          repository: {
            issues: {
              totalCount: 1,
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [{
                __typename: "Issue",
                id: "I_1",
                number: 1,
                title: "Issue 1",
                state: "OPEN",
                url: "https://github.com/octocat/hello-world/issues/1",
                repository: { name: "hello-world", owner: { login: "octocat" } },
                issueDependenciesSummary: { blockedBy: 0, totalBlockedBy: 0, blocking: 0, totalBlocking: 0 }
              }]
            }
          }
        }
      });
    }
    return makeJsonResponse([makeIssuePayload("octocat", "hello-world", 1)]);
  };
}

test("wires real lib scripts for GraphQL rateLimit persistence, manual REST override, and rate-limit check", async () => {
  const fetchCalls = [];
  const env = createBackgroundEnv({
    loadRealScripts: true,
    initialStorage: { githubToken: "ghp_real", loadMode: "auto" },
    fetchImpl: createIntegratedGraphqlFetch(fetchCalls)
  });

  const gqlList = await env.dispatchMessage({
    type: "LOAD_LIST_DEPENDENCY_GRAPH",
    repo: { owner: "octocat", name: "hello-world", query: "" }
  });
  assert.equal(gqlList.response.apiMode, "graphql");
  assert.equal(gqlList.response.manualRest, false);
  assert.equal(gqlList.response.rateLimit.remaining, 4997);
  assert.equal(env.storage.graphqlRateLimit.remaining, 4997);

  env.storage.loadMode = "rest";
  const manualRestList = await env.dispatchMessage({
    type: "LOAD_LIST_DEPENDENCY_GRAPH",
    repo: { owner: "octocat", name: "hello-world", query: "" }
  });
  assert.equal(manualRestList.response.apiMode, "rest");
  assert.equal(manualRestList.response.manualRest, true);
  assert.equal("rateLimit" in manualRestList.response, false);

  const check = await env.dispatchMessage({ type: "CHECK_GRAPHQL_RATE_LIMIT" });
  assert.equal(check.response.ok, true);
  assert.equal(check.response.rateLimit.remaining, 4999);
  assert.equal(env.storage.graphqlRateLimit.remaining, 4999);
  assert.deepEqual(fetchCalls, [
    "https://api.github.com/graphql",
    "https://api.github.com/repos/octocat/hello-world/issues?state=open&per_page=100",
    "https://api.github.com/graphql"
  ]);
});

test("caches successful detail and list loads for 120s, returns cache metadata, and skips rateLimit overwrite", async () => {
  const initialNow = Date.parse("2026-12-25T18:00:00.000Z");
  let callCount = 0;
  const env = createBackgroundEnv({
    initialNow,
    initialStorage: { githubToken: "ghp_tok", loadMode: "auto" },
    onBuildListDependencyGraph: () => {
      callCount += 1;
      return Promise.resolve({
        ok: true,
        mode: "list",
        version: callCount,
        rateLimit: { remaining: 5000 - callCount, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 1 }
      });
    }
  });
  const msg = { type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "octocat", name: "hello-world", query: "label:bug" } };

  const first = await env.dispatchMessage(msg);
  assert.equal(first.response.version, 1);
  assert.equal("cached" in first.response, false);
  assert.equal(env.builderCalls.length, 1);
  assert.equal(env.storageCalls.set.length, 1);

  env.advanceTime(119999);
  const hit = await env.dispatchMessage(msg);
  assert.equal(env.builderCalls.length, 1);
  assert.equal(env.storageCalls.set.length, 1);
  assert.equal(hit.response.version, 1);
  assert.equal(hit.response.cached, true);
  assert.equal(hit.response.cachedAt, "2026-12-25T18:00:00.000Z");
  assert.equal(hit.response.cacheAgeMs, 119999);

  env.advanceTime(1);
  const expired = await env.dispatchMessage(msg);
  assert.equal(env.builderCalls.length, 2);
  assert.equal(expired.response.version, 2);
  assert.equal("cached" in expired.response, false);
  assert.equal(env.storageCalls.set.length, 2);
});

test("isolates cache entries by repo, mode, query/issue, token, loadMode and supports forceRefresh", async () => {
  let seq = 0;
  const env = createBackgroundEnv({
    initialNow: Date.parse("2026-12-25T18:00:00.000Z"),
    initialStorage: { githubToken: "ghp_one", loadMode: "auto" },
    onBuildDependencyGraph: () => Promise.resolve({ ok: true, mode: "issue", seq: ++seq }),
    onBuildListDependencyGraph: () => Promise.resolve({ ok: true, mode: "list", seq: ++seq, fallbackUsed: true })
  });

  const detail = { type: "LOAD_DEPENDENCY_GRAPH", repo: { owner: "o", name: "r", number: "1" } };
  const listA = { type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "o", name: "r", query: "label:a" } };
  const listB = { type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "o", name: "r", query: "label:b" } };

  assert.equal((await env.dispatchMessage(detail)).response.seq, 1);
  assert.equal((await env.dispatchMessage(listA)).response.seq, 2);
  assert.equal((await env.dispatchMessage(listA)).response.cached, true); // fallbackUsed: true is cached
  assert.equal((await env.dispatchMessage(listB)).response.seq, 3);

  env.storage.loadMode = "rest";
  assert.equal((await env.dispatchMessage(detail)).response.seq, 4);
  env.storage.loadMode = "auto";
  assert.equal((await env.dispatchMessage(detail)).response.seq, 1);
  assert.equal((await env.dispatchMessage(detail)).response.cached, true);

  env.storage.githubToken = "ghp_two";
  assert.equal((await env.dispatchMessage(detail)).response.seq, 5);

  const forced = await env.dispatchMessage(Object.assign({}, detail, { forceRefresh: true }));
  assert.equal(forced.response.seq, 6);
  assert.equal("cached" in forced.response, false);

  const afterForce = await env.dispatchMessage(detail);
  assert.equal(afterForce.response.seq, 6);
  assert.equal(afterForce.response.cached, true);
});

test("invalidates cache on githubToken storage change, skips caching errors, and supports clearGraphCache", async () => {
  let seq = 0;
  let shouldFail = false;
  const env = createBackgroundEnv({
    initialStorage: { githubToken: "ghp_tok", loadMode: "auto" },
    onBuildDependencyGraph: () => {
      if (shouldFail) return Promise.resolve({ ok: false, error: "boom" });
      return Promise.resolve({ ok: true, mode: "issue", seq: ++seq });
    }
  });
  const detail = { type: "LOAD_DEPENDENCY_GRAPH", repo: { owner: "o", name: "r", number: "5" } };

  assert.equal((await env.dispatchMessage(detail)).response.seq, 1);
  env.emitStorageChange({ loadMode: { newValue: "rest" } }, "local");
  env.emitStorageChange({ githubToken: { newValue: "x" } }, "sync");
  assert.equal((await env.dispatchMessage(detail)).response.cached, true);

  env.emitStorageChange({ githubToken: { oldValue: "ghp_tok", newValue: "ghp_new" } }, "local");
  assert.equal((await env.dispatchMessage(detail)).response.seq, 2);

  env.clearGraphCache();
  shouldFail = true;
  assert.deepEqual((await env.dispatchMessage(detail)).response, { ok: false, error: "boom" });
  shouldFail = false;
  assert.equal((await env.dispatchMessage(detail)).response.seq, 3);
});

test("pushes progress events via chrome.tabs.sendMessage and tolerates errors and missing APIs", async () => {
  const env = createBackgroundEnv({
    initialStorage: { githubToken: "ghp_tok" },
    onTabSendMessage: (_tabId, msg) => (
      msg.progress.phase === "issues" ? Promise.reject(new Error("tab gone")) : Promise.resolve()
    ),
    onBuildListDependencyGraph: (_repo, _token, options) => {
      options.onProgress({ phase: "issues", apiMode: "graphql", page: 1, maxPages: 5, loadedCount: 2 });
      options.onProgress({ phase: "issues_loaded", apiMode: "graphql", listedCount: 2 });
      return Promise.resolve({ ok: true, mode: "list" });
    }
  });
  const msg = {
    type: "LOAD_LIST_DEPENDENCY_GRAPH",
    repo: { owner: "o", name: "r", query: "" },
    requestId: 7,
    pageKey: "list:o/r?q="
  };

  await env.dispatchMessage(msg, { tab: { id: 12 }, frameId: 0 });
  assert.equal(env.tabMessages.length, 2);
  assert.deepEqual(env.tabMessages[0], {
    tabId: 12,
    options: { frameId: 0 },
    message: {
      type: "GRAPH_LOAD_PROGRESS",
      requestId: 7,
      pageKey: "list:o/r?q=",
      progress: { phase: "issues", apiMode: "graphql", page: 1, maxPages: 5, loadedCount: 2 }
    }
  });

  // Sync throw from tabs.sendMessage must not break loading.
  const throwEnv = createBackgroundEnv({
    onTabSendMessage: () => {
      throw new Error("receiving end missing");
    },
    onBuildListDependencyGraph: (_repo, _token, options) => {
      options.onProgress({ phase: "issues_loaded", apiMode: "rest", listedCount: 1 });
      return Promise.resolve({ ok: true, mode: "list" });
    }
  });
  const res = await throwEnv.dispatchMessage(msg, { tab: { id: 9 } });
  assert.equal(res.response.ok, true);
  assert.equal(throwEnv.tabMessages[0].options, undefined);

  // Missing sender.tab.id, requestId, chrome.tabs, or storage.onChanged are skipped cleanly.
  const bareEnv = createBackgroundEnv({ omitTabsApi: true, omitStorageOnChanged: true });
  await bareEnv.dispatchMessage(msg, { tab: { id: 9 } });
  await bareEnv.dispatchMessage({ type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "o", name: "r", query: "" } }, { tab: { id: 9 } });
  await bareEnv.dispatchMessage(msg, {});
  assert.equal(bareEnv.builderCalls.every((call) => call.options.preferGraphql === true), true);
  assert.equal(bareEnv.tabMessages.length, 0);
});

test("integrated service worker emits real GraphQL progress, serves cached hits, and bypasses on forceRefresh", async () => {
  const fetchCalls = [];
  const env = createBackgroundEnv({
    loadRealScripts: true,
    initialNow: Date.parse("2026-12-25T18:00:00.000Z"),
    initialStorage: { githubToken: "ghp_real", loadMode: "auto" },
    fetchImpl: createIntegratedGraphqlFetch(fetchCalls)
  });
  const msg = {
    type: "LOAD_LIST_DEPENDENCY_GRAPH",
    repo: { owner: "octocat", name: "hello-world", query: "" },
    requestId: 1,
    pageKey: "list:octocat/hello-world?q="
  };

  const first = await env.dispatchMessage(msg, { tab: { id: 3 } });
  assert.equal(first.response.ok, true);
  assert.equal(fetchCalls.length, 1);
  assert.deepEqual(
    env.tabMessages.map((entry) => entry.message.progress.phase),
    ["issues", "issues_loaded"]
  );

  env.advanceTime(5000);
  const second = await env.dispatchMessage(Object.assign({}, msg, { requestId: 2 }), { tab: { id: 3 } });
  assert.equal(second.response.cached, true);
  assert.equal(second.response.cacheAgeMs, 5000);
  assert.equal(fetchCalls.length, 1);
  assert.equal(env.tabMessages.length, 2);

  const forced = await env.dispatchMessage(
    Object.assign({}, msg, { requestId: 3, forceRefresh: true }),
    { tab: { id: 3 } }
  );
  assert.equal("cached" in forced.response, false);
  assert.equal(fetchCalls.length, 2);
  assert.equal(env.tabMessages.length, 4);
});
