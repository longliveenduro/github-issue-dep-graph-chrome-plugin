"use strict";

const assert = require("node:assert/strict");
const {
  REPO_SLUG,
  GITHUB_ORIGIN,
  DETAIL_URL,
  LIST_URL,
  TEST_TOKEN,
  edgeKey,
  makeGqlNode,
  makeGqlBatchEntry,
  buildGqlChainFixtures
} = require("./helpers/e2e-fixtures");
const { makeGraphqlSuccessResponse } = require("./helpers/mock-github-routes");
const {
  shadowLocator,
  navigateSpa,
  openAuthenticatedPanel,
  waitForText,
  waitForAttribute,
  readEdgeDescriptors,
  createE2eSuite
} = require("./helpers/extension-harness");
const { assertCleanRun, assertValidEdges } = require("./helpers/e2e-assertions");

const ALPHA_PATH = `/${REPO_SLUG}/issues?q=is%3Aopen+label%3Aalpha`;
const BETA_PATH = `/${REPO_SLUG}/issues?q=is%3Aopen+label%3Abeta`;
const RACE_A_PATH = `/${REPO_SLUG}/issues?q=is%3Aopen+label%3Arace-a`;
const RACE_B_PATH = `/${REPO_SLUG}/issues?q=is%3Aopen+label%3Arace-b`;
const ALPHA_URL = `${GITHUB_ORIGIN}${ALPHA_PATH}`;
const ALPHA_QUERY = `repo:${REPO_SLUG} is:issue is:open label:alpha`;
const BETA_QUERY = `repo:${REPO_SLUG} is:issue is:open label:beta`;
const RACE_A_QUERY = `repo:${REPO_SLUG} is:issue is:open label:race-a`;
const RACE_B_QUERY = `repo:${REPO_SLUG} is:issue is:open label:race-b`;
const ALPHA_META = `${REPO_SLUG} · Filter: is:open label:alpha`;
const BETA_META = `${REPO_SLUG} · Filter: is:open label:beta`;
const RACE_B_META = `${REPO_SLUG} · Filter: is:open label:race-b`;
const CACHE_STATUS = " · Modus: GraphQL-Batch · aus Cache";
const FRESH_LIST_STATUS = "2 Issues im Filter · 2 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 1 Kanten · Modus: GraphQL-Batch";

const { runE2eTest } = createE2eSuite();

function createGate() {
  let open;
  const promise = new Promise((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

function makeQueryFixtureMap() {
  return new Map([
    [ALPHA_QUERY, buildGqlChainFixtures([101, 102], "Alpha")],
    [BETA_QUERY, buildGqlChainFixtures([201, 202], "Beta")]
  ]);
}

function makeQuerySearchHandler(fixturesByQuery) {
  return ({ variables }) => {
    const fixture = fixturesByQuery.get(variables.searchQuery);
    const nodes = fixture.pages.flat();
    return makeGraphqlSuccessResponse({
      search: {
        issueCount: nodes.length,
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes
      }
    });
  };
}

function configureQueryGraphqlRoutes(mock, fixturesByQuery) {
  const allBatchEntries = Array.from(fixturesByQuery.values()).flatMap((fixture) => fixture.batchEntries);
  mock.setGraphqlOperation("SearchIssuesPage", makeQuerySearchHandler(fixturesByQuery));
  mock.setGraphqlBatchNodes(allBatchEntries);
}

function assertCacheTooltip(tooltipText) {
  assert.match(tooltipText, /^Aus Kurzzeit-Cache \(vor \d+ s\)$/);
}

async function waitForFilterStatus(page, metaText, statusText) {
  await waitForText(shadowLocator(page, "#meta"), metaText);
  return waitForText(shadowLocator(page, "#status"), statusText);
}

async function verifyReloadUpdatesCache(harness, page, fixturesByQuery) {
  const status = shadowLocator(page, "#status");
  fixturesByQuery.set(ALPHA_QUERY, buildGqlChainFixtures([103, 104], "AlphaNew"));
  configureQueryGraphqlRoutes(harness.mock, fixturesByQuery);

  const countBeforeReload = harness.mockState.apiRequests.length;
  await shadowLocator(page, "#reload").click();
  const freshText = await waitForText(status, FRESH_LIST_STATUS);
  assert.equal(freshText.includes("aus Cache"), false);
  await waitForAttribute(status, "title", "");
  assert.ok(harness.mockState.apiRequests.length > countBeforeReload);
  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(103, 104)]);

  await navigateSpa(page, BETA_PATH);
  await waitForFilterStatus(page, BETA_META, CACHE_STATUS);
  const countBeforeReturn = harness.mockState.apiRequests.length;
  await navigateSpa(page, ALPHA_PATH);
  await waitForFilterStatus(page, ALPHA_META, CACHE_STATUS);
  assert.equal(harness.mockState.apiRequests.length, countBeforeReturn);
  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(103, 104)]);
}

