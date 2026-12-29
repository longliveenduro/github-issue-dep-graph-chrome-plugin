"use strict";

const assert = require("node:assert/strict");
const {
  REPO_SLUG,
  REPO_PREFIX,
  GITHUB_ORIGIN,
  API_ORIGIN,
  LIST_URL,
  TEST_TOKEN,
  TRUNCATED_SUFFIX,
  nodeId,
  edgeKey,
  makeRestIssue,
  makeRestPullRequest,
  makeSummary,
  restDepEntries,
  makeGqlNode,
  makeGqlPullRequest,
  makeGqlBatchEntry,
  buildGqlChainFixtures
} = require("./helpers/e2e-fixtures");
const {
  makeHttpErrorResponse,
  makeGraphqlErrorResponse
} = require("./helpers/mock-github-routes");
const {
  shadowLocator,
  navigateSpa,
  closePages,
  openPanelAndWaitStatus,
  openAuthenticatedPanel,
  waitForText,
  waitForAttribute,
  readCardBoxes,
  readEdgeDescriptors,
  createE2eSuite
} = require("./helpers/extension-harness");
const {
  assertCleanRun,
  assertValidEdges,
  assertNonContextCards,
  assertVerticalOrder,
  assertNoTruncation,
  assertErrorStatus,
  assertAllGraphqlWithToken,
  assertAllRestRequests
} = require("./helpers/e2e-assertions");

const BUG_PATH = `/${REPO_SLUG}/issues?q=is%3Aopen+label%3Abug`;
const PRIORITY_PATH = `/${REPO_SLUG}/issues?q=is%3Aopen+label%3Apriority`;
const BUG_URL = `${GITHUB_ORIGIN}${BUG_PATH}`;
const BUG_API_QUERY = `repo:${REPO_SLUG} is:issue is:open label:bug`;
const PRIORITY_API_QUERY = `repo:${REPO_SLUG} is:issue is:open label:priority`;
const BUG_META = `${REPO_SLUG} · Filter: is:open label:bug`;
const PRIORITY_META = `${REPO_SLUG} · Filter: is:open label:priority`;
const DEFAULT_META = `${REPO_SLUG} · Standardfilter: Offene Issues`;
const ERROR_422_TEXT =
  "Die Suchanfrage konnte von der GitHub-API nicht verarbeitet werden (422). Bitte den Filter prüfen.";
const INVALID_SYNTAX_PATH = `/${REPO_SLUG}/issues?q=is%3Aopen+invalid%3Asyntax`;
const INVALID_SYNTAX_URL = `${GITHUB_ORIGIN}${INVALID_SYNTAX_PATH}`;
const INVALID_SYNTAX_API_QUERY = `repo:${REPO_SLUG} is:issue is:open invalid:syntax`;
const INVALID_SYNTAX_META = `${REPO_SLUG} · Filter: is:open invalid:syntax`;
const OR_SORT_PATH = `/${REPO_SLUG}/issues?q=sort%3Aupdated-desc+label%3Abug+OR+label%3Afeat`;
const OR_SORT_URL = `${GITHUB_ORIGIN}${OR_SORT_PATH}`;
const OR_SORT_API_QUERY = `repo:${REPO_SLUG} is:issue (label:bug OR label:feat) sort:updated-desc`;
const OR_SORT_META = `${REPO_SLUG} · Filter: sort:updated-desc label:bug OR label:feat`;
const CLOSED_PATH = `/${REPO_SLUG}/issues?q=is%3Aclosed`;
const CLOSED_URL = `${GITHUB_ORIGIN}${CLOSED_PATH}`;
const CLOSED_META = `${REPO_SLUG} · Filter: is:closed`;
const OPEN_AND_CLOSED_PATH = `/${REPO_SLUG}/issues?q=is%3Aopen+is%3Aclosed`;
const OPEN_AND_CLOSED_API_QUERY = `repo:${REPO_SLUG} is:issue is:open is:closed`;
const OPEN_AND_CLOSED_META = `${REPO_SLUG} · Filter: is:open is:closed`;
const EMPTY_LIST_MESSAGE = "Für den aktuellen Filter wurden keine Issues mit Abhängigkeiten gefunden.";

const { runE2eTest } = createE2eSuite();

