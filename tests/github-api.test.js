const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {
  API_ROOT,
  API_VERSION,
  headersFor,
  mapApiError,
  apiGet,
  getJson,
  getAllPages,
  parseNextLink,
  appendCapped,
  fetchRepoIssues,
  fetchSearchIssues,
  dependenciesUrl,
  fetchDependencies
} = require("../lib/github-api.js");

const API_SCRIPT_PATH = path.join(__dirname, "..", "lib", "github-api.js");
const API_SCRIPT_SOURCE = fs.readFileSync(API_SCRIPT_PATH, "utf8");

function makeItem(number, extras) {
  return Object.assign({
    number,
    title: `Item ${number}`,
    state: "open"
  }, extras || {});
}

function jsonResponse(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ "Content-Type": "application/json" }, headers || {})
  });
}

function createFetchMock(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const call = {
      url,
      method: init && init.method,
      headers: init && init.headers
    };
    calls.push(call);
    return handler(call, calls.length - 1);
  };
  return { calls, fetchImpl };
}

function createRouteMock(routes) {
  return createFetchMock((call) => {
    const entry = routes[call.url];
    if (!entry) throw new Error(`Unexpected fetch URL: ${call.url}`);
    return entry(call);
  });
}

function loadApiInVm(fetchImpl) {
  const sandbox = {
    URL,
    URLSearchParams,
    Response,
    Headers,
    fetch: fetchImpl
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInContext(API_SCRIPT_SOURCE, vm.createContext(sandbox), { filename: API_SCRIPT_PATH });
  return sandbox.GhDepGraphApi;
}

test("constants and headersFor build GitHub REST headers with optional bearer token", () => {
  assert.equal(API_ROOT, "https://api.github.com");
  assert.equal(API_VERSION, "2026-03-10");

  const expectedBase = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION
  };
  assert.deepEqual(headersFor(""), expectedBase);
  assert.deepEqual(headersFor(null), expectedBase);
  assert.deepEqual(headersFor(undefined), expectedBase);
  assert.deepEqual(headersFor("ghp_secret"), Object.assign({ Authorization: "Bearer ghp_secret" }, expectedBase));
});

test("mapApiError covers auth, rate-limit, permission, client, and fallback statuses", () => {
  assert.match(mapApiError(401, null), /Token abgelehnt/);
  assert.match(mapApiError(403, "0"), /API-Limit/);
  assert.match(mapApiError(403, "10"), /Zugriff verweigert/);
  assert.match(mapApiError(403, null), /Zugriff verweigert/);
  assert.match(mapApiError(403, undefined), /Zugriff verweigert/);
  assert.match(mapApiError(403, ""), /Zugriff verweigert/);
  assert.match(mapApiError(404, null), /nicht gefunden/);
  assert.match(mapApiError(410, null), /410/);
  assert.match(mapApiError(422, null), /422/);
  assert.match(mapApiError(500, null), /500/);
  assert.match(mapApiError(502, "50"), /502/);
});

test("apiGet and getJson send GET headers, return payloads, and map HTTP errors", async () => {
  const okMock = createFetchMock(() => jsonResponse({ ok: true, id: 7 }));
  const response = await apiGet(`${API_ROOT}/test`, "tok123", okMock.fetchImpl);
  assert.equal(response.status, 200);
  assert.equal(okMock.calls[0].method, "GET");
  assert.equal(okMock.calls[0].headers.Authorization, "Bearer tok123");
  assert.equal(okMock.calls[0].headers["X-GitHub-Api-Version"], API_VERSION);

  const json = await getJson(`${API_ROOT}/json`, "", okMock.fetchImpl);
  assert.deepEqual(json, { ok: true, id: 7 });
  assert.equal("Authorization" in okMock.calls[1].headers, false);

  const limitMock = createFetchMock(() => jsonResponse({}, 403, { "X-RateLimit-Remaining": "0" }));
  await assert.rejects(() => apiGet(`${API_ROOT}/limit`, "", limitMock.fetchImpl), /API-Limit/);

  const forbiddenMock = createFetchMock(() => jsonResponse({}, 403, { "X-RateLimit-Remaining": "10" }));
  await assert.rejects(() => getJson(`${API_ROOT}/forbidden`, "tok", forbiddenMock.fetchImpl), /Zugriff verweigert/);

  const invalidMock = createFetchMock(() => jsonResponse({}, 422));
  await assert.rejects(() => getJson(`${API_ROOT}/search`, "tok", invalidMock.fetchImpl), /422/);

  const serverMock = createFetchMock(() => jsonResponse({}, 500));
  await assert.rejects(() => apiGet(`${API_ROOT}/boom`, "", serverMock.fetchImpl), /500/);
});

