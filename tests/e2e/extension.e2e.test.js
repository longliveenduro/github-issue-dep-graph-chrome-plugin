"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const REPO_MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "manifest.json"), "utf8"));
const { REPO_SLUG, DETAIL_URL, LIST_URL, TEST_TOKEN, edgeKey } = require("./helpers/e2e-fixtures");
const {
  HOST_SELECTOR,
  shadowLocator,
  navigateSpa,
  setColorMode,
  closePages,
  openPanelAndWaitStatus,
  saveTokenInPopup,
  openAuthenticatedPanel,
  waitForCondition,
  waitForText,
  waitForInputValue,
  waitForAttribute,
  waitForBackgroundColor,
  readCardBoxes,
  readEdgeDescriptors,
  createE2eSuite
} = require("./helpers/extension-harness");
const {
  assertCleanRun,
  assertValidCardBox,
  assertValidCardBoxes,
  assertValidEdges,
  assertValidDetailGraph,
  assertValidListGraph,
  assertAllGraphqlWithToken,
  assertAllRestRequests
} = require("./helpers/e2e-assertions");

const { runE2eTest } = createE2eSuite();

runE2eTest("issue detail page injects launcher, renders SVG edges, and positions cards topologically", async (harness) => {
  const { page, pageErrors } = await harness.openPage(DETAIL_URL);
  const launcher = shadowLocator(page, "#launcher");
  await launcher.waitFor({ state: "visible", timeout: 10000 });
  assert.equal(await launcher.textContent(), "Abhängigkeiten");
  assert.equal(await shadowLocator(page, "#panel").isVisible(), false);
  assert.equal(harness.mockState.apiRequests.length, 0);

  await launcher.click();
  await shadowLocator(page, "#panel").waitFor({ state: "visible", timeout: 10000 });
  await waitForText(
    shadowLocator(page, "#status"),
    "3 Issues · 1 blockieren dieses Ticket · 1 werden davon blockiert · 2 Kanten"
  );

  const boxes = await readCardBoxes(page);
  assertValidDetailGraph(boxes, await readEdgeDescriptors(page));
  assertValidCardBoxes(boxes, [5, 10, 12]);
  assertAllRestRequests(harness.mockState.apiRequests, "");
  assertCleanRun(harness, pageErrors);
  await page.close();
});

runE2eTest("issues list page renders graph, edges, and toggles isolated issues without extra requests", async (harness) => {
  const { page, pageErrors } = await openPanelAndWaitStatus(
    harness,
    LIST_URL,
    "4 Issues im Filter · 2 im Graphen (0 Kontext) · 2 ohne Abhängigkeiten · 1 Kanten"
  );
  assert.equal(
    await shadowLocator(page, "#heading-title").textContent(),
    "Issue-Abhängigkeiten (Übersicht)"
  );

  const boxes = await readCardBoxes(page);
  assertValidListGraph(boxes, await readEdgeDescriptors(page));
  assertValidCardBoxes(boxes, [20, 21]);

  const toggle = shadowLocator(page, "#toggle-isolated");
  const isolatedSection = shadowLocator(page, "#isolated-section");
  assert.equal(await isolatedSection.isVisible(), false);
  assert.equal(await toggle.textContent(), "Isolierte anzeigen (2)");
  assert.equal(await toggle.getAttribute("aria-pressed"), "false");

  const apiCountBeforeToggle = harness.mockState.apiRequests.length;
  await toggle.click();
  await isolatedSection.waitFor({ state: "visible", timeout: 10000 });
  assert.equal(await toggle.textContent(), "Isolierte ausblenden (2)");
  assert.equal(await toggle.getAttribute("aria-pressed"), "true");

  const isolatedCards = shadowLocator(page, "#isolated-grid a.node.static");
  assert.equal(await isolatedCards.count(), 2);
  assertValidCardBox(await isolatedCards.nth(0).boundingBox(), "isolated #22");
  assertValidCardBox(await isolatedCards.nth(1).boundingBox(), "isolated #23");
  assert.equal(harness.mockState.apiRequests.length, apiCountBeforeToggle);

  await toggle.click();
  assert.equal(await isolatedSection.isVisible(), false);
  assert.equal(await toggle.getAttribute("aria-pressed"), "false");

  assertCleanRun(harness, pageErrors);
  await page.close();
});