function assertRestSearchRequest(req, index, expectedQuery) {
  const parsed = new URL(req.url);
  assert.equal(`${parsed.origin}${parsed.pathname}`, `${API_ORIGIN}/search/issues`);
  assert.equal(parsed.searchParams.get("q"), expectedQuery);
  assert.equal(parsed.searchParams.get("advanced_search"), "true");
  assert.equal(parsed.searchParams.get("per_page"), "100");
  if (index > 0) {
    assert.equal(parsed.searchParams.get("page"), String(index + 1));
  }
}

function assertRestSearchRequests(reqs, expectedCount, expectedQuery) {
  assert.equal(reqs.length, expectedCount);
  for (let i = 0; i < reqs.length; i += 1) {
    assertRestSearchRequest(reqs[i], i, expectedQuery);
  }
}

function assertGraphqlSearchRequests(reqs, expectedQuery, expectedCursors) {
  const searchReqs = reqs.filter((req) => req.operationName === "SearchIssuesPage");
  assert.equal(searchReqs.length, expectedCursors.length);
  const actualCursors = searchReqs.map((req) => req.variables.after);
  assert.deepEqual(actualCursors, expectedCursors);
  for (const req of searchReqs) {
    assert.equal(req.variables.searchQuery, expectedQuery);
  }
}

function buildRestBugSearchFixtures() {
  const i301 = makeRestIssue(301, "Bug Root", makeSummary(0, 1));
  const pr399 = makeRestPullRequest(399, "Ignored Bug PR");
  const i302 = makeRestIssue(302, "Bug Isolated", makeSummary(0, 0));
  const i303 = makeRestIssue(303, "Bug Middle", makeSummary(1, 1));
  const i304 = makeRestIssue(304, "Bug Leaf", makeSummary(1, 0));
  return {
    pages: [[i301, pr399, i302], [i303, i304]],
    deps: [
      ...restDepEntries(301, [], [i303]),
      ...restDepEntries(303, [i301], [i304]),
      ...restDepEntries(304, [i303], [])
    ]
  };
}

function buildRestPrioritySearchFixtures() {
  const i310 = makeRestIssue(310, "Priority Root", makeSummary(0, 1));
  const i311 = makeRestIssue(311, "Priority Child", makeSummary(1, 0));
  return {
    pages: [[i310, i311]],
    deps: [
      ...restDepEntries(310, [], [i311]),
      ...restDepEntries(311, [i310], [])
    ]
  };
}

function buildGqlBugSearchFixtures() {
  const i401 = makeGqlNode(401, "GQL Bug Root", 0, 1);
  const pr499 = makeGqlPullRequest(499, "Ignored PR");
  const i402 = makeGqlNode(402, "GQL Bug Isolated", 0, 0);
  const i403 = makeGqlNode(403, "GQL Bug Middle", 1, 1);
  const i404 = makeGqlNode(404, "GQL Bug Leaf", 1, 0);
  return {
    pages: [[i401, pr499, i402], [i403, i404]],
    batchEntries: [
      makeGqlBatchEntry(i401, [], [i403]),
      makeGqlBatchEntry(i403, [i401], [i404]),
      makeGqlBatchEntry(i404, [i403], [])
    ]
  };
}

function buildRestDefaultPaginationFixtures() {
  const i501 = makeRestIssue(501, "Page 1 Blocker", makeSummary(0, 1));
  const i502 = makeRestIssue(502, "Page 1 Blocked", makeSummary(1, 0));
  const i503 = makeRestIssue(503, "Page 2 Blocked", makeSummary(1, 0));
  const i504 = makeRestIssue(504, "Page 2 Blocker", makeSummary(0, 1));
  return {
    pages: [[i501, i502], [i503, i504]],
    deps: [
      ...restDepEntries(501, [], [i503]),
      ...restDepEntries(502, [i504], []),
      ...restDepEntries(503, [i501], []),
      ...restDepEntries(504, [], [i502])
    ]
  };
}

async function assertBugSearchIsolatedToggle(page) {
  const toggle = shadowLocator(page, "#toggle-isolated");
  assert.equal(await toggle.textContent(), "Isolierte anzeigen (1)");
  await toggle.click();
  await shadowLocator(page, "#isolated-section").waitFor({ state: "visible", timeout: 10000 });
  const isolatedCards = shadowLocator(page, "#isolated-grid a.node.static");
  assert.equal(await isolatedCards.count(), 1);
  const cardText = await isolatedCards.nth(0).textContent();
  assert.ok(cardText.includes("#302"));
  assert.equal(cardText.includes("#399"), false);
}