runE2eTest("serves repeat GraphQL filter loads from 120s cache with tooltip and updates cache on force reload", async (harness) => {
  const fixturesByQuery = makeQueryFixtureMap();
  configureQueryGraphqlRoutes(harness.mock, fixturesByQuery);

  const { popup, panel: list } = await openAuthenticatedPanel(harness, ALPHA_URL, FRESH_LIST_STATUS);
  const status = shadowLocator(list.page, "#status");
  assert.equal(list.statusText.includes("aus Cache"), false);
  assertValidEdges(await readEdgeDescriptors(list.page), [edgeKey(101, 102)]);

  await navigateSpa(list.page, BETA_PATH);
  await waitForFilterStatus(list.page, BETA_META, FRESH_LIST_STATUS);
  assertValidEdges(await readEdgeDescriptors(list.page), [edgeKey(201, 202)]);

  const countBeforeHit = harness.mockState.apiRequests.length;
  await navigateSpa(list.page, ALPHA_PATH);
  await waitForFilterStatus(list.page, ALPHA_META, CACHE_STATUS);
  assertCacheTooltip(await status.getAttribute("title"));
  assert.equal(harness.mockState.apiRequests.length, countBeforeHit);
  assertValidEdges(await readEdgeDescriptors(list.page), [edgeKey(101, 102)]);

  await verifyReloadUpdatesCache(harness, list.page, fixturesByQuery);
  assertCleanRun(harness, popup, list);
});

async function selectLoadMode(popupPage, mode, expectedText) {
  await popupPage.locator("#load-mode").selectOption(mode);
  await waitForText(popupPage.locator("#status"), expectedText);
}

async function assertAnonymousAfterTokenRemove(harness, popupPage, detailPage) {
  await popupPage.locator("#remove").click();
  await waitForText(popupPage.locator("#status"), "Token entfernt.");
  const countBeforeAnon = harness.mockState.apiRequests.length;
  await navigateSpa(detailPage, `/${REPO_SLUG}/issues`);
  await waitForText(shadowLocator(detailPage, "#status"), "4 Issues im Filter");
  await navigateSpa(detailPage, `/${REPO_SLUG}/issues/10`);
  const anonStatus = await waitForText(shadowLocator(detailPage, "#status"), "3 Issues");
  assert.equal(anonStatus.includes("Modus:"), false);
  assert.equal(anonStatus.includes("aus Cache"), false);
  const anonReqs = harness.mockState.apiRequests.slice(countBeforeAnon);
  assert.ok(anonReqs.length > 0);
  assert.equal(anonReqs.every((req) => req.authorization === ""), true);
}

runE2eTest("isolates cache entries between Auto and REST load modes and clears cache on token removal", async (harness) => {
  const { popup, panel: detail } = await openAuthenticatedPanel(harness, DETAIL_URL, "Modus: GraphQL-Batch");
  await waitForText(shadowLocator(detail.page, "#status"), "3 Issues");

  await selectLoadMode(popup.page, "rest", "Lademodus gespeichert: Nur REST.");
  await navigateSpa(detail.page, `/${REPO_SLUG}/issues`);
  await waitForText(shadowLocator(detail.page, "#status"), "Modus: REST (manuell)");
  await navigateSpa(detail.page, `/${REPO_SLUG}/issues/10`);
  const restStatus = await waitForText(shadowLocator(detail.page, "#status"), "Modus: REST (manuell)");
  assert.equal(restStatus.includes("aus Cache"), false);

  await selectLoadMode(popup.page, "auto", "Lademodus gespeichert: Auto (GraphQL mit Token).");
  await navigateSpa(detail.page, `/${REPO_SLUG}/issues`);
  await waitForText(shadowLocator(detail.page, "#status"), "Modus: GraphQL-Batch");
  const countBeforeAutoHit = harness.mockState.apiRequests.length;
  await navigateSpa(detail.page, `/${REPO_SLUG}/issues/10`);
  await waitForText(shadowLocator(detail.page, "#status"), CACHE_STATUS);
  assert.equal(harness.mockState.apiRequests.length, countBeforeAutoHit);

  await assertAnonymousAfterTokenRemove(harness, popup.page, detail.page);
  assertCleanRun(harness, popup, detail);
});