test("parseNextLink extracts next URL from single and multi-part Link headers", () => {
  assert.equal(parseNextLink(null), null);
  assert.equal(parseNextLink(undefined), null);
  assert.equal(parseNextLink(""), null);
  assert.equal(
    parseNextLink('<https://api.github.com/items?page=1>; rel="prev", <https://api.github.com/items?page=5>; rel="last"'),
    null
  );
  assert.equal(
    parseNextLink('<https://api.github.com/items?page=2>; rel="next"'),
    "https://api.github.com/items?page=2"
  );
  assert.equal(
    parseNextLink('<https://api.github.com/items?page=1>; rel="first", <https://api.github.com/items?page=3>;rel="next", <https://api.github.com/items?page=9>; rel="last"'),
    "https://api.github.com/items?page=3"
  );
});

test("appendCapped appends up to maxItems and reports whether the cap was hit", () => {
  const belowCap = [1];
  assert.equal(appendCapped(belowCap, [2, 3], 5), false);
  assert.deepEqual(belowCap, [1, 2, 3]);

  const exactCap = [1];
  assert.equal(appendCapped(exactCap, [2, 3], 3), false);
  assert.deepEqual(exactCap, [1, 2, 3]);

  const exceededCap = [1];
  assert.equal(appendCapped(exceededCap, [2, 3, 4], 3), true);
  assert.deepEqual(exceededCap, [1, 2, 3]);

  const fullTarget = [1, 2];
  assert.equal(appendCapped(fullTarget, [3], 2), true);
  assert.deepEqual(fullTarget, [1, 2]);
  assert.equal(appendCapped(fullTarget, [], 2), false);
  assert.deepEqual(fullTarget, [1, 2]);
});

test("getAllPages paginates without PR filtering and handles page, item, and non-array boundaries", async () => {
  const p1 = `${API_ROOT}/items?page=1`;
  const p2 = `${API_ROOT}/items?page=2`;
  const p3 = `${API_ROOT}/items?page=3`;
  const prItem = makeItem(2, { pull_request: { url: "https://api.github.com/pulls/2" } });

  const exactMock = createRouteMock({
    [p1]: () => jsonResponse([makeItem(1), prItem], 200, { Link: `<${p2}>; rel="next"` }),
    [p2]: () => jsonResponse([makeItem(3)], 200, { Link: `<${p1}>; rel="prev"` })
  });
  const exact = await getAllPages(p1, "tok", { fetchImpl: exactMock.fetchImpl, maxPages: 2, maxItems: 10 });
  assert.equal(exact.truncated, false);
  assert.deepEqual(exact.items.map((item) => item.number), [1, 2, 3]);
  assert.equal(exactMock.calls.length, 2);

  const pageCapMock = createRouteMock({
    [p1]: () => jsonResponse([makeItem(1)], 200, { Link: `<${p2}>; rel="next"` }),
    [p2]: () => jsonResponse([makeItem(2)], 200, { Link: `<${p3}>; rel="next"` })
  });
  const pageCap = await getAllPages(p1, "tok", { fetchImpl: pageCapMock.fetchImpl, maxPages: 2 });
  assert.equal(pageCap.truncated, true);
  assert.deepEqual(pageCap.items.map((item) => item.number), [1, 2]);
  assert.equal(pageCapMock.calls.length, 2);

  const itemCapMock = createRouteMock({
    [p1]: () => jsonResponse([makeItem(1), makeItem(2), makeItem(3)], 200, { Link: `<${p2}>; rel="next"` })
  });
  const itemCap = await getAllPages(p1, "", { fetchImpl: itemCapMock.fetchImpl, maxPages: 5, maxItems: 2 });
  assert.equal(itemCap.truncated, true);
  assert.deepEqual(itemCap.items.map((item) => item.number), [1, 2]);
  assert.equal(itemCapMock.calls.length, 1);

  const nonArrayObj = createRouteMock({ [p1]: () => jsonResponse({ items: [1] }) });
  assert.deepEqual(await getAllPages(p1, "", { fetchImpl: nonArrayObj.fetchImpl }), { items: [], truncated: false });

  const nonArrayNull = createRouteMock({ [p1]: () => jsonResponse(null) });
  assert.deepEqual(await getAllPages(p1, "", { fetchImpl: nonArrayNull.fetchImpl }), { items: [], truncated: false });
});