async function assertSpaPriorityTransition(harness, page) {
  const priority = buildRestPrioritySearchFixtures();
  harness.mock.clearOverrides();
  harness.mock.setRestSearchPages(priority.pages, { expectedQuery: PRIORITY_API_QUERY });
  harness.mock.setRestFixtures(priority.deps);

  const countBefore = harness.mockState.apiRequests.length;
  await navigateSpa(page, PRIORITY_PATH);
  await waitForText(shadowLocator(page, "#meta"), PRIORITY_META);
  const statusText = await waitForText(
    shadowLocator(page, "#status"),
    "2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten"
  );
  assertNoTruncation(statusText);
  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(310, 311)]);
  const newSearchReqs = harness.mockState.apiRequests
    .slice(countBefore)
    .filter((req) => req.url.includes("/search/issues"));
  assertRestSearchRequests(newSearchReqs, 1, PRIORITY_API_QUERY);
}

async function assertRestSearchOverflowTruncation(harness, page) {
  const i611 = makeRestIssue(611, "Search Overflow A", makeSummary(0, 1));
  const i612 = makeRestIssue(612, "Search Overflow B", makeSummary(1, 0));
  harness.mock.clearOverrides();
  harness.mock.setRestSearchPages([[i611, i612]], { totalCount: 250, expectedQuery: BUG_API_QUERY });
  harness.mock.setRestFixtures([...restDepEntries(611, [], [i612]), ...restDepEntries(612, [i611], [])]);

  await navigateSpa(page, BUG_PATH);
  await waitForText(shadowLocator(page, "#meta"), BUG_META);
  await waitForText(
    shadowLocator(page, "#status"),
    `2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten${TRUNCATED_SUFFIX}`
  );
  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(611, 612)]);
}

runE2eTest("REST search filter ?q=... adopts header meta, paginates 2 pages via Link without lost edges, filters PRs, and reloads on SPA filter change", async (harness) => {
  const bug = buildRestBugSearchFixtures();
  harness.mock.setRestSearchPages(bug.pages, { expectedQuery: BUG_API_QUERY });
  harness.mock.setRestFixtures(bug.deps);

  const { page, pageErrors, statusText } = await openPanelAndWaitStatus(
    harness,
    BUG_URL,
    "4 Issues im Filter · 3 im Graphen (0 Kontext) · 1 ohne Abhängigkeiten · 2 Kanten"
  );
  assertNoTruncation(statusText);
  assert.equal(await shadowLocator(page, "#heading-title").textContent(), "Issue-Abhängigkeiten (Übersicht)");
  assert.equal(await shadowLocator(page, "#meta").textContent(), BUG_META);

  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(301, 303), edgeKey(303, 304)]);
  assertVerticalOrder(await readCardBoxes(page), [301, 303, 304]);
  await assertNonContextCards(page, [301, 303, 304]);
  await assertBugSearchIsolatedToggle(page);

  const reqs = harness.mockState.apiRequests;
  assertRestSearchRequests(reqs.filter((req) => req.url.includes("/search/issues")), 2, BUG_API_QUERY);
  assert.equal(reqs.some((req) => req.url.includes(`${REPO_PREFIX}/issues?`)), false);
  assert.equal(reqs.some((req) => req.url === `${API_ORIGIN}/graphql`), false);

  await assertSpaPriorityTransition(harness, page);
  assertCleanRun(harness, pageErrors);
});

runE2eTest("GraphQL search filter ?q=... paginates 2 pages via pageInfo cursors, filters PullRequest nodes, keeps cross-page edges, and syncs rate limit", async (harness) => {
  const fixtures = buildGqlBugSearchFixtures();
  harness.mock.setGraphqlSearchPages(fixtures.pages, {
    cursorPrefix: "search",
    expectedQuery: BUG_API_QUERY
  });
  harness.mock.setGraphqlBatchNodes(fixtures.batchEntries);

  const { popup, panel: list } = await openAuthenticatedPanel(
    harness,
    BUG_URL,
    "4 Issues im Filter · 3 im Graphen (0 Kontext) · 1 ohne Abhängigkeiten · 2 Kanten · Modus: GraphQL-Batch"
  );
  assertNoTruncation(list.statusText);
  assert.equal(await shadowLocator(list.page, "#meta").textContent(), BUG_META);

  assertValidEdges(await readEdgeDescriptors(list.page), [edgeKey(401, 403), edgeKey(403, 404)]);
  assertVerticalOrder(await readCardBoxes(list.page), [401, 403, 404]);
  await assertNonContextCards(list.page, [401, 403, 404]);

  const reqs = harness.mockState.apiRequests;
  assertAllGraphqlWithToken(reqs);
  assertGraphqlSearchRequests(reqs, BUG_API_QUERY, [null, "search-1"]);
  assert.ok(reqs.some((req) => req.operationName === "BatchIssueDependencies"));

  await waitForText(popup.page.locator("#rate-limit-value"), "4990 / 5000 Punkte verfügbar");
  await waitForText(popup.page.locator("#rate-limit-meta"), "Letzte Kosten: 3");
  assertCleanRun(harness, popup, list);
});

