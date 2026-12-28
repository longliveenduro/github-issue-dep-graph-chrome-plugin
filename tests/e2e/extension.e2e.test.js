"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, beforeEach, test } = require("node:test");
const REPO_MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "manifest.json"), "utf8"));
const { REPO_OWNER, REPO_NAME, GITHUB_ORIGIN, API_ORIGIN } = require("./helpers/mock-github-routes");
const {
  HOST_SELECTOR,
  shadowLocator,
  waitForCondition,
  waitForText,
  waitForInputValue,
  waitForAttribute,
  waitForBackgroundColor,
  readCardBoxes,
  readEdgeDescriptors,
  launchExtensionHarness
} = require("./helpers/extension-harness");

const REPO_SLUG = `${REPO_OWNER}/${REPO_NAME}`;
const DETAIL_URL = `${GITHUB_ORIGIN}/${REPO_SLUG}/issues/10`;
const LIST_URL = `${GITHUB_ORIGIN}/${REPO_SLUG}/issues`;
const TEST_TOKEN = "ghp_e2e_secret_token";

let harness;

function assertCleanRun(pageErrors) {
  assert.deepEqual(harness.mockState.unexpectedRequests, []);
  assert.deepEqual(pageErrors, []);
}

function assertValidCardBox(box, label) {
  assert.ok(box, `Expected bounding box for ${label}`);
  assert.ok(box.width >= 180, `Expected ${label} width >= 180, got ${box.width}`);
  assert.ok(box.height >= 90, `Expected ${label} height >= 90, got ${box.height}`);
}

function assertValidEdges(edgeInfo, expectedKeys) {
  assert.ok(edgeInfo.svgBox, "Expected SVG edges bounding box");
  assert.ok(edgeInfo.svgBox.width > 0 && edgeInfo.svgBox.height > 0);
  const actualKeys = edgeInfo.edges.map((edge) => edge.key).sort();
  assert.deepEqual(actualKeys, expectedKeys);
  for (const edge of edgeInfo.edges) {
    assert.ok(edge.d && edge.d.startsWith("M "), `Invalid path data for ${edge.key}: ${edge.d}`);
  }
}

async function openAndLoadGraph(url, expectedStatusSubstring) {
  const { page, pageErrors } = await harness.openPage(url);
  await shadowLocator(page, "#launcher").waitFor({ state: "visible", timeout: 10000 });
  await shadowLocator(page, "#launcher").click();
  await shadowLocator(page, "#panel").waitFor({ state: "visible", timeout: 10000 });
  await waitForText(shadowLocator(page, "#status"), expectedStatusSubstring);
  return { page, pageErrors };
}

async function saveTokenInPopup(popupPage, rawToken) {
  await popupPage.locator("#token").fill(rawToken);
  await popupPage.locator("#save").click();
  await waitForText(popupPage.locator("#status"), "Token lokal gespeichert.");
}

async function closePages(pages) {
  for (const page of pages) await page.close();
}

before(async () => {
  harness = await launchExtensionHarness();
});

after(async () => {
  if (harness) await harness.close();
});

beforeEach(async () => {
  await harness.clearStorage();
  harness.mockState.apiRequests.length = 0;
  harness.mockState.pageRequests.length = 0;
  harness.mockState.unexpectedRequests.length = 0;
});

test("issue detail page injects launcher, renders SVG edges, and positions cards topologically", async () => {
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

  const edgeInfo = await readEdgeDescriptors(page);
  assertValidEdges(edgeInfo, [
    `${REPO_SLUG}#10->${REPO_SLUG}#12`,
    `${REPO_SLUG}#5->${REPO_SLUG}#10`
  ]);

  const boxes = await readCardBoxes(page);
  assertValidCardBox(boxes[`${REPO_SLUG}#5`], "#5");
  assertValidCardBox(boxes[`${REPO_SLUG}#10`], "#10");
  assertValidCardBox(boxes[`${REPO_SLUG}#12`], "#12");
  assert.equal(boxes[`${REPO_SLUG}#10`].isRoot, true);
  assert.ok(boxes[`${REPO_SLUG}#5`].y < boxes[`${REPO_SLUG}#10`].y);
  assert.ok(boxes[`${REPO_SLUG}#10`].y < boxes[`${REPO_SLUG}#12`].y);

  assert.ok(harness.mockState.apiRequests.length > 0, "Expected mocked REST requests");
  for (const req of harness.mockState.apiRequests) {
    assert.ok(req.url.startsWith(`${API_ORIGIN}/repos/`), `Unexpected API URL: ${req.url}`);
    assert.equal(req.authorization, "");
  }

  assertCleanRun(pageErrors);
  await page.close();
});