test("fetchRepoIssues encodes URL parts, defaults state to open, filters PRs, and enforces caps", async () => {
  const defaultUrl = `${API_ROOT}/repos/my%20org/repo%2Fname/issues?state=open&per_page=100`;
  const page2Url = `${API_ROOT}/repos/my%20org/repo%2Fname/issues?state=open&per_page=100&page=2`;

  const mock = createRouteMock({
    [defaultUrl]: () => jsonResponse([
      makeItem(1),
      makeItem(2, { pull_request: { url: "x" } })
    ], 200, { Link: `<${page2Url}>; rel="next"` }),
    [page2Url]: () => jsonResponse([makeItem(3), makeItem(4)])
  });

  const paged = await fetchRepoIssues("my org", "repo/name", "", "tok", {
    fetchImpl: mock.fetchImpl,
    maxPages: 2,
    maxItems: 10
  });
  assert.equal(paged.truncated, false);
  assert.deepEqual(paged.issues.map((item) => item.number), [1, 3, 4]);

  const capped = await fetchRepoIssues("my org", "repo/name", undefined, "tok", {
    fetchImpl: mock.fetchImpl,
    maxPages: 3,
    maxItems: 1
  });
  assert.equal(capped.truncated, true);
  assert.deepEqual(capped.issues.map((item) => item.number), [1]);
});

test("fetchRepoIssues marks truncated on maxPages and maxItems limits and handles non-array bodies", async () => {
  const baseUrl = `${API_ROOT}/repos/o/r/issues?state=open&per_page=100`;
  const page2Url = `${baseUrl}&page=2`;
  const closedUrl = `${API_ROOT}/repos/o/r/issues?state=closed&per_page=100`;

  const mock = createRouteMock({
    [baseUrl]: () => jsonResponse([
      makeItem(1),
      makeItem(2, { pull_request: { url: "x" } }),
      makeItem(3),
      makeItem(4)
    ], 200, { Link: `<${page2Url}>; rel="next"` }),
    [closedUrl]: () => jsonResponse(null)
  });

  const maxPagesRes = await fetchRepoIssues("o", "r", "open", "tok", { fetchImpl: mock.fetchImpl, maxPages: 1 });
  assert.equal(maxPagesRes.truncated, true);
  assert.deepEqual(maxPagesRes.issues.map((item) => item.number), [1, 3, 4]);
  assert.equal(mock.calls.length, 1);

  const maxItemsRes = await fetchRepoIssues("o", "r", null, "tok", { fetchImpl: mock.fetchImpl, maxItems: 2 });
  assert.equal(maxItemsRes.truncated, true);
  assert.deepEqual(maxItemsRes.issues.map((item) => item.number), [1, 3]);
  assert.equal(mock.calls.length, 2);

  const nonArrayRes = await fetchRepoIssues("o", "r", "closed", "", { fetchImpl: mock.fetchImpl });
  assert.deepEqual(nonArrayRes, { issues: [], truncated: false });
});

test("fetchSearchIssues encodes query, paginates, filters PRs, and handles complete results", async () => {
  const query = "repo:o/r is:issue label:bug";
  const page1Url = `${API_ROOT}/search/issues?q=${encodeURIComponent(query)}&advanced_search=true&per_page=100`;
  const page2Url = `${API_ROOT}/search/issues?q=${encodeURIComponent(query)}&page=2`;

  const mock = createRouteMock({
    [page1Url]: () => jsonResponse({
      total_count: 3,
      incomplete_results: false,
      items: [makeItem(1), makeItem(2, { pull_request: { url: "x" } })]
    }, 200, { Link: `<${page2Url}>; rel="next"` }),
    [page2Url]: () => jsonResponse({
      total_count: 3,
      incomplete_results: false,
      items: [makeItem(3)]
    })
  });

  const result = await fetchSearchIssues(query, "tok", { fetchImpl: mock.fetchImpl, maxPages: 2, maxItems: 10 });
  assert.equal(result.truncated, false);
  assert.deepEqual(result.issues.map((item) => item.number), [1, 3]);
  assert.equal(mock.calls.length, 2);
});