runE2eTest("REST default issues list paginates 2 pages via Link without losing bidirectional cross-page edges", async (harness) => {
  const fixtures = buildRestDefaultPaginationFixtures();
  harness.mock.setRestPages(`${REPO_PREFIX}/issues`, fixtures.pages);
  harness.mock.setRestFixtures(fixtures.deps);

  const { page, pageErrors, statusText } = await openPanelAndWaitStatus(
    harness,
    LIST_URL,
    "4 Issues im Filter · 4 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 2 Kanten"
  );
  assertNoTruncation(statusText);
  assert.equal(await shadowLocator(page, "#meta").textContent(), DEFAULT_META);

  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(501, 503), edgeKey(504, 502)]);
  const boxes = await readCardBoxes(page);
  assertVerticalOrder(boxes, [501, 503]);
  assertVerticalOrder(boxes, [504, 502]);

  const listReqs = harness.mockState.apiRequests.filter((req) => req.url.includes(`${REPO_PREFIX}/issues?`));
  assert.equal(listReqs.length, 2);
  assert.equal(new URL(listReqs[0].url).searchParams.get("state"), "open");
  assert.equal(new URL(listReqs[1].url).searchParams.get("page"), "2");
  assert.equal(harness.mockState.apiRequests.some((req) => req.url.includes("/search/issues")), false);
  assertCleanRun(harness, pageErrors);
});

runE2eTest("REST truncation shows limit-reached status for maxPages=2 Link overflow and search total_count overflow", async (harness) => {
  const i601 = makeRestIssue(601, "List Overflow A", makeSummary(0, 1));
  const i602 = makeRestIssue(602, "List Overflow B", makeSummary(1, 0));
  harness.mock.setRestPages(`${REPO_PREFIX}/issues`, [[i601], [i602]], { hasMoreAfterLastPage: true });
  harness.mock.setRestFixtures([...restDepEntries(601, [], [i602]), ...restDepEntries(602, [i601], [])]);

  const { page, pageErrors } = await openPanelAndWaitStatus(
    harness,
    LIST_URL,
    `2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten${TRUNCATED_SUFFIX}`
  );
  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(601, 602)]);
  const listReqs = harness.mockState.apiRequests.filter((req) => req.url.includes(`${REPO_PREFIX}/issues?`));
  assert.equal(listReqs.length, 2);

  await assertRestSearchOverflowTruncation(harness, page);
  assertCleanRun(harness, pageErrors);
});

runE2eTest("GraphQL search truncation stops at GRAPHQL_LIST_MAX_PAGES=5, renders 5-page chain, and shows limit-reached status", async (harness) => {
  const fixtures = buildGqlChainFixtures([701, 702, 703, 704, 705], "Chain");
  harness.mock.setGraphqlSearchPages(fixtures.pages, {
    hasMoreAfterLastPage: true,
    totalCount: 600,
    cursorPrefix: "gqlp",
    expectedQuery: BUG_API_QUERY
  });
  harness.mock.setGraphqlBatchNodes(fixtures.batchEntries);

  const { popup, panel: list } = await openAuthenticatedPanel(
    harness,
    BUG_URL,
    `5 Issues im Filter · 5 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 4 Kanten · Modus: GraphQL-Batch${TRUNCATED_SUFFIX}`
  );
  assertValidEdges(await readEdgeDescriptors(list.page), [
    edgeKey(701, 702),
    edgeKey(702, 703),
    edgeKey(703, 704),
    edgeKey(704, 705)
  ]);
  assertVerticalOrder(await readCardBoxes(list.page), [701, 702, 703, 704, 705]);

  const reqs = harness.mockState.apiRequests;
  assertAllGraphqlWithToken(reqs);
  assertGraphqlSearchRequests(reqs, BUG_API_QUERY, [null, "gqlp-1", "gqlp-2", "gqlp-3", "gqlp-4"]);
  assertCleanRun(harness, popup, list);
});