test("issues list page renders graph, edges, and toggles isolated issues without extra requests", async () => {
  const { page, pageErrors } = await openAndLoadGraph(
    LIST_URL,
    "4 Issues im Filter · 2 im Graphen (0 Kontext) · 2 ohne Abhängigkeiten · 1 Kanten"
  );
  assert.equal(
    await shadowLocator(page, "#heading-title").textContent(),
    "Issue-Abhängigkeiten (Übersicht)"
  );

  const edgeInfo = await readEdgeDescriptors(page);
  assertValidEdges(edgeInfo, [`${REPO_SLUG}#20->${REPO_SLUG}#21`]);

  const boxes = await readCardBoxes(page);
  assertValidCardBox(boxes[`${REPO_SLUG}#20`], "#20");
  assertValidCardBox(boxes[`${REPO_SLUG}#21`], "#21");
  assert.ok(boxes[`${REPO_SLUG}#20`].y < boxes[`${REPO_SLUG}#21`].y);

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

  assertCleanRun(pageErrors);
  await page.close();
});

test("popup trims and persists token in real chrome.storage.local across reloads", async () => {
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

  assertCleanRun(pageErrors);
  await page.close();
});

test("saved token enables GraphQL batch mode, syncs rate limit to popup, and clears on remove", async () => {
  const popup = await harness.openPopup();
  await saveTokenInPopup(popup.page, TEST_TOKEN);

  const detail = await openAndLoadGraph(DETAIL_URL, "Modus: GraphQL-Batch");
  await waitForText(shadowLocator(detail.page, "#status"), "3 Issues");

  const edgeInfo = await readEdgeDescriptors(detail.page);
  assertValidEdges(edgeInfo, [
    `${REPO_SLUG}#10->${REPO_SLUG}#12`,
    `${REPO_SLUG}#5->${REPO_SLUG}#10`
  ]);
  assert.ok(harness.mockState.apiRequests.length >= 2);
  for (const req of harness.mockState.apiRequests) {
    assert.equal(req.url, `${API_ORIGIN}/graphql`);
    assert.equal(req.authorization, `Bearer ${TEST_TOKEN}`);
  }

  await waitForText(popup.page.locator("#rate-limit-value"), "4990 / 5000 Punkte verfügbar");
  await waitForText(popup.page.locator("#rate-limit-meta"), "Letzte Kosten: 2");

  await popup.page.locator("#check-rate-limit").click();
  await waitForText(popup.page.locator("#status"), "GraphQL-Rate-Limit aktualisiert.");
  assert.ok(harness.mockState.apiRequests.some((req) => req.operationName === "GraphqlRateLimit"));

  await popup.page.locator("#remove").click();
  await waitForText(popup.page.locator("#status"), "Token entfernt.");
  const afterRemove = await harness.readStorage(["githubToken", "graphqlRateLimit"]);
  assert.deepEqual(afterRemove, {});

  assertCleanRun([...popup.pageErrors, ...detail.pageErrors]);
  await closePages([detail.page, popup.page]);
});

test("syncs theme mode, zooms canvas, and handles SPA navigation in Chromium", async () => {
  const { page, pageErrors } = await openAndLoadGraph(DETAIL_URL, "3 Issues");
  const panel = shadowLocator(page, "#panel");
  assert.equal(await panel.getAttribute("data-theme"), "light");
  await waitForBackgroundColor(panel, "rgb(255, 255, 255)");

  await page.evaluate(() => document.documentElement.setAttribute("data-color-mode", "dark"));
  await waitForAttribute(panel, "data-theme", "dark");
  await waitForBackgroundColor(panel, "rgb(13, 17, 23)");

  await shadowLocator(page, "#zoom-in").click();
  await waitForText(shadowLocator(page, "#zoom-reset"), "125%");
  const transform = await shadowLocator(page, "#canvas").evaluate((el) => el.style.transform);
  assert.ok(transform.includes("scale(1.25)"), `Expected scale(1.25), got "${transform}"`);

  await page.evaluate((nextPath) => {
    history.pushState({}, "", nextPath);
    document.dispatchEvent(new CustomEvent("turbo:load"));
  }, `/${REPO_SLUG}/issues`);
  await waitForText(shadowLocator(page, "#heading-title"), "Issue-Abhängigkeiten (Übersicht)");
  await waitForText(shadowLocator(page, "#status"), "4 Issues im Filter");

  await page.evaluate((nextPath) => {
    history.pushState({}, "", nextPath);
    document.dispatchEvent(new CustomEvent("turbo:load"));
  }, `/${REPO_SLUG}/pulls`);
  await waitForCondition(
    async () => (await page.locator(HOST_SELECTOR).count()) === 0,
    10000,
    () => `Expected ${HOST_SELECTOR} to be removed on non-issue route`
  );

  assertCleanRun(pageErrors);
  await page.close();
});