test("fetchSearchIssues detects all truncation conditions", async () => {
  const makeUrl = (q) => `${API_ROOT}/search/issues?q=${encodeURIComponent(q)}&advanced_search=true&per_page=100`;
  const nextPage = `${API_ROOT}/search/issues?page=2`;

  const incompleteMock = createRouteMock({
    [makeUrl("incomplete")]: () => jsonResponse({ total_count: 1, incomplete_results: true, items: [makeItem(1)] })
  });
  assert.equal((await fetchSearchIssues("incomplete", "", { fetchImpl: incompleteMock.fetchImpl })).truncated, true);

  const countMock = createRouteMock({
    [makeUrl("count")]: () => jsonResponse({ total_count: 5, incomplete_results: false, items: [makeItem(1)] })
  });
  assert.equal((await fetchSearchIssues("count", "", { fetchImpl: countMock.fetchImpl })).truncated, true);

  const nextMock = createRouteMock({
    [makeUrl("next")]: () => jsonResponse(
      { total_count: 1, incomplete_results: false, items: [makeItem(1)] },
      200,
      { Link: `<${nextPage}>; rel="next"` }
    )
  });
  const nextRes = await fetchSearchIssues("next", "", { fetchImpl: nextMock.fetchImpl, maxPages: 1 });
  assert.equal(nextRes.truncated, true);
  assert.equal(nextMock.calls.length, 1);

  const capMock = createRouteMock({
    [makeUrl("cap")]: () => jsonResponse(
      { total_count: 3, incomplete_results: false, items: [makeItem(1), makeItem(2), makeItem(3)] },
      200,
      { Link: `<${nextPage}>; rel="next"` }
    )
  });
  const capRes = await fetchSearchIssues("cap", "", { fetchImpl: capMock.fetchImpl, maxPages: 3, maxItems: 2 });
  assert.equal(capRes.truncated, true);
  assert.deepEqual(capRes.issues.map((item) => item.number), [1, 2]);
  assert.equal(capMock.calls.length, 1);

  const seenRawMock = createRouteMock({
    [makeUrl("raw")]: () => jsonResponse({
      total_count: 3,
      incomplete_results: false,
      items: [
        makeItem(1),
        makeItem(2, { pull_request: { url: "x" } }),
        makeItem(3, { pull_request: { url: "y" } })
      ]
    })
  });
  const seenRawRes = await fetchSearchIssues("raw", "", { fetchImpl: seenRawMock.fetchImpl, maxItems: 2 });
  assert.equal(seenRawRes.truncated, true);
  assert.deepEqual(seenRawRes.issues.map((item) => item.number), [1]);
});

test("fetchSearchIssues tolerates missing items, missing total_count, null body, and propagates 422", async () => {
  const makeUrl = (q) => `${API_ROOT}/search/issues?q=${encodeURIComponent(q)}&advanced_search=true&per_page=100`;
  const mock = createRouteMock({
    [makeUrl("missing")]: () => jsonResponse({ incomplete_results: false }),
    [makeUrl("bad-items")]: () => jsonResponse({ total_count: "n/a", items: "oops" }),
    [makeUrl("null-body")]: () => jsonResponse(null),
    [makeUrl("invalid")]: () => jsonResponse({ message: "Validation Failed" }, 422)
  });

  assert.deepEqual(await fetchSearchIssues("missing", "", { fetchImpl: mock.fetchImpl }), { issues: [], truncated: false });
  assert.deepEqual(await fetchSearchIssues("bad-items", "", { fetchImpl: mock.fetchImpl }), { issues: [], truncated: false });
  assert.deepEqual(await fetchSearchIssues("null-body", "", { fetchImpl: mock.fetchImpl }), { issues: [], truncated: false });
  await assert.rejects(() => fetchSearchIssues("invalid", "tok", { fetchImpl: mock.fetchImpl }), /422/);
});