runE2eTest("GraphQL search issueCount truncation shows limit-reached status even when hasNextPage is false", async (harness) => {
  const fixtures = buildGqlChainFixtures([801, 802], "Issue");
  harness.mock.setGraphqlSearchPages(fixtures.pages, {
    hasMoreAfterLastPage: false,
    totalCount: 550,
    cursorPrefix: "cnt",
    expectedQuery: BUG_API_QUERY
  });
  harness.mock.setGraphqlBatchNodes(fixtures.batchEntries);

  const { popup, panel: list } = await openAuthenticatedPanel(
    harness,
    BUG_URL,
    `2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten · Modus: GraphQL-Batch${TRUNCATED_SUFFIX}`
  );
  assertValidEdges(await readEdgeDescriptors(list.page), [edgeKey(801, 802)]);
  assertVerticalOrder(await readCardBoxes(list.page), [801, 802]);

  const reqs = harness.mockState.apiRequests;
  assertAllGraphqlWithToken(reqs);
  assertGraphqlSearchRequests(reqs, BUG_API_QUERY, [null, "cnt-1"]);
  assertCleanRun(harness, popup, list);
});

function assertRequestAuthorization(reqs, expectedAuth) {
  for (const req of reqs) {
    assert.equal(req.authorization, expectedAuth);
  }
}

function buildRestPairFixtures(fromNum, toNum, titlePrefix, overrides) {
  const fromIssue = makeRestIssue(fromNum, `${titlePrefix} A`, makeSummary(0, 1), overrides);
  const toIssue = makeRestIssue(toNum, `${titlePrefix} B`, makeSummary(1, 0), overrides);
  return {
    pages: [[fromIssue, toIssue]],
    deps: [
      ...restDepEntries(fromNum, [], [toIssue]),
      ...restDepEntries(toNum, [fromIssue], [])
    ]
  };
}

function buildClosedGqlPairFixtures(fromNum, toNum) {
  const fromNode = makeGqlNode(fromNum, `Closed ${fromNum}`, 0, 1, { state: "CLOSED" });
  const toNode = makeGqlNode(toNum, `Closed ${toNum}`, 1, 0, { state: "CLOSED" });
  return {
    pages: [[fromNode, toNode]],
    batchEntries: [
      makeGqlBatchEntry(fromNode, [], [toNode]),
      makeGqlBatchEntry(toNode, [fromNode], [])
    ]
  };
}

async function assertClosedBadge(page, number) {
  const badge = shadowLocator(page, `#canvas a.node[data-node-id="${nodeId(number)}"] .state.closed`);
  assert.equal(await badge.textContent(), "Geschlossen");
}

async function assertGraphqlSearchRecovery(harness, page, status) {
  const recovered = buildGqlBugSearchFixtures();
  harness.mock.clearOverrides();
  harness.mock.setGraphqlSearchPages(recovered.pages, {
    cursorPrefix: "rec",
    expectedQuery: BUG_API_QUERY
  });
  harness.mock.setGraphqlBatchNodes(recovered.batchEntries);

  await shadowLocator(page, "#reload").click();
  await waitForText(status, "Modus: GraphQL-Batch");
  await waitForAttribute(status, "title", "");
  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(401, 403), edgeKey(403, 404)]);
}

async function assertRest422Recovery(harness, page, status) {
  await shadowLocator(page, "#close").click();
  const recovered = buildRestPairFixtures(901, 902, "Recovered");
  harness.mock.clearOverrides();
  harness.mock.setRestSearchPages(recovered.pages, { expectedQuery: INVALID_SYNTAX_API_QUERY });
  harness.mock.setRestFixtures(recovered.deps);

  await shadowLocator(page, "#launcher").click();
  await waitForText(status, "2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten");
  assert.equal(await status.getAttribute("class"), "status");
  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(901, 902)]);
}

