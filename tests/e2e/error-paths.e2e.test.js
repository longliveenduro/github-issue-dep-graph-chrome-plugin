"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const {
  REPO_SLUG,
  DETAIL_URL,
  LIST_URL,
  API_ORIGIN,
  TEST_TOKEN
} = require("./helpers/e2e-fixtures");
const {
  makeHttpErrorResponse,
  makeRateLimitExhaustedResponse,
  makeGraphqlErrorResponse
} = require("./helpers/mock-github-routes");
const { verifyZipBuffer } = require("../../scripts/lib/zip-writer");
const { compactShadowDomHtml } = require("./helpers/e2e-artifacts");
const {
  shadowLocator,
  navigateSpa,
  closePages,
  openPanelAndWaitStatus,
  saveTokenInPopup,
  openAuthenticatedPanel,
  waitForText,
  waitForPopupReady,
  waitForAttribute,
  readCardBoxes,
  readEdgeDescriptors,
  createE2eSuite
} = require("./helpers/extension-harness");
const {
  assertCleanRun,
  assertValidDetailGraph,
  assertValidListGraph,
  assertAllRestRequests
} = require("./helpers/e2e-assertions");

const ERROR_COLOR_RGB = "rgb(207, 34, 46)";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const DETAIL_FALLBACK_STATUS =
  "3 Issues · 1 blockieren dieses Ticket · 1 werden davon blockiert · 2 Kanten · Modus: REST-Fallback (GraphQL fehlgeschlagen)";
const LIST_FALLBACK_STATUS =
  "4 Issues im Filter · 2 im Graphen (0 Kontext) · 2 ohne Abhängigkeiten · 1 Kanten · Modus: REST-Fallback (GraphQL fehlgeschlagen)";
const DETAIL_MANUAL_REST_STATUS =
  "3 Issues · 1 blockieren dieses Ticket · 1 werden davon blockiert · 2 Kanten · Modus: REST (manuell)";
const LIST_MANUAL_REST_STATUS =
  "4 Issues im Filter · 2 im Graphen (0 Kontext) · 2 ohne Abhängigkeiten · 1 Kanten · Modus: REST (manuell)";
const ERROR_401_TEXT = "GitHub hat den Token abgelehnt. Bitte den Token in den Erweiterungsoptionen prüfen.";
const ERROR_403_RATE_LIMIT_TEXT = "GitHub-API-Limit erreicht. Bitte später erneut versuchen oder einen Token hinterlegen.";

const suite = createE2eSuite();
const { runE2eTest } = suite;

async function assertErrorStatus(locator, expectedText) {
  await waitForText(locator, expectedText);
  assert.equal(await locator.getAttribute("class"), "status error");
  assert.equal(await locator.getAttribute("title"), "");
  const color = await locator.evaluate((el) => getComputedStyle(el).color);
  assert.equal(color, ERROR_COLOR_RGB);
}

async function assertPopupRateLimitFailure(harness, popupPage, errorSpec, expectedMessage) {
  harness.mock.setGraphqlError(errorSpec, "GraphqlRateLimit");
  await popupPage.locator("#check-rate-limit").click();
  const statusLocator = popupPage.locator("#status");
  await waitForText(statusLocator, expectedMessage);
  assert.equal(await statusLocator.getAttribute("data-kind"), "error");
  assert.equal(await statusLocator.getAttribute("role"), "alert");
  assert.equal(await popupPage.locator("#check-rate-limit").isDisabled(), false);
  assert.equal(await popupPage.locator("#rate-limit-value").textContent(), "Noch keine GraphQL-Daten vorhanden.");
  assert.deepEqual(await harness.readStorage(["graphqlRateLimit"]), {});
}

async function runTokenizedRateLimitFallbackCheck(harness) {
  await harness.resetState();
  harness.mock.setGraphqlError(makeRateLimitExhaustedResponse(5000));
  const { popup, panel: detail } = await openAuthenticatedPanel(harness, DETAIL_URL, DETAIL_FALLBACK_STATUS);
  assert.equal(
    await shadowLocator(detail.page, "#status").getAttribute("title"),
    `GraphQL-Fehler: ${ERROR_403_RATE_LIMIT_TEXT}`
  );
  await waitForText(popup.page.locator("#rate-limit-value"), "0 / 5000 Punkte verfügbar");
  assert.equal(await popup.page.locator("#rate-limit-value").getAttribute("class"), "rate-limit-value exhausted");

  harness.mock.setRestError(makeRateLimitExhaustedResponse(5000));
  await shadowLocator(detail.page, "#reload").click();
  await assertErrorStatus(shadowLocator(detail.page, "#status"), ERROR_403_RATE_LIMIT_TEXT);
  assertCleanRun(harness, popup, detail);
  await closePages([detail.page, popup.page]);
}