test("dependenciesUrl and fetchDependencies encode paths, validate direction, and paginate items", async () => {
  const node = { owner: "my org", repo: "dep/repo", number: 42 };
  const blockedByUrl = `${API_ROOT}/repos/my%20org/dep%2Frepo/issues/42/dependencies/blocked_by?per_page=100`;
  const blockingUrl = `${API_ROOT}/repos/my%20org/dep%2Frepo/issues/42/dependencies/blocking?per_page=100`;
  const page2Url = `${blockedByUrl}&page=2`;

  assert.equal(dependenciesUrl(node, "blocked_by"), blockedByUrl);
  assert.equal(dependenciesUrl(node, "blocking"), blockingUrl);
  assert.throws(() => dependenciesUrl(node, "both"), /Ungültige Abhängigkeitsrichtung/);
  assert.throws(() => dependenciesUrl(node, ""), /Ungültige Abhängigkeitsrichtung/);
  assert.throws(() => dependenciesUrl(node, null), /Ungültige Abhängigkeitsrichtung/);

  const mock = createRouteMock({
    [blockedByUrl]: () => jsonResponse([makeItem(1)], 200, { Link: `<${page2Url}>; rel="next"` }),
    [page2Url]: () => jsonResponse([makeItem(2)])
  });
  const deps = await fetchDependencies(node, "blocked_by", "tok", mock.fetchImpl);
  assert.deepEqual(deps.map((item) => item.number), [1, 2]);
  assert.equal(mock.calls.length, 2);

  await assert.rejects(
    () => fetchDependencies(node, "invalid", "tok", mock.fetchImpl),
    /Ungültige Abhängigkeitsrichtung/
  );
  assert.equal(mock.calls.length, 2);
});

test("global scope IIFE attaches GhDepGraphApi and uses global fetch and default options", async () => {
  const url = `${API_ROOT}/fallback`;
  const mock = createRouteMock({
    [url]: () => jsonResponse([makeItem(10)])
  });
  const vmApi = loadApiInVm(mock.fetchImpl);

  assert.ok(vmApi);
  for (const key of [
    "API_ROOT",
    "API_VERSION",
    "headersFor",
    "mapApiError",
    "apiGet",
    "getJson",
    "getAllPages",
    "parseNextLink",
    "appendCapped",
    "fetchRepoIssues",
    "fetchSearchIssues",
    "dependenciesUrl",
    "fetchDependencies"
  ]) {
    assert.ok(key in vmApi, `missing export ${key}`);
  }

  const response = await vmApi.apiGet(url, "vm-tok");
  assert.equal(response.status, 200);
  assert.equal(mock.calls[0].headers.Authorization, "Bearer vm-tok");

  const pageResult = await vmApi.getAllPages(url, "");
  assert.deepEqual(JSON.parse(JSON.stringify(pageResult)), { items: [makeItem(10)], truncated: false });
  assert.equal(mock.calls.length, 2);
});

test("fetchRepoIssues and fetchSearchIssues report page progress via onPage callback", async () => {
  const repoP1 = `${API_ROOT}/repos/o/r/issues?state=open&per_page=100`;
  const repoP2 = `${repoP1}&page=2`;
  const searchP1 = `${API_ROOT}/search/issues?q=repo%3Ao%2Fr%20is%3Aissue&advanced_search=true&per_page=100`;
  const searchP2 = `${API_ROOT}/search/issues?q=repo%3Ao%2Fr%20is%3Aissue&page=2`;
  const mock = createRouteMock({
    [repoP1]: () => jsonResponse([makeItem(1)], 200, { Link: `<${repoP2}>; rel="next"` }),
    [repoP2]: () => jsonResponse([makeItem(2)]),
    [searchP1]: () => jsonResponse({ total_count: 2, items: [makeItem(10)] }, 200, { Link: `<${searchP2}>; rel="next"` }),
    [searchP2]: () => jsonResponse({ total_count: 2, items: [makeItem(11)] })
  });

  const repoPages = [];
  await fetchRepoIssues("o", "r", "open", "tok", {
    fetchImpl: mock.fetchImpl,
    maxPages: 2,
    onPage: (info) => repoPages.push(info)
  });
  assert.deepEqual(repoPages, [
    { page: 1, maxPages: 2, loadedCount: 1 },
    { page: 2, maxPages: 2, loadedCount: 2 }
  ]);

  const searchPages = [];
  await fetchSearchIssues("repo:o/r is:issue", "tok", {
    fetchImpl: mock.fetchImpl,
    maxPages: 2,
    onPage: (info) => searchPages.push(info)
  });
  assert.deepEqual(searchPages, [
    { page: 1, maxPages: 2, loadedCount: 1 },
    { page: 2, maxPages: 2, loadedCount: 2 }
  ]);
});