async function runRestSearch422Check(harness) {
  harness.mock.setRestError(makeHttpErrorResponse(422, "Validation Failed"), "/search/issues");
  const rest = await openPanelAndWaitStatus(harness, INVALID_SYNTAX_URL, ERROR_422_TEXT);
  const status = shadowLocator(rest.page, "#status");
  assert.equal(await shadowLocator(rest.page, "#meta").textContent(), INVALID_SYNTAX_META);
  await assertErrorStatus(status, ERROR_422_TEXT);
  assert.equal(await shadowLocator(rest.page, "#canvas a.node[data-node-id]").count(), 0);

  const reqs = harness.mockState.apiRequests;
  assertRestSearchRequests(reqs, 1, INVALID_SYNTAX_API_QUERY);
  assert.equal(reqs[0].status, 422);
  assert.equal(reqs.some((req) => req.url === `${API_ORIGIN}/graphql`), false);
  assert.equal(reqs.some((req) => req.url.includes(`${REPO_PREFIX}/issues?`)), false);

  await assertRest422Recovery(harness, rest.page, status);
  assertCleanRun(harness, rest);
  await closePages([rest.page]);
}

async function runTokenizedSearch422Check(harness) {
  await harness.resetState();
  harness.mock.setGraphqlError(makeGraphqlErrorResponse("GraphQL search syntax rejected"), "SearchIssuesPage");
  harness.mock.setRestError(makeHttpErrorResponse(422, "Validation Failed"), "/search/issues");

  const { popup, panel: list } = await openAuthenticatedPanel(harness, INVALID_SYNTAX_URL, ERROR_422_TEXT);
  await assertErrorStatus(shadowLocator(list.page, "#status"), ERROR_422_TEXT);
  assert.equal(await shadowLocator(list.page, "#canvas a.node[data-node-id]").count(), 0);

  const reqs = harness.mockState.apiRequests;
  assert.equal(reqs.length, 2);
  assert.equal(reqs[0].operationName, "SearchIssuesPage");
  assert.equal(reqs[0].variables.searchQuery, INVALID_SYNTAX_API_QUERY);
  assert.equal(reqs[1].status, 422);
  assert.equal(reqs[1].authorization, `Bearer ${TEST_TOKEN}`);
  assertRestSearchRequests([reqs[1]], 1, INVALID_SYNTAX_API_QUERY);

  assertCleanRun(harness, popup, list);
  await closePages([list.page, popup.page]);
}

async function runRestOrSortCheck(harness) {
  const fixtures = buildRestPairFixtures(911, 912, "OrSort");
  harness.mock.setRestSearchPages(fixtures.pages, { expectedQuery: OR_SORT_API_QUERY });
  harness.mock.setRestFixtures(fixtures.deps);

  const rest = await openPanelAndWaitStatus(
    harness,
    OR_SORT_URL,
    "2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten"
  );
  assertNoTruncation(rest.statusText);
  assert.equal(await shadowLocator(rest.page, "#meta").textContent(), OR_SORT_META);
  assertValidEdges(await readEdgeDescriptors(rest.page), [edgeKey(911, 912)]);
  assertVerticalOrder(await readCardBoxes(rest.page), [911, 912]);

  const reqs = harness.mockState.apiRequests;
  assertRestSearchRequests(reqs.filter((req) => req.url.includes("/search/issues")), 1, OR_SORT_API_QUERY);
  assert.equal(reqs.some((req) => req.url.includes(`${REPO_PREFIX}/issues?`)), false);
  assert.equal(reqs.some((req) => req.url === `${API_ORIGIN}/graphql`), false);

  assertCleanRun(harness, rest);
  await closePages([rest.page]);
}

async function runGraphqlOrSortCheck(harness) {
  await harness.resetState();
  const fixtures = buildGqlChainFixtures([913, 914], "OrSort");
  harness.mock.setGraphqlSearchPages(fixtures.pages, {
    cursorPrefix: "orsort",
    expectedQuery: OR_SORT_API_QUERY
  });
  harness.mock.setGraphqlBatchNodes(fixtures.batchEntries);

  const { popup, panel: list } = await openAuthenticatedPanel(
    harness,
    OR_SORT_URL,
    "2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten · Modus: GraphQL-Batch"
  );
  assertNoTruncation(list.statusText);
  assert.equal(await shadowLocator(list.page, "#meta").textContent(), OR_SORT_META);
  assertValidEdges(await readEdgeDescriptors(list.page), [edgeKey(913, 914)]);
  assertVerticalOrder(await readCardBoxes(list.page), [913, 914]);

  const reqs = harness.mockState.apiRequests;
  assertAllGraphqlWithToken(reqs);
  assertGraphqlSearchRequests(reqs, OR_SORT_API_QUERY, [null, "orsort-1"]);
  assert.equal(reqs.some((req) => req.operationName === "RepoIssuesPage"), false);

  assertCleanRun(harness, popup, list);
  await closePages([list.page, popup.page]);
}

