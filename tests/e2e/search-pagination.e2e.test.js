"use strict";

const assert = require("node:assert/strict");
const { before, after, beforeEach, test } = require("node:test");
const {
  REPO_OWNER,
  REPO_NAME,
  GITHUB_ORIGIN,
  API_ORIGIN,
  makeRestIssue,
  makeSummary,
  makeGqlIssue,
  makeGqlSummary,
  makeConnection
} = require("./helpers/mock-github-routes");
const {
  shadowLocator,
  waitForText,
  readCardDetails,
  readCardBoxes,
  readEdgeDescriptors,
  launchExtensionHarness
} = require("./helpers/extension-harness");

const REPO_SLUG = `${REPO_OWNER}/${REPO_NAME}`;
const REPO_PREFIX = `/repos/${REPO_SLUG}`;
const LIST_URL = `${GITHUB_ORIGIN}/${REPO_SLUG}/issues`;
const BUG_PATH = `/${REPO_SLUG}/issues?q=is%3Aopen+label%3Abug`;
const PRIORITY_PATH = `/${REPO_SLUG}/issues?q=is%3Aopen+label%3Apriority`;
const BUG_URL = `${GITHUB_ORIGIN}${BUG_PATH}`;
const BUG_API_QUERY = `repo:${REPO_SLUG} is:issue is:open label:bug`;
const PRIORITY_API_QUERY = `repo:${REPO_SLUG} is:issue is:open label:priority`;
const BUG_META = `${REPO_SLUG} · Filter: is:open label:bug`;
const PRIORITY_META = `${REPO_SLUG} · Filter: is:open label:priority`;
const DEFAULT_META = `${REPO_SLUG} · Standardfilter: Offene Issues`;
const TEST_TOKEN = "ghp_e2e_secret_token";
const TRUNCATED_SUFFIX = " · Darstellung gekürzt (Limit erreicht)";

let harness;

function runE2eTest(title, fn) {
  test(title, (t) => harness.runWithArtifacts(t.name, fn));
}

function assertCleanRun(pageErrors) {
  assert.deepEqual(harness.mockState.unexpectedRequests, []);
  assert.deepEqual(pageErrors, []);
}

function nodeId(number) {
  return `${REPO_SLUG}#${number}`;
}

function edgeKey(fromNumber, toNumber) {
  return `${nodeId(fromNumber)}->${nodeId(toNumber)}`;
}

function depEntries(number, blockedBy, blocking) {
  return [
    [`${REPO_PREFIX}/issues/${number}/dependencies/blocked_by`, blockedBy],
    [`${REPO_PREFIX}/issues/${number}/dependencies/blocking`, blocking]
  ];
}

function gqlNode(number, title, blockedByCount, blockingCount) {
  return makeGqlIssue(
    `I_e2e_${number}`,
    number,
    title,
    makeGqlSummary(blockedByCount, blockingCount)
  );
}

function gqlBatchEntry(issue, blockedBy, blocking) {
  return Object.assign({}, issue, {
    blockedBy: makeConnection(blockedBy),
    blocking: makeConnection(blocking)
  });
}

async function openListAndWaitStatus(url, expectedSubstring) {
  const { page, pageErrors } = await harness.openPage(url);
  await shadowLocator(page, "#launcher").waitFor({ state: "visible", timeout: 10000 });
  await shadowLocator(page, "#launcher").click();
  await shadowLocator(page, "#panel").waitFor({ state: "visible", timeout: 10000 });
  const statusText = await waitForText(shadowLocator(page, "#status"), expectedSubstring);
  return { page, pageErrors, statusText };
}

async function saveTokenInPopup(popupPage, rawToken) {
  await popupPage.locator("#token").fill(rawToken);
  await popupPage.locator("#save").click();
  await waitForText(popupPage.locator("#status"), "Token lokal gespeichert.");
}

async function openAuthenticatedList(url, expectedSubstring) {
  const popup = await harness.openPopup();
  await saveTokenInPopup(popup.page, TEST_TOKEN);
  const list = await openListAndWaitStatus(url, expectedSubstring);
  return { popup, list };
}

async function navigateSpa(page, nextPath) {
  await page.evaluate((targetPath) => {
    history.pushState({}, "", targetPath);
    document.dispatchEvent(new CustomEvent("turbo:load"));
  }, nextPath);
}

function assertValidEdges(edgeInfo, expectedKeys) {
  assert.ok(edgeInfo.svgBox, "Expected SVG edges bounding box");
  assert.ok(edgeInfo.svgBox.width > 0);
  assert.ok(edgeInfo.svgBox.height > 0);
  const actualKeys = edgeInfo.edges.map((edge) => edge.key).sort();
  assert.deepEqual(actualKeys, expectedKeys.slice().sort());
  for (const edge of edgeInfo.edges) {
    assert.ok(edge.d, `Missing path data for ${edge.key}`);
    assert.ok(edge.d.startsWith("M "), `Invalid path data for ${edge.key}: ${edge.d}`);
  }
}