function assertValidTraceZip(zipPath) {
  const entries = verifyZipBuffer(fs.readFileSync(zipPath));
  const names = entries.map((entry) => entry.name);
  assert.ok(names.includes("trace.trace"), `Expected trace.trace in ${names.join(", ")}`);
  assert.ok(names.includes("trace.network"), `Expected trace.network in ${names.join(", ")}`);
}

function assertShadowDomSnapshot(snapshotPath) {
  const html = fs.readFileSync(snapshotPath, "utf8");
  assert.ok(html.includes("<!-- style omitted -->"));
  assert.equal(html.includes("<style"), false);
  assert.ok(html.includes('id="launcher"'));
  assert.ok(html.includes('id="panel"'));
  assert.ok(html.includes(`data-node-id="${REPO_SLUG}#10"`));
  assert.ok(html.includes(`data-edge-key="${REPO_SLUG}#5-&gt;${REPO_SLUG}#10"`));
}

function assertCapturedShadowReport(shadowDom, shadowName) {
  assert.equal(shadowDom.present, true);
  assert.equal(shadowDom.file, shadowName);
  assert.equal(shadowDom.truncated, false);
  assert.equal(shadowDom.error, "");
  assert.equal(shadowDom.summary.panelHidden, false);
  assert.equal(shadowDom.summary.nodeCount, 3);
  assert.equal(shadowDom.summary.edgeCount, 2);
  assert.ok(shadowDom.summary.statusText.includes("3 Issues"));
}

function assertCapturedDiagnosticsLog(logText, traceName, shadowName) {
  assert.ok(logText.includes("Simulated E2E assertion failure"));
  assert.ok(logText.includes(DETAIL_URL));
  assert.ok(logText.includes(traceName));
  assert.ok(logText.includes(shadowName));
}

function assertCapturedFailureFiles(tempDir) {
  const files = fs.readdirSync(tempDir);
  const pngName = files.find((name) => name.endsWith(".png"));
  const traceName = files.find((name) => name.endsWith("-trace.zip"));
  const shadowName = files.find((name) => name.endsWith("-shadow-dom.html"));
  const jsonName = files.find((name) => name.endsWith("-diagnostics.json"));
  const logName = files.find((name) => name.endsWith("-diagnostics.log"));
  assert.ok(pngName, `Expected PNG screenshot in ${files.join(", ")}`);
  assert.ok(traceName, `Expected trace ZIP in ${files.join(", ")}`);
  assert.ok(shadowName, `Expected Shadow DOM snapshot in ${files.join(", ")}`);
  assert.ok(jsonName, `Expected diagnostics JSON in ${files.join(", ")}`);
  assert.ok(logName, `Expected diagnostics log in ${files.join(", ")}`);

  const pngBytes = fs.readFileSync(path.join(tempDir, pngName));
  assert.deepEqual(pngBytes.subarray(0, PNG_SIGNATURE.length), PNG_SIGNATURE);
  assert.ok(pngBytes.length > 1000, `Expected non-empty PNG screenshot, got ${pngBytes.length} bytes`);
  assertValidTraceZip(path.join(tempDir, traceName));
  assertShadowDomSnapshot(path.join(tempDir, shadowName));

  const report = JSON.parse(fs.readFileSync(path.join(tempDir, jsonName), "utf8"));
  assert.equal(report.testName, "forced-failure-check");
  assert.equal(report.error.message, "Simulated E2E assertion failure");
  assert.deepEqual(report.trace, { enabled: true, file: traceName, error: "" });
  assert.equal(report.pages.length, 1);
  assert.equal(report.pages[0].url, DETAIL_URL);
  assertCapturedShadowReport(report.pages[0].shadowDom, shadowName);
  assert.ok(report.mockState);

  assertCapturedDiagnosticsLog(
    fs.readFileSync(path.join(tempDir, logName), "utf8"),
    traceName,
    shadowName
  );
  return files.length;
}