runE2eTest("popup trims and persists token in real chrome.storage.local across reloads", async (harness) => {
  const { page, pageErrors } = await harness.openPopup();
  assert.equal(await page.locator("#extension-version").textContent(), `v${REPO_MANIFEST.version}`);
  assert.equal(await page.locator("#extension-version").getAttribute("title"), `Version ${REPO_MANIFEST.version}`);
  assert.equal(await page.locator("#extension-version").getAttribute("aria-label"), `Version ${REPO_MANIFEST.version}`);
  assert.equal(await page.locator("#token").inputValue(), "");
  assert.equal(await page.locator("#check-rate-limit").isDisabled(), true);
  assert.equal(
    await page.locator("#rate-limit-value").textContent(),
    "Kein Token hinterlegt (REST-Modus aktiv)."
  );

  await saveTokenInPopup(page, `  ${TEST_TOKEN}  `);
  assert.equal(await page.locator("#status").getAttribute("data-kind"), "success");
  assert.equal(await page.locator("#token").inputValue(), TEST_TOKEN);
  assert.equal(await page.locator("#check-rate-limit").isDisabled(), false);

  const stored = await harness.readStorage(["githubToken"]);
  assert.deepEqual(stored, { githubToken: TEST_TOKEN });

  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInputValue(page.locator("#token"), TEST_TOKEN);
  assert.equal(await page.locator("#check-rate-limit").isDisabled(), false);

  assertCleanRun(harness, pageErrors);
  await page.close();
});

runE2eTest("saved token enables GraphQL batch mode, syncs rate limit to popup, and clears on remove", async (harness) => {
  const { popup, panel: detail } = await openAuthenticatedPanel(harness, DETAIL_URL, "Modus: GraphQL-Batch");
  await waitForText(shadowLocator(detail.page, "#status"), "3 Issues");

  assertValidEdges(await readEdgeDescriptors(detail.page), [edgeKey(10, 12), edgeKey(5, 10)]);
  assert.ok(harness.mockState.apiRequests.length >= 2);
  assertAllGraphqlWithToken(harness.mockState.apiRequests);

  await waitForText(popup.page.locator("#rate-limit-value"), "4990 / 5000 Punkte verfügbar");
  await waitForText(popup.page.locator("#rate-limit-meta"), "Letzte Kosten: 2");

  await popup.page.locator("#check-rate-limit").click();
  await waitForText(popup.page.locator("#status"), "GraphQL-Rate-Limit aktualisiert.");
  assert.ok(harness.mockState.apiRequests.some((req) => req.operationName === "GraphqlRateLimit"));

  await popup.page.locator("#remove").click();
  await waitForText(popup.page.locator("#status"), "Token entfernt.");
  const afterRemove = await harness.readStorage(["githubToken", "graphqlRateLimit"]);
  assert.deepEqual(afterRemove, {});

  assertCleanRun(harness, popup, detail);
  await closePages([detail.page, popup.page]);
});

runE2eTest("syncs theme mode, zooms canvas, and handles SPA navigation in Chromium", async (harness) => {
  const { page, pageErrors } = await openPanelAndWaitStatus(harness, DETAIL_URL, "3 Issues");
  const panel = shadowLocator(page, "#panel");
  assert.equal(await panel.getAttribute("data-theme"), "light");
  await waitForBackgroundColor(panel, "rgb(255, 255, 255)");

  await setColorMode(page, "dark");
  await waitForAttribute(panel, "data-theme", "dark");
  await waitForBackgroundColor(panel, "rgb(13, 17, 23)");

  await shadowLocator(page, "#zoom-in").click();
  await waitForText(shadowLocator(page, "#zoom-reset"), "125%");
  const transform = await shadowLocator(page, "#canvas").evaluate((el) => el.style.transform);
  assert.ok(transform.includes("scale(1.25)"), `Expected scale(1.25), got "${transform}"`);

  await navigateSpa(page, `/${REPO_SLUG}/issues`);
  await waitForText(shadowLocator(page, "#heading-title"), "Issue-Abhängigkeiten (Übersicht)");
  await waitForText(shadowLocator(page, "#status"), "4 Issues im Filter");

  await navigateSpa(page, `/${REPO_SLUG}/pulls`);
  await waitForCondition(
    async () => (await page.locator(HOST_SELECTOR).count()) === 0,
    10000,
    () => `Expected ${HOST_SELECTOR} to be removed on non-issue route`
  );

  assertCleanRun(harness, pageErrors);
  await page.close();
});