async function assertNonContextCards(page, numbers) {
  for (const num of numbers) {
    const details = await readCardDetails(page, nodeId(num));
    assert.equal(details.classes.includes("context"), false, `Expected #${num} to be in filter`);
  }
}

function assertVerticalOrder(boxes, orderedNumbers) {
  for (let i = 1; i < orderedNumbers.length; i += 1) {
    const prevId = nodeId(orderedNumbers[i - 1]);
    const currId = nodeId(orderedNumbers[i]);
    assert.ok(boxes[prevId].y < boxes[currId].y, `Expected ${prevId} above ${currId}`);
  }
}

function assertNoTruncation(statusText) {
  assert.equal(statusText.includes("Darstellung gekürzt"), false);
}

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

function assertAllGraphqlWithToken(reqs) {
  for (const req of reqs) {
    assert.equal(req.url, `${API_ORIGIN}/graphql`);
    assert.equal(req.authorization, `Bearer ${TEST_TOKEN}`);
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
  const pr399 = makeRestIssue(399, "Ignored Bug PR", null, { pull_request: { url: `${API_ORIGIN}/pulls/399` } });
  const i302 = makeRestIssue(302, "Bug Isolated", makeSummary(0, 0));
  const i303 = makeRestIssue(303, "Bug Middle", makeSummary(1, 1));
  const i304 = makeRestIssue(304, "Bug Leaf", makeSummary(1, 0));
  return {
    pages: [[i301, pr399, i302], [i303, i304]],
    deps: [
      ...depEntries(301, [], [i303]),
      ...depEntries(303, [i301], [i304]),
      ...depEntries(304, [i303], [])
    ]
  };
}

function buildRestPrioritySearchFixtures() {
  const i310 = makeRestIssue(310, "Priority Root", makeSummary(0, 1));
  const i311 = makeRestIssue(311, "Priority Child", makeSummary(1, 0));
  return {
    pages: [[i310, i311]],
    deps: [
      ...depEntries(310, [], [i311]),
      ...depEntries(311, [i310], [])
    ]
  };
}

function buildGqlBugSearchFixtures() {
  const i401 = gqlNode(401, "GQL Bug Root", 0, 1);
  const pr499 = { __typename: "PullRequest", id: "PR_499", number: 499, title: "Ignored PR" };
  const i402 = gqlNode(402, "GQL Bug Isolated", 0, 0);
  const i403 = gqlNode(403, "GQL Bug Middle", 1, 1);
  const i404 = gqlNode(404, "GQL Bug Leaf", 1, 0);
  return {
    pages: [[i401, pr499, i402], [i403, i404]],
    batchEntries: [
      gqlBatchEntry(i401, [], [i403]),
      gqlBatchEntry(i403, [i401], [i404]),
      gqlBatchEntry(i404, [i403], [])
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
      ...depEntries(501, [], [i503]),
      ...depEntries(502, [i504], []),
      ...depEntries(503, [i501], []),
      ...depEntries(504, [], [i502])
    ]
  };
}

function buildChainBatchEntry(nodes, index) {
  const prev = index > 0 ? [nodes[index - 1]] : [];
  const next = index < nodes.length - 1 ? [nodes[index + 1]] : [];
  return gqlBatchEntry(nodes[index], prev, next);
}

function buildChainGqlNode(number, index, lastIndex) {
  const inCount = index > 0 ? 1 : 0;
  const outCount = index < lastIndex ? 1 : 0;
  return gqlNode(number, `Chain ${number}`, inCount, outCount);
}

function buildGqlFivePageChainFixtures() {
  const numbers = [701, 702, 703, 704, 705];
  const nodes = numbers.map((num, idx) => buildChainGqlNode(num, idx, numbers.length - 1));
  return {
    pages: nodes.map((node) => [node]),
    batchEntries: nodes.map((_, idx) => buildChainBatchEntry(nodes, idx))
  };
}

function buildPairGraphqlFixtures(fromNum, toNum) {
  const fromNode = gqlNode(fromNum, `Issue ${fromNum}`, 0, 1);
  const toNode = gqlNode(toNum, `Issue ${toNum}`, 1, 0);
  return {
    pages: [[fromNode], [toNode]],
    batchEntries: [
      gqlBatchEntry(fromNode, [], [toNode]),
      gqlBatchEntry(toNode, [fromNode], [])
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

async function assertSpaPriorityTransition(page) {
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

async function assertRestSearchOverflowTruncation(page) {
  const i611 = makeRestIssue(611, "Search Overflow A", makeSummary(0, 1));
  const i612 = makeRestIssue(612, "Search Overflow B", makeSummary(1, 0));
  harness.mock.clearOverrides();
  harness.mock.setRestSearchPages([[i611, i612]], { totalCount: 250, expectedQuery: BUG_API_QUERY });
  harness.mock.setRestFixtures([...depEntries(611, [], [i612]), ...depEntries(612, [i611], [])]);

  await navigateSpa(page, BUG_PATH);
  await waitForText(shadowLocator(page, "#meta"), BUG_META);
  await waitForText(
    shadowLocator(page, "#status"),
    `2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten${TRUNCATED_SUFFIX}`
  );
  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(611, 612)]);
}

before(async () => {
  harness = await launchExtensionHarness();
});

after(async () => {
  if (harness) await harness.close();
});

beforeEach(async () => {
  await harness.resetState();
});

runE2eTest("REST search filter ?q=... adopts header meta, paginates 2 pages via Link without lost edges, filters PRs, and reloads on SPA filter change", async () => {
  const bug = buildRestBugSearchFixtures();
  harness.mock.setRestSearchPages(bug.pages, { expectedQuery: BUG_API_QUERY });
  harness.mock.setRestFixtures(bug.deps);

  const { page, pageErrors, statusText } = await openListAndWaitStatus(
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

  await assertSpaPriorityTransition(page);
  assertCleanRun(pageErrors);
});

runE2eTest("GraphQL search filter ?q=... paginates 2 pages via pageInfo cursors, filters PullRequest nodes, keeps cross-page edges, and syncs rate limit", async () => {
  const fixtures = buildGqlBugSearchFixtures();
  harness.mock.setGraphqlSearchPages(fixtures.pages, {
    cursorPrefix: "search",
    expectedQuery: BUG_API_QUERY
  });
  harness.mock.setGraphqlBatchNodes(fixtures.batchEntries);

  const { popup, list } = await openAuthenticatedList(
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
  assertCleanRun([...popup.pageErrors, ...list.pageErrors]);
});

runE2eTest("REST default issues list paginates 2 pages via Link without losing bidirectional cross-page edges", async () => {
  const fixtures = buildRestDefaultPaginationFixtures();
  harness.mock.setRestPages(`${REPO_PREFIX}/issues`, fixtures.pages);
  harness.mock.setRestFixtures(fixtures.deps);

  const { page, pageErrors, statusText } = await openListAndWaitStatus(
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
  assertCleanRun(pageErrors);
});

runE2eTest("REST truncation shows limit-reached status for maxPages=2 Link overflow and search total_count overflow", async () => {
  const i601 = makeRestIssue(601, "List Overflow A", makeSummary(0, 1));
  const i602 = makeRestIssue(602, "List Overflow B", makeSummary(1, 0));
  harness.mock.setRestPages(`${REPO_PREFIX}/issues`, [[i601], [i602]], { hasMoreAfterLastPage: true });
  harness.mock.setRestFixtures([...depEntries(601, [], [i602]), ...depEntries(602, [i601], [])]);

  const { page, pageErrors } = await openListAndWaitStatus(
    LIST_URL,
    `2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten${TRUNCATED_SUFFIX}`
  );
  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(601, 602)]);
  const listReqs = harness.mockState.apiRequests.filter((req) => req.url.includes(`${REPO_PREFIX}/issues?`));
  assert.equal(listReqs.length, 2);

  await assertRestSearchOverflowTruncation(page);
  assertCleanRun(pageErrors);
});

runE2eTest("GraphQL search truncation stops at GRAPHQL_LIST_MAX_PAGES=5, renders 5-page chain, and shows limit-reached status", async () => {
  const fixtures = buildGqlFivePageChainFixtures();
  harness.mock.setGraphqlSearchPages(fixtures.pages, {
    hasMoreAfterLastPage: true,
    totalCount: 600,
    cursorPrefix: "gqlp",
    expectedQuery: BUG_API_QUERY
  });
  harness.mock.setGraphqlBatchNodes(fixtures.batchEntries);

  const { popup, list } = await openAuthenticatedList(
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
  assertCleanRun([...popup.pageErrors, ...list.pageErrors]);
});

runE2eTest("GraphQL search issueCount truncation shows limit-reached status even when hasNextPage is false", async () => {
  const fixtures = buildPairGraphqlFixtures(801, 802);
  harness.mock.setGraphqlSearchPages(fixtures.pages, {
    hasMoreAfterLastPage: false,
    totalCount: 550,
    cursorPrefix: "cnt",
    expectedQuery: BUG_API_QUERY
  });
  harness.mock.setGraphqlBatchNodes(fixtures.batchEntries);

  const { popup, list } = await openAuthenticatedList(
    BUG_URL,
    `2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten · Modus: GraphQL-Batch${TRUNCATED_SUFFIX}`
  );
  assertValidEdges(await readEdgeDescriptors(list.page), [edgeKey(801, 802)]);
  assertVerticalOrder(await readCardBoxes(list.page), [801, 802]);

  const reqs = harness.mockState.apiRequests;
  assertAllGraphqlWithToken(reqs);
  assertGraphqlSearchRequests(reqs, BUG_API_QUERY, [null, "cnt-1"]);
  assertCleanRun([...popup.pageErrors, ...list.pageErrors]);
});