function assertDisabledTraceAndNoShadowFiles(tempDir) {
  const files = fs.readdirSync(tempDir);
  const pngName = files.find((name) => name.endsWith(".png"));
  const jsonName = files.find((name) => name.endsWith("-diagnostics.json"));
  const logName = files.find((name) => name.endsWith("-diagnostics.log"));
  assert.equal(files.some((name) => name.endsWith(".zip")), false);
  assert.equal(files.some((name) => name.endsWith("-shadow-dom.html")), false);
  assert.ok(pngName, `Expected PNG screenshot in ${files.join(", ")}`);
  assert.ok(jsonName, `Expected diagnostics JSON in ${files.join(", ")}`);
  assert.ok(logName, `Expected diagnostics log in ${files.join(", ")}`);

  const report = JSON.parse(fs.readFileSync(path.join(tempDir, jsonName), "utf8"));
  assert.deepEqual(report.trace, { enabled: false, file: "", error: "" });
  assert.equal(report.pages[0].shadowDom.present, false);
  assert.equal(report.pages[0].shadowDom.file, "");

  const logText = fs.readFileSync(path.join(tempDir, logName), "utf8");
  assert.ok(logText.includes("Trace: disabled"));
  assert.ok(logText.includes("shadowDom: absent"));
}

function assertCompactShadowDomTruncation() {
  const result = compactShadowDomHtml("<style>.x { color: red; }</style><div><span>1234567890</span></div>", 32);
  assert.equal(result.truncated, true);
  assert.equal(result.length, 32);
  assert.ok(result.originalLength > 32);
  assert.ok(result.html.includes("<!-- style omitted -->"));
  assert.ok(result.html.includes("<!-- truncated ("));
}

runE2eTest("automatic GraphQL -> REST fallback on detail page shows mode suffix, error tooltip, syncs header rate limit, and clears tooltip on recovery", async (harness) => {
  harness.mock.setGraphqlError(makeGraphqlErrorResponse("GraphQL backend unavailable", { remaining: 4988 }));
  const { popup, panel: detail } = await openAuthenticatedPanel(harness, DETAIL_URL, DETAIL_FALLBACK_STATUS);
  const status = shadowLocator(detail.page, "#status");
  assert.equal(await status.getAttribute("class"), "status");
  assert.equal(await status.getAttribute("title"), "GraphQL-Fehler: GraphQL backend unavailable");

  assertValidDetailGraph(await readCardBoxes(detail.page), await readEdgeDescriptors(detail.page));
  const reqs = harness.mockState.apiRequests;
  assert.equal(reqs[0].url, `${API_ORIGIN}/graphql`);
  assert.equal(reqs[0].operationName, "DetailRootIssue");
  assert.equal(reqs[0].authorization, `Bearer ${TEST_TOKEN}`);
  const restReqs = reqs.filter((req) => req.url.startsWith(`${API_ORIGIN}/repos/`));
  assertAllRestRequests(restReqs, `Bearer ${TEST_TOKEN}`);

  await waitForText(popup.page.locator("#rate-limit-value"), "4988 / 5000 Punkte verfügbar");

  harness.mock.clearOverrides();
  await shadowLocator(detail.page, "#reload").click();
  await waitForText(status, "Modus: GraphQL-Batch");
  await waitForAttribute(status, "title", "");
  assertCleanRun(harness, popup, detail);
});

runE2eTest("automatic GraphQL -> REST fallback on list page handles HTTP 503 with fallback tooltip", async (harness) => {
  harness.mock.setGraphqlError(makeHttpErrorResponse(503, "Service Unavailable"));
  const { popup, panel: list } = await openAuthenticatedPanel(harness, LIST_URL, LIST_FALLBACK_STATUS);
  const status = shadowLocator(list.page, "#status");
  assert.equal(await status.getAttribute("title"), "GraphQL-Fehler: GitHub-API-Fehler (503).");
  assertValidListGraph(await readCardBoxes(list.page), await readEdgeDescriptors(list.page));

  const reqs = harness.mockState.apiRequests;
  assert.equal(reqs[0].url, `${API_ORIGIN}/graphql`);
  assert.equal(reqs[0].operationName, "RepoIssuesPage");
  assert.equal(reqs[0].status, 503);
  assert.ok(reqs.some((req) => req.url.startsWith(`${API_ORIGIN}/repos/${REPO_SLUG}/issues?`)));
  assertCleanRun(harness, popup, list);
});