function buildBatchIssues(count) {
  const issues = [];
  for (let i = 0; i < count; i += 1) {
    issues.push(makeGqlNode(1001 + i, `Batch Issue ${1001 + i}`, 1, 0));
  }
  return issues;
}

function makeGatedBatchHandler(issues, gates) {
  const byId = new Map(issues.map((node) => [node.id, node]));
  let callIndex = 0;
  return async ({ variables }) => {
    const gate = gates[callIndex];
    callIndex += 1;
    await gate.promise;
    const nodes = variables.ids.map((id) => makeGqlBatchEntry(byId.get(id), [], []));
    return makeGraphqlSuccessResponse({ nodes });
  };
}

runE2eTest("streams live multi-batch progress updates to the panel status during GraphQL loading", async (harness) => {
  const issues = buildBatchIssues(26);
  const gates = [createGate(), createGate()];
  harness.mock.setGraphqlRepoIssuePages([issues]);
  harness.mock.setGraphqlOperation("BatchIssueDependencies", makeGatedBatchHandler(issues, gates));

  const popup = await harness.openPopup();
  await popup.page.locator("#token").fill(TEST_TOKEN);
  await popup.page.locator("#save").click();
  await waitForText(popup.page.locator("#status"), "Token lokal gespeichert.");

  const { page, pageErrors } = await harness.openPage(LIST_URL);
  await shadowLocator(page, "#launcher").waitFor({ state: "visible", timeout: 10000 });
  await shadowLocator(page, "#launcher").click();
  const status = shadowLocator(page, "#status");

  await waitForText(status, "26 Issues geladen · Blocker-Batches 0/2 …");
  gates[0].open();
  await waitForText(status, "26 Issues geladen · Blocker-Batches 1/2 …");
  gates[1].open();
  await waitForText(status, "26 Issues im Filter");
  await waitForText(status, "Modus: GraphQL-Batch");

  assertCleanRun(harness, popup, pageErrors);
});

function makeRaceSearchHandler(raceA, raceB) {
  const map = new Map([
    [RACE_A_QUERY, [raceA]],
    [RACE_B_QUERY, raceB.pages.flat()]
  ]);
  return ({ variables }) => {
    const nodes = map.get(variables.searchQuery);
    return makeGraphqlSuccessResponse({
      search: {
        issueCount: nodes.length,
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes
      }
    });
  };
}

function makeRaceBatchHandler(raceA, raceB, staleGate) {
  const byId = new Map(raceB.batchEntries.map((entry) => [entry.id, entry]));
  return async ({ variables }) => {
    if (variables.ids.includes(raceA.id)) {
      await staleGate.promise;
      return makeGraphqlSuccessResponse({ nodes: [makeGqlBatchEntry(raceA, [], [])] });
    }
    const nodes = variables.ids.map((id) => byId.get(id));
    return makeGraphqlSuccessResponse({ nodes });
  };
}

runE2eTest("ignores stale progress updates and responses after SPA filter change", async (harness) => {
  const raceA = makeGqlNode(1101, "Slow Filter A", 1, 0);
  const raceB = buildGqlChainFixtures([1201, 1202], "Fast Filter B");
  const staleGate = createGate();

  harness.mock.setGraphqlOperation("SearchIssuesPage", makeRaceSearchHandler(raceA, raceB));
  harness.mock.setGraphqlOperation("BatchIssueDependencies", makeRaceBatchHandler(raceA, raceB, staleGate));

  const popup = await harness.openPopup();
  await popup.page.locator("#token").fill(TEST_TOKEN);
  await popup.page.locator("#save").click();
  await waitForText(popup.page.locator("#status"), "Token lokal gespeichert.");

  const { page, pageErrors } = await harness.openPage(`${GITHUB_ORIGIN}${RACE_A_PATH}`);
  await shadowLocator(page, "#launcher").waitFor({ state: "visible", timeout: 10000 });
  await shadowLocator(page, "#launcher").click();
  const status = shadowLocator(page, "#status");
  await waitForText(status, "1 Issues geladen · Blocker-Batches 0/1 …");

  await navigateSpa(page, RACE_B_PATH);
  await waitForFilterStatus(page, RACE_B_META, FRESH_LIST_STATUS);
  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(1201, 1202)]);

  staleGate.open();
  await page.waitForTimeout(200);
  assert.equal(await shadowLocator(page, "#meta").textContent(), RACE_B_META);
  assert.equal(await status.textContent(), FRESH_LIST_STATUS);
  assertValidEdges(await readEdgeDescriptors(page), [edgeKey(1201, 1202)]);
  assertCleanRun(harness, popup, pageErrors);
});