async function assertSpaOpenAndClosedRest(harness, page) {
  harness.mock.clearOverrides();
  harness.mock.setRestSearchPages([[]], { expectedQuery: OPEN_AND_CLOSED_API_QUERY });
  const countBefore = harness.mockState.apiRequests.length;

  await navigateSpa(page, OPEN_AND_CLOSED_PATH);
  await waitForText(shadowLocator(page, "#meta"), OPEN_AND_CLOSED_META);
  const expectedStatus = "0 Issues im Filter · 0 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 0 Kanten";
  await waitForText(shadowLocator(page, "#status"), expectedStatus);
  assert.equal(await shadowLocator(page, "#status").textContent(), expectedStatus);
  assert.equal(await shadowLocator(page, "#canvas .empty").textContent(), EMPTY_LIST_MESSAGE);

  const newReqs = harness.mockState.apiRequests.slice(countBefore);
  assertRestSearchRequests(newReqs.filter((req) => req.url.includes("/search/issues")), 1, OPEN_AND_CLOSED_API_QUERY);
  assert.equal(newReqs.some((req) => req.url.includes(`${REPO_PREFIX}/issues?`)), false);
}

async function assertSpaOpenAndClosedGraphql(harness, page) {
  harness.mock.clearOverrides();
  harness.mock.setGraphqlSearchPages([[]], { expectedQuery: OPEN_AND_CLOSED_API_QUERY });
  const countBefore = harness.mockState.apiRequests.length;

  await navigateSpa(page, OPEN_AND_CLOSED_PATH);
  await waitForText(shadowLocator(page, "#meta"), OPEN_AND_CLOSED_META);
  const expectedStatus =
    "0 Issues im Filter · 0 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 0 Kanten · Modus: GraphQL-Batch";
  await waitForText(shadowLocator(page, "#status"), expectedStatus);
  assert.equal(await shadowLocator(page, "#status").textContent(), expectedStatus);
  assert.equal(await shadowLocator(page, "#canvas .empty").textContent(), EMPTY_LIST_MESSAGE);

  const newReqs = harness.mockState.apiRequests.slice(countBefore);
  assertAllGraphqlWithToken(newReqs);
  assertGraphqlSearchRequests(newReqs, OPEN_AND_CLOSED_API_QUERY, [null]);
  assert.equal(newReqs.some((req) => req.operationName === "RepoIssuesPage"), false);
}

async function runRestStateFiltersCheck(harness) {
  const fixtures = buildRestPairFixtures(921, 922, "Closed", { state: "closed" });
  harness.mock.setRestPages(`${REPO_PREFIX}/issues`, fixtures.pages);
  harness.mock.setRestFixtures(fixtures.deps);

  const rest = await openPanelAndWaitStatus(
    harness,
    CLOSED_URL,
    "2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten"
  );
  assertNoTruncation(rest.statusText);
  assert.equal(await shadowLocator(rest.page, "#meta").textContent(), CLOSED_META);
  assertValidEdges(await readEdgeDescriptors(rest.page), [edgeKey(921, 922)]);
  assertVerticalOrder(await readCardBoxes(rest.page), [921, 922]);
  await assertClosedBadge(rest.page, 921);

  const reqs = harness.mockState.apiRequests;
  const listReqs = reqs.filter((req) => req.url.includes(`${REPO_PREFIX}/issues?`));
  assert.equal(listReqs.length, 1);
  const listParams = new URL(listReqs[0].url).searchParams;
  assert.equal(listParams.get("state"), "closed");
  assert.equal(listParams.get("per_page"), "100");
  assert.equal(reqs.some((req) => req.url.includes("/search/issues")), false);
  assert.equal(reqs.some((req) => req.url === `${API_ORIGIN}/graphql`), false);

  await assertSpaOpenAndClosedRest(harness, rest.page);
  assertCleanRun(harness, rest);
  await closePages([rest.page]);
}