runE2eTest("HTTP 401 on GraphQL aborts without REST fallback, renders error state, and does not cache failed load", async (harness) => {
  harness.mock.setGraphqlError(makeHttpErrorResponse(401, "Bad credentials"));
  const { popup, panel: detail } = await openAuthenticatedPanel(harness, DETAIL_URL, ERROR_401_TEXT);
  const status = shadowLocator(detail.page, "#status");
  await assertErrorStatus(status, ERROR_401_TEXT);
  assert.equal(await shadowLocator(detail.page, "#canvas a.node[data-node-id]").count(), 0);

  const reqs = harness.mockState.apiRequests;
  assert.equal(reqs.length, 1);
  assert.equal(reqs[0].url, `${API_ORIGIN}/graphql`);
  assert.equal(reqs[0].status, 401);
  assert.equal(reqs.some((req) => req.url.includes("/repos/")), false);

  await shadowLocator(detail.page, "#close").click();
  harness.mock.clearOverrides();
  await shadowLocator(detail.page, "#launcher").click();
  await waitForText(status, "Modus: GraphQL-Batch");
  assert.equal(await status.getAttribute("class"), "status");
  assertCleanRun(harness, popup, detail);
});

runE2eTest("HTTP 403 rate-limit exhaustion reports clear error in REST and GraphQL+REST paths and syncs exhausted telemetry", async (harness) => {
  harness.mock.setRestError(makeRateLimitExhaustedResponse(60));
  const restOnly = await openPanelAndWaitStatus(harness, DETAIL_URL, ERROR_403_RATE_LIMIT_TEXT);
  await assertErrorStatus(shadowLocator(restOnly.page, "#status"), ERROR_403_RATE_LIMIT_TEXT);
  assert.equal(await shadowLocator(restOnly.page, "#canvas a.node[data-node-id]").count(), 0);
  assert.equal(harness.mockState.apiRequests.some((req) => req.url === `${API_ORIGIN}/graphql`), false);
  assert.equal(harness.mockState.apiRequests[0].status, 403);
  assertCleanRun(harness, restOnly);
  await restOnly.page.close();

  await runTokenizedRateLimitFallbackCheck(harness);
});

runE2eTest("popup switches to manual REST mode, persists across reload, and skips GraphQL on detail and list pages", async (harness) => {
  const popup = await harness.openPopup();
  await saveTokenInPopup(popup.page, TEST_TOKEN);
  assert.equal(await popup.page.locator("#load-mode").inputValue(), "auto");

  await popup.page.locator("#load-mode").selectOption("rest");
  await waitForText(popup.page.locator("#status"), "Lademodus gespeichert: Nur REST.");
  assert.equal(await popup.page.locator("#status").getAttribute("data-kind"), "success");
  assert.deepEqual(await harness.readStorage(["githubToken", "loadMode"]), {
    githubToken: TEST_TOKEN,
    loadMode: "rest"
  });

  await popup.page.reload({ waitUntil: "domcontentloaded" });
  await waitForPopupReady(popup.page);
  assert.equal(await popup.page.locator("#load-mode").inputValue(), "rest");
  assert.equal(await popup.page.locator("#token").inputValue(), TEST_TOKEN);

  const detail = await openPanelAndWaitStatus(harness, DETAIL_URL, DETAIL_MANUAL_REST_STATUS);
  assert.equal(await shadowLocator(detail.page, "#status").getAttribute("title"), "");
  assertValidDetailGraph(await readCardBoxes(detail.page), await readEdgeDescriptors(detail.page));
  assertAllRestRequests(harness.mockState.apiRequests, `Bearer ${TEST_TOKEN}`);

  await navigateSpa(detail.page, `/${REPO_SLUG}/issues`);
  await waitForText(shadowLocator(detail.page, "#status"), LIST_MANUAL_REST_STATUS);
  assert.equal(harness.mockState.apiRequests.some((req) => req.url === `${API_ORIGIN}/graphql`), false);

  await popup.page.locator("#load-mode").selectOption("auto");
  await waitForText(popup.page.locator("#status"), "Lademodus gespeichert: Auto (GraphQL mit Token).");
  assert.deepEqual(await harness.readStorage(["loadMode"]), { loadMode: "auto" });
  assertCleanRun(harness, popup, detail);
});

runE2eTest("popup handles empty token warning, missing-token service-worker error, and failed GraphQL rate-limit checks", async (harness) => {
  const popup = await harness.openPopup();
  const statusLocator = popup.page.locator("#status");
  assert.equal(await popup.page.locator("#check-rate-limit").isDisabled(), true);
  assert.equal(
    await popup.page.locator("#check-rate-limit").getAttribute("title"),
    "Bitte zuerst einen GitHub-Token speichern."
  );
  assert.equal(
    await popup.page.locator("#rate-limit-value").textContent(),
    "Kein Token hinterlegt (REST-Modus aktiv)."
  );

  await popup.page.locator("#token").fill("   ");
  await popup.page.locator("#token").press("Enter");
  await waitForText(statusLocator, "Bitte einen Token eintragen oder auf Entfernen klicken.");
  assert.equal(await statusLocator.getAttribute("data-kind"), "warn");
  assert.equal(await statusLocator.getAttribute("role"), "status");
  assert.deepEqual(await harness.readStorage(null), {});
  assert.equal(harness.mockState.apiRequests.length, 0);

  await saveTokenInPopup(popup.page, TEST_TOKEN);
  await harness.clearStorage();
  await popup.page.locator("#check-rate-limit").click();
  await waitForText(statusLocator, "Bitte zuerst einen GitHub-Token speichern.");
  assert.equal(await statusLocator.getAttribute("data-kind"), "error");
  assert.equal(await statusLocator.getAttribute("role"), "alert");
  assert.equal(await popup.page.locator("#check-rate-limit").isDisabled(), false);
  assert.equal(harness.mockState.apiRequests.length, 0);

  await saveTokenInPopup(popup.page, TEST_TOKEN);
  await assertPopupRateLimitFailure(harness, popup.page, makeHttpErrorResponse(401, "Bad credentials"), ERROR_401_TEXT);
  await assertPopupRateLimitFailure(
    harness,
    popup.page,
    makeGraphqlErrorResponse("Rate limit query failed"),
    "Rate limit query failed"
  );
  await assertPopupRateLimitFailure(
    harness,
    popup.page,
    makeRateLimitExhaustedResponse(5000),
    ERROR_403_RATE_LIMIT_TEXT
  );

  harness.mock.clearOverrides();
  await popup.page.locator("#check-rate-limit").click();
  await waitForText(statusLocator, "GraphQL-Rate-Limit aktualisiert.");
  assert.equal(await statusLocator.getAttribute("data-kind"), "success");
  await waitForText(popup.page.locator("#rate-limit-value"), "4990 / 5000 Punkte verfügbar");
  assertCleanRun(harness, popup);
});

async function openDetailAndWaitLauncher(harness) {
  const { page } = await harness.openPage(DETAIL_URL);
  await shadowLocator(page, "#launcher").waitFor({ state: "visible", timeout: 10000 });
}

async function simulateFailedDetailCheck(harness) {
  await openPanelAndWaitStatus(harness, DETAIL_URL, "3 Issues");
  throw new Error("Simulated E2E assertion failure");
}

async function simulateFailedPopupCheck(harness) {
  const { page } = await harness.openPopup();
  await page.locator("#token").waitFor({ state: "visible", timeout: 10000 });
  throw new Error("Simulated popup failure");
}

test("failure artifact harness writes screenshots, traces, shadow DOM snapshots, and diagnostics only on test failure", async () => {
  const { harness } = suite;
  const tempArtifacts = fs.mkdtempSync(path.join(os.tmpdir(), "gh-dep-graph-artifacts-"));
  const tempDisabledArtifacts = fs.mkdtempSync(path.join(os.tmpdir(), "gh-dep-graph-artifacts-notrace-"));
  try {
    await harness.runWithArtifacts("passing-check", openDetailAndWaitLauncher, tempArtifacts);
    assert.deepEqual(fs.readdirSync(tempArtifacts), []);

    await assert.rejects(
      () =>
        harness.runWithArtifacts("forced-failure-check", simulateFailedDetailCheck, {
          artifactDir: tempArtifacts,
          trace: true
        }),
      /Simulated E2E assertion failure/
    );
    const fileCountAfterFailure = assertCapturedFailureFiles(tempArtifacts);

    await harness.runWithArtifacts("passing-after-failure", openDetailAndWaitLauncher, tempArtifacts);
    assert.equal(fs.readdirSync(tempArtifacts).length, fileCountAfterFailure);

    await assert.rejects(
      () =>
        harness.runWithArtifacts("trace-disabled-popup-failure", simulateFailedPopupCheck, {
          artifactDir: tempDisabledArtifacts,
          trace: false
        }),
      /Simulated popup failure/
    );
    assertDisabledTraceAndNoShadowFiles(tempDisabledArtifacts);
    assertCompactShadowDomTruncation();
  } finally {
    fs.rmSync(tempArtifacts, { recursive: true, force: true });
    fs.rmSync(tempDisabledArtifacts, { recursive: true, force: true });
  }
});