async function runGraphqlStateFiltersCheck(harness) {
  await harness.resetState();
  const fixtures = buildClosedGqlPairFixtures(923, 924);
  harness.mock.setGraphqlRepoIssuePages(fixtures.pages);
  harness.mock.setGraphqlBatchNodes(fixtures.batchEntries);

  const { popup, panel: list } = await openAuthenticatedPanel(
    harness,
    CLOSED_URL,
    "2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten · Modus: GraphQL-Batch"
  );
  assert.equal(await shadowLocator(list.page, "#meta").textContent(), CLOSED_META);
  assertValidEdges(await readEdgeDescriptors(list.page), [edgeKey(923, 924)]);
  await assertClosedBadge(list.page, 923);

  const reqs = harness.mockState.apiRequests;
  assertAllGraphqlWithToken(reqs);
  const repoReqs = reqs.filter((req) => req.operationName === "RepoIssuesPage");
  assert.equal(repoReqs.length, 1);
  assert.deepEqual(repoReqs[0].variables.states, ["CLOSED"]);
  assert.equal(reqs.some((req) => req.operationName === "SearchIssuesPage"), false);

  await assertSpaOpenAndClosedGraphql(harness, list.page);
  assertCleanRun(harness, popup, list);
  await closePages([list.page, popup.page]);
}

runE2eTest("GraphQL SearchIssuesPage error falls back to REST /search/issues with tooltip, syncs rate limit, and recovers on reload", async (harness) => {
  harness.mock.setGraphqlError(
    makeGraphqlErrorResponse("GraphQL search backend unavailable", { remaining: 4986 }),
    "SearchIssuesPage"
  );
  const bug = buildRestBugSearchFixtures();
  harness.mock.setRestSearchPages(bug.pages, { expectedQuery: BUG_API_QUERY });
  harness.mock.setRestFixtures(bug.deps);

  const { popup, panel: list } = await openAuthenticatedPanel(
    harness,
    BUG_URL,
    "4 Issues im Filter · 3 im Graphen (0 Kontext) · 1 ohne Abhängigkeiten · 2 Kanten · Modus: REST-Fallback (GraphQL fehlgeschlagen)"
  );
  assertNoTruncation(list.statusText);
  assert.equal(await shadowLocator(list.page, "#meta").textContent(), BUG_META);

  const status = shadowLocator(list.page, "#status");
  assert.equal(await status.getAttribute("class"), "status");
  assert.equal(await status.getAttribute("title"), "GraphQL-Fehler: GraphQL search backend unavailable");

  assertValidEdges(await readEdgeDescriptors(list.page), [edgeKey(301, 303), edgeKey(303, 304)]);
  assertVerticalOrder(await readCardBoxes(list.page), [301, 303, 304]);
  await assertNonContextCards(list.page, [301, 303, 304]);

  const reqs = harness.mockState.apiRequests;
  assert.equal(reqs[0].url, `${API_ORIGIN}/graphql`);
  assert.equal(reqs[0].operationName, "SearchIssuesPage");
  assert.equal(reqs[0].authorization, `Bearer ${TEST_TOKEN}`);
  assert.equal(reqs[0].variables.searchQuery, BUG_API_QUERY);

  const searchReqs = reqs.filter((req) => req.url.includes("/search/issues"));
  assertRestSearchRequests(searchReqs, 2, BUG_API_QUERY);
  assertRequestAuthorization(searchReqs, `Bearer ${TEST_TOKEN}`);

  const depReqs = reqs.filter((req) => req.url.startsWith(`${API_ORIGIN}/repos/`));
  assertAllRestRequests(depReqs, `Bearer ${TEST_TOKEN}`);
  assert.equal(reqs.some((req) => req.operationName === "RepoIssuesPage"), false);
  assert.equal(reqs.some((req) => req.url.includes(`${REPO_PREFIX}/issues?`)), false);

  await waitForText(popup.page.locator("#rate-limit-value"), "4986 / 5000 Punkte verfügbar");
  await assertGraphqlSearchRecovery(harness, list.page, status);
  assertCleanRun(harness, popup, list);
});

runE2eTest("HTTP 422 on REST /search/issues renders error state without caching and propagates after GraphQL search fallback", async (harness) => {
  await runRestSearch422Check(harness);
  await runTokenizedSearch422Check(harness);
});

runE2eTest("extended search syntax wraps OR and moves sort:updated-desc to the end in REST q and GraphQL searchQuery", async (harness) => {
  await runRestOrSortCheck(harness);
  await runGraphqlOrSortCheck(harness);
});

runE2eTest("is:closed uses REST/GraphQL list routes while is:open is:closed routes to Search API across SPA navigation", async (harness) => {
  await runRestStateFiltersCheck(harness);
  await runGraphqlStateFiltersCheck(harness);
});
