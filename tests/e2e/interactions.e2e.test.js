"use strict";

const assert = require("node:assert/strict");
const {
  computeFitZoom,
  computeAnchoredScroll,
  wheelZoom,
  formatZoomPercent
} = require("../../lib/graph-interaction");
const {
  REPO_SLUG,
  REPO_PREFIX,
  GITHUB_ORIGIN,
  LIST_URL,
  nodeId,
  edgeKey,
  makeRestIssue,
  makeExternalRestIssue,
  makeSummary,
  restDepEntries
} = require("./helpers/e2e-fixtures");
const {
  shadowLocator,
  cardLocator,
  edgeLocator,
  setColorMode,
  openPanelAndWaitStatus,
  waitForCondition,
  waitForText,
  waitForAttribute,
  waitForBackgroundColor,
  waitForComputedStyle,
  readViewportMetrics,
  readCanvasMetrics,
  readCardDetails,
  readEdgeStyle,
  readCardBoxes,
  readEdgeDescriptors,
  createE2eSuite
} = require("./helpers/extension-harness");
const {
  assertCleanRun,
  assertValidCardBoxes,
  assertValidEdges,
  assertVerticalOrder,
  assertAllRestRequests
} = require("./helpers/e2e-assertions");

const EXT_OWNER = "external-org";
const EXT_REPO = "shared-lib";
const EXT_ID = `${EXT_OWNER}/${EXT_REPO}#77`;

const COLOR_ACTIVE = "rgb(9, 105, 218)";
const COLOR_IN = "rgb(188, 76, 0)";
const COLOR_OUT = "rgb(26, 127, 55)";
const COLOR_BOTH = "rgb(130, 80, 223)";
const DARK_BG = "rgb(13, 17, 23)";
const DARK_COLOR_ACTIVE = "rgb(88, 166, 255)";
const DARK_COLOR_IN = "rgb(240, 136, 62)";
const DARK_COLOR_OUT = "rgb(63, 185, 80)";
const DARK_COLOR_BOTH = "rgb(188, 140, 255)";
const LIGHT_COLORS = { active: COLOR_ACTIVE, in: COLOR_IN, out: COLOR_OUT, both: COLOR_BOTH };
const DARK_COLORS = { active: DARK_COLOR_ACTIVE, in: DARK_COLOR_IN, out: DARK_COLOR_OUT, both: DARK_COLOR_BOTH };
const ARROW_DEFAULT = "url(#gh-dep-arrow)";
const ARROW_IN = "url(#gh-dep-arrow-in)";
const ARROW_OUT = "url(#gh-dep-arrow-out)";
const ARROW_BOTH = "url(#gh-dep-arrow-both)";
const HL_CLASSES = ["hl-active", "hl-in", "hl-out", "hl-both", "hl-dim"];

const HIGHLIGHT_STATUS = "7 Issues im Filter · 6 im Graphen (0 Kontext) · 1 ohne Abhängigkeiten · 4 Kanten";
const LARGE_GRAPH_STATUS = "10 Issues im Filter · 10 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 9 Kanten";
const CONTEXT_STATUS = "2 Issues im Filter · 4 im Graphen (2 Kontext) · 0 ohne Abhängigkeiten · 3 Kanten";
const CYCLE_STATUS = "5 Issues im Filter · 5 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 4 Kanten";
const DARK_HIGHLIGHT_STATUS = "5 Issues im Filter · 5 im Graphen (0 Kontext) · 0 ohne Abhängigkeiten · 5 Kanten";

const { runE2eTest } = createE2eSuite();

function buildHighlightFixtures() {
  const i101 = makeRestIssue(101, "Chain Step 1", makeSummary(0, 1));
  const i102 = makeRestIssue(102, "Chain Step 2", makeSummary(1, 1));
  const i103 = makeRestIssue(103, "Chain Step 3", makeSummary(1, 1));
  const i104 = makeRestIssue(104, "Chain Step 4", makeSummary(1, 0));
  const i105 = makeRestIssue(105, "Other A", makeSummary(0, 1));
  const i106 = makeRestIssue(106, "Other B", makeSummary(1, 0));
  const i107 = makeRestIssue(107, "Isolated Node", makeSummary(0, 0));
  return [
    [`${REPO_PREFIX}/issues`, [i101, i102, i103, i104, i105, i106, i107]],
    ...restDepEntries(101, [], [i102]),
    ...restDepEntries(102, [i101], [i103]),
    ...restDepEntries(103, [i102], [i104]),
    ...restDepEntries(104, [i103], []),
    ...restDepEntries(105, [], [i106]),
    ...restDepEntries(106, [i105], [])
  ];
}

function outgoingForBranch(child, nextNode) {
  return child.number === 204 ? [nextNode] : [];
}

function buildLargeGraphFixtures() {
  const root = makeRestIssue(201, "Wide Root", makeSummary(0, 6));
  const children = [202, 203, 204, 205, 206, 207].map((num) =>
    makeRestIssue(num, `Branch ${num}`, makeSummary(1, num === 204 ? 1 : 0))
  );
  const c204 = children[2];
  const i208 = makeRestIssue(208, "Layer 3", makeSummary(1, 1));
  const i209 = makeRestIssue(209, "Layer 4", makeSummary(1, 1));
  const i210 = makeRestIssue(210, "Layer 5", makeSummary(1, 0));
  const entries = [
    [`${REPO_PREFIX}/issues`, [root, ...children, i208, i209, i210]],
    ...restDepEntries(201, [], children),
    ...restDepEntries(208, [c204], [i209]),
    ...restDepEntries(209, [i208], [i210]),
    ...restDepEntries(210, [i209], [])
  ];
  for (const child of children) {
    entries.push(...restDepEntries(child.number, [root], outgoingForBranch(child, i208)));
  }
  return entries;
}

function buildContextFixtures() {
  const closedBlocker = makeRestIssue(29, "Closed Foundation", null, { state: "closed" });
  const extTarget = makeExternalRestIssue(EXT_OWNER, EXT_REPO, 77, "External Library Task", { state: "open" });
  const i30 = makeRestIssue(30, "Filtered Main", makeSummary(1, 2));
  const i31 = makeRestIssue(31, "Filtered Dependent", makeSummary(1, 0));
  return [
    [`${REPO_PREFIX}/issues`, [i30, i31]],
    ...restDepEntries(30, [closedBlocker], [i31, extTarget]),
    ...restDepEntries(31, [i30], [])
  ];
}

function buildCycleFixtures() {
  const i301 = makeRestIssue(301, "Cycle A", makeSummary(1, 1));
  const i302 = makeRestIssue(302, "Cycle B", makeSummary(1, 1));
  const i303 = makeRestIssue(303, "Cycle C", makeSummary(1, 1));
  const i304 = makeRestIssue(304, "Unrelated A", makeSummary(0, 1));
  const i305 = makeRestIssue(305, "Unrelated B", makeSummary(1, 0));
  return [
    [`${REPO_PREFIX}/issues`, [i301, i302, i303, i304, i305]],
    ...restDepEntries(301, [i303], [i302]),
    ...restDepEntries(302, [i301], [i303]),
    ...restDepEntries(303, [i302], [i301]),
    ...restDepEntries(304, [], [i305]),
    ...restDepEntries(305, [i304], [])
  ];
}

function buildDarkThemeHighlightFixtures() {
  const i400 = makeRestIssue(400, "Dark Blocker", makeSummary(0, 1));
  const i401 = makeRestIssue(401, "Dark Cycle Hub", makeSummary(2, 2));
  const i402 = makeRestIssue(402, "Dark Cycle B", makeSummary(1, 1));
  const i403 = makeRestIssue(403, "Dark Cycle C", makeSummary(1, 1));
  const i404 = makeRestIssue(404, "Dark Dependent", makeSummary(1, 0));
  return [
    [`${REPO_PREFIX}/issues`, [i400, i401, i402, i403, i404]],
    ...restDepEntries(400, [], [i401]),
    ...restDepEntries(401, [i400, i403], [i402, i404]),
    ...restDepEntries(402, [i401], [i403]),
    ...restDepEntries(403, [i402], [i401]),
    ...restDepEntries(404, [i401], [])
  ];
}

function hasAnyHighlightClass(classes) {
  return classes.some((cls) => HL_CLASSES.includes(cls));
}

async function assertCardHighlight(page, number, cls, opacity, borderColor) {
  const id = nodeId(number);
  await waitForComputedStyle(cardLocator(page, id), "opacity", opacity);
  const details = await readCardDetails(page, id);
  assert.ok(details.classes.includes(cls), `Expected ${id} to have class ${cls}, got ${details.classes.join(",")}`);
  if (borderColor) {
    await waitForComputedStyle(cardLocator(page, id), "borderTopColor", borderColor);
  }
  return details;
}

async function assertEdgeHighlight(page, from, to, cls, marker, opacity, stroke) {
  const key = edgeKey(from, to);
  await waitForComputedStyle(edgeLocator(page, key), "opacity", opacity);
  const style = await readEdgeStyle(page, key);
  assert.ok(style.classes.includes(cls), `Expected ${key} to have class ${cls}, got ${style.classes.join(",")}`);
  assert.equal(style.markerEnd, marker);
  if (stroke) {
    await waitForComputedStyle(edgeLocator(page, key), "stroke", stroke);
    assert.equal(await edgeLocator(page, key).evaluate((el) => getComputedStyle(el).strokeWidth), "2.75px");
  }
}

async function assertClearedNodes(page, nodeNumbers) {
  for (const num of nodeNumbers) {
    const details = await readCardDetails(page, nodeId(num));
    assert.equal(hasAnyHighlightClass(details.classes), false, `Stale highlight on #${num}`);
  }
}

async function assertClearedEdges(page, edgePairs) {
  for (const [from, to] of edgePairs) {
    const style = await readEdgeStyle(page, edgeKey(from, to));
    assert.equal(hasAnyHighlightClass(style.classes), false, `Stale highlight on edge #${from}->#${to}`);
    assert.equal(style.markerEnd, ARROW_DEFAULT);
  }
}

async function assertClearedNodesAndEdges(page, nodeNumbers, edgePairs) {
  const canvas = await readCanvasMetrics(page);
  assert.equal(canvas.isHighlighting, false);
  await assertClearedNodes(page, nodeNumbers);
  await assertClearedEdges(page, edgePairs);
}

async function assertHighlightCleared(page) {
  await waitForComputedStyle(cardLocator(page, nodeId(105)), "opacity", "1");
  await waitForComputedStyle(edgeLocator(page, edgeKey(105, 106)), "opacity", "1");
  await assertClearedNodesAndEdges(
    page,
    [101, 102, 103, 104, 105, 106],
    [[101, 102], [102, 103], [103, 104], [105, 106]]
  );
}

async function assertMarkerFills(page, colors) {
  await waitForComputedStyle(shadowLocator(page, "#gh-dep-arrow-in path"), "fill", colors.in);
  await waitForComputedStyle(shadowLocator(page, "#gh-dep-arrow-out path"), "fill", colors.out);
  await waitForComputedStyle(shadowLocator(page, "#gh-dep-arrow-both path"), "fill", colors.both);
}

async function wheelWithModifier(page, modifier, x, y, deltaY) {
  await page.mouse.move(x, y);
  await page.keyboard.down(modifier);
  try {
    await page.mouse.wheel(0, deltaY);
  } finally {
    await page.keyboard.up(modifier);
  }
}

function assertScrollClose(actual, expected, label) {
  assert.ok(
    Math.abs(actual.scrollLeft - expected.scrollLeft) <= 1,
    `${label} scrollLeft expected ${expected.scrollLeft} (±1), got ${actual.scrollLeft}`
  );
  assert.ok(
    Math.abs(actual.scrollTop - expected.scrollTop) <= 1,
    `${label} scrollTop expected ${expected.scrollTop} (±1), got ${actual.scrollTop}`
  );
}

async function assertCycleHighlightState(page) {
  const canvas = await readCanvasMetrics(page);
  assert.equal(canvas.isHighlighting, true);
  const active = await assertCardHighlight(page, 301, "hl-active", "1", COLOR_ACTIVE);
  assert.equal(active.borderTopWidth, "2px");
  await assertCardHighlight(page, 302, "hl-both", "1", COLOR_BOTH);
  await assertCardHighlight(page, 303, "hl-both", "1", COLOR_BOTH);
  await assertCardHighlight(page, 304, "hl-dim", "0.28");
  await assertCardHighlight(page, 305, "hl-dim", "0.28");
  await assertEdgeHighlight(page, 301, 302, "hl-out", ARROW_OUT, "1", COLOR_OUT);
  await assertEdgeHighlight(page, 302, 303, "hl-both", ARROW_BOTH, "1", COLOR_BOTH);
  await assertEdgeHighlight(page, 303, 301, "hl-in", ARROW_IN, "1", COLOR_IN);
  await assertEdgeHighlight(page, 304, 305, "hl-dim", ARROW_DEFAULT, "0.16");
}

async function assertThemeHighlightState(page, colors) {
  const canvas = await readCanvasMetrics(page);
  assert.equal(canvas.isHighlighting, true);
  const active = await assertCardHighlight(page, 401, "hl-active", "1", colors.active);
  assert.equal(active.borderTopWidth, "2px");
  await assertCardHighlight(page, 400, "hl-in", "1", colors.in);
  await assertCardHighlight(page, 404, "hl-out", "1", colors.out);
  await assertCardHighlight(page, 402, "hl-both", "1", colors.both);
  await assertCardHighlight(page, 403, "hl-both", "1", colors.both);
  await assertEdgeHighlight(page, 400, 401, "hl-in", ARROW_IN, "1", colors.in);
  await assertEdgeHighlight(page, 403, 401, "hl-in", ARROW_IN, "1", colors.in);
  await assertEdgeHighlight(page, 401, 404, "hl-out", ARROW_OUT, "1", colors.out);
  await assertEdgeHighlight(page, 401, 402, "hl-out", ARROW_OUT, "1", colors.out);
  await assertEdgeHighlight(page, 402, 403, "hl-both", ARROW_BOTH, "1", colors.both);
  await assertMarkerFills(page, colors);
}

async function assertHoverHighlightState(page) {
  const canvas = await readCanvasMetrics(page);
  assert.equal(canvas.isHighlighting, true);
  await assertCardHighlight(page, 101, "hl-in", "1", COLOR_IN);
  const active = await assertCardHighlight(page, 102, "hl-active", "1", COLOR_ACTIVE);
  assert.equal(active.borderTopWidth, "2px");
  await assertCardHighlight(page, 103, "hl-out", "1", COLOR_OUT);
  await assertCardHighlight(page, 104, "hl-out", "1", COLOR_OUT);
  await assertCardHighlight(page, 105, "hl-dim", "0.28");
  await assertCardHighlight(page, 106, "hl-dim", "0.28");
  await assertEdgeHighlight(page, 101, 102, "hl-in", ARROW_IN, "1", COLOR_IN);
  await assertEdgeHighlight(page, 102, 103, "hl-out", ARROW_OUT, "1", COLOR_OUT);
  await assertEdgeHighlight(page, 103, 104, "hl-out", ARROW_OUT, "1", COLOR_OUT);
  await assertEdgeHighlight(page, 105, 106, "hl-dim", ARROW_DEFAULT, "0.16");
}

async function assertFocusHighlightState(page) {
  await assertCardHighlight(page, 101, "hl-in", "1", COLOR_IN);
  await assertCardHighlight(page, 102, "hl-in", "1", COLOR_IN);
  await assertCardHighlight(page, 103, "hl-active", "1", COLOR_ACTIVE);
  await assertCardHighlight(page, 104, "hl-out", "1", COLOR_OUT);
  await assertCardHighlight(page, 105, "hl-dim", "0.28");
  await assertCardHighlight(page, 106, "hl-dim", "0.28");
  await assertEdgeHighlight(page, 101, 102, "hl-in", ARROW_IN, "1", COLOR_IN);
  await assertEdgeHighlight(page, 102, 103, "hl-in", ARROW_IN, "1", COLOR_IN);
  await assertEdgeHighlight(page, 103, 104, "hl-out", ARROW_OUT, "1", COLOR_OUT);
  await assertEdgeHighlight(page, 105, 106, "hl-dim", ARROW_DEFAULT, "0.16");
}

function parseMatrixScale(transformValue) {
  const match = String(transformValue || "").match(/^matrix\(([^,]+),\s*0,\s*0,\s*([^,]+),\s*0,\s*0\)$/);
  assert.ok(match, `Expected 2D scale matrix transform, got "${transformValue}"`);
  return { scaleX: Number.parseFloat(match[1]), scaleY: Number.parseFloat(match[2]) };
}

function assertBoxInsideViewport(label, box, vpBox) {
  assert.ok(box, `Expected bounding box for ${label}`);
  assert.ok(box.x >= vpBox.x - 1, `${label} left ${box.x} < viewport left ${vpBox.x}`);
  assert.ok(box.y >= vpBox.y - 1, `${label} top ${box.y} < viewport top ${vpBox.y}`);
  assert.ok(box.x + box.width <= vpBox.x + vpBox.width + 1, `${label} exceeds viewport right`);
  assert.ok(box.y + box.height <= vpBox.y + vpBox.height + 1, `${label} exceeds viewport bottom`);
}

async function assertAllCardsInsideViewport(page, vpBox) {
  const boxes = await readCardBoxes(page);
  const entries = Object.entries(boxes);
  assert.ok(entries.length > 0, "Expected positioned cards");
  for (const [id, box] of entries) {
    assertBoxInsideViewport(id, box, vpBox);
  }
}

function assertPointInsideBox(label, x, y, box) {
  assert.ok(x > box.x, `${label} x=${x} <= viewport left ${box.x}`);
  assert.ok(x < box.x + box.width, `${label} x=${x} >= viewport right`);
  assert.ok(y > box.y, `${label} y=${y} <= viewport top ${box.y}`);
  assert.ok(y < box.y + box.height, `${label} y=${y} >= viewport bottom`);
}

async function waitForStableUrl(page, expectedUrl) {
  await page.evaluate(() => new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));
  assert.equal(page.url(), expectedUrl);
}

async function assertDashedNeighborCard(page, id, expectedBadge, expectedStateClass, expectedStateText, expectedHref) {
  const details = await readCardDetails(page, id);
  assert.ok(details.classes.includes("context"), `Expected ${id} to have context class`);
  assert.equal(details.borderTopStyle, "dashed");
  assert.equal(details.borderRightStyle, "dashed");
  assert.equal(details.borderBottomStyle, "dashed");
  assert.equal(details.borderLeftStyle, "dashed");
  assert.equal(details.opacity, "0.9");
  assert.equal(details.badgeText, expectedBadge);
  assert.ok(details.stateClasses.includes(expectedStateClass));
  assert.equal(details.stateText, expectedStateText);
  assert.equal(details.nodeIdText, id);
  assert.equal(details.href, expectedHref);
}

async function assertSolidFilteredCard(page, id) {
  const details = await readCardDetails(page, id);
  assert.equal(details.classes.includes("context"), false);
  assert.equal(details.borderTopStyle, "solid");
  assert.equal(details.opacity, "1");
  assert.equal(details.badgeText, "");
}

async function performDragCheck(page, startX, startY, vpBox) {
  const endX = startX - 140;
  const endY = startY - 90;
  assertPointInsideBox("drag start", startX, startY, vpBox);
  assertPointInsideBox("drag end", endX, endY, vpBox);

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 8 });

  const duringDrag = await readViewportMetrics(page);
  assert.equal(duringDrag.panning, true);
  assert.equal(duringDrag.cursor, "grabbing");
  assert.equal(duringDrag.userSelect, "none");
  assert.ok(duringDrag.scrollLeft >= 110, `Expected scrollLeft >= 110, got ${duringDrag.scrollLeft}`);
  assert.ok(duringDrag.scrollTop >= 70, `Expected scrollTop >= 70, got ${duringDrag.scrollTop}`);

  await page.mouse.up();
  const afterDrag = await readViewportMetrics(page);
  assert.equal(afterDrag.panning, false);
  assert.equal(afterDrag.cursor, "grab");
  assert.ok(afterDrag.scrollLeft >= 110);
  assert.ok(afterDrag.scrollTop >= 70);
}

runE2eTest("highlights transitive incoming/outgoing paths on hover and focus with computed styles and clears on Escape", async (harness) => {
  harness.mock.setRestFixtures(buildHighlightFixtures());
  const { page, pageErrors } = await openPanelAndWaitStatus(harness, LIST_URL, HIGHLIGHT_STATUS);

  await shadowLocator(page, "#toggle-isolated").click();
  await shadowLocator(page, "#isolated-section").waitFor({ state: "visible", timeout: 10000 });
  const isolatedCard = shadowLocator(page, "#isolated-grid a.node.static");
  await assertMarkerFills(page, LIGHT_COLORS);

  await cardLocator(page, nodeId(102)).hover();
  await assertHoverHighlightState(page);
  assert.equal(await isolatedCard.evaluate((el) => el.classList.contains("hl-dim")), false);
  assert.equal(await isolatedCard.evaluate((el) => getComputedStyle(el).opacity), "1");

  await shadowLocator(page, "#heading-title").hover();
  await assertHighlightCleared(page);

  await cardLocator(page, nodeId(103)).focus();
  await assertFocusHighlightState(page);

  await page.keyboard.press("Escape");
  await assertHighlightCleared(page);
  const activeElement = await shadowLocator(page, "#panel").evaluate((el) => el.getRootNode().activeElement);
  assert.equal(activeElement, null);
  assertCleanRun(harness, pageErrors);
});

runE2eTest("supports real drag-panning with click suppression (> 5 px) while keeping short clicks active", async (harness) => {
  const targetPath = `/${REPO_SLUG}/issues/204`;
  harness.mock.addHtmlPath(targetPath);
  harness.mock.setRestFixtures(buildLargeGraphFixtures());
  const { page, pageErrors } = await openPanelAndWaitStatus(harness, LIST_URL, LARGE_GRAPH_STATUS);

  const initialVp = await readViewportMetrics(page);
  assert.equal(initialVp.pannable, true);
  assert.equal(initialVp.cursor, "grab");
  assert.equal(initialVp.scrollLeft, 0);
  assert.equal(initialVp.scrollTop, 0);
  assert.ok(initialVp.scrollWidth > initialVp.clientWidth + 150);
  assert.ok(initialVp.scrollHeight > initialVp.clientHeight + 150);

  const card204 = cardLocator(page, nodeId(204));
  assert.equal((await readCardDetails(page, nodeId(204))).draggable, false);
  const dragBox = await card204.boundingBox();
  await performDragCheck(page, dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2, initialVp.box);

  await waitForStableUrl(page, LIST_URL);
  assert.deepEqual(harness.mockState.pageRequests, [`/${REPO_SLUG}/issues`]);

  const clickBox = await card204.boundingBox();
  const cx = clickBox.x + clickBox.width / 2;
  const cy = clickBox.y + clickBox.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 2, cy + 2, { steps: 2 });
  await Promise.all([page.waitForURL(`${GITHUB_ORIGIN}${targetPath}`), page.mouse.up()]);
  assert.equal(page.url(), `${GITHUB_ORIGIN}${targetPath}`);
  assertCleanRun(harness, pageErrors);
});

runE2eTest("fits large graphs into the real Chromium viewport and caps small graphs at 100%", async (harness) => {
  harness.mock.setRestFixtures(buildLargeGraphFixtures());
  const { page, pageErrors } = await openPanelAndWaitStatus(harness, LIST_URL, LARGE_GRAPH_STATUS);

  const beforeFitVp = await readViewportMetrics(page);
  const beforeFitCanvas = await readCanvasMetrics(page);
  assert.equal(await shadowLocator(page, "#zoom-reset").textContent(), "100%");
  assert.ok(beforeFitVp.scrollWidth > beforeFitVp.clientWidth + 150);
  assert.ok(beforeFitVp.scrollHeight > beforeFitVp.clientHeight + 150);

  await shadowLocator(page, "#viewport").evaluate((el) => {
    el.scrollLeft = 180;
    el.scrollTop = 120;
  });

  const expectedScale = computeFitZoom(
    Number.parseFloat(beforeFitCanvas.width),
    Number.parseFloat(beforeFitCanvas.height),
    beforeFitVp.clientWidth,
    beforeFitVp.clientHeight
  );
  assert.ok(expectedScale < 1, `Expected fit scale < 1, got ${expectedScale}`);
  assert.ok(expectedScale >= 0.25, `Expected fit scale >= 0.25, got ${expectedScale}`);

  await shadowLocator(page, "#zoom-fit").click();
  await waitForText(shadowLocator(page, "#zoom-reset"), `${Math.round(expectedScale * 100)}%`);
  const afterFitCanvas = await readCanvasMetrics(page);
  const fitMatrix = parseMatrixScale(afterFitCanvas.computedTransform);
  assert.ok(Math.abs(fitMatrix.scaleX - expectedScale) < 0.005);
  assert.ok(Math.abs(fitMatrix.scaleY - expectedScale) < 0.005);

  const afterFitVp = await readViewportMetrics(page);
  assert.equal(afterFitVp.scrollLeft, 0);
  assert.equal(afterFitVp.scrollTop, 0);
  assert.ok(afterFitVp.scrollWidth <= afterFitVp.clientWidth + 1);
  assert.ok(afterFitVp.scrollHeight <= afterFitVp.clientHeight + 1);
  await assertAllCardsInsideViewport(page, afterFitVp.box);

  await shadowLocator(page, "#zoom-reset").click();
  await waitForText(shadowLocator(page, "#zoom-reset"), "100%");
  assert.equal((await readCanvasMetrics(page)).computedTransform, "matrix(1, 0, 0, 1, 0, 0)");

  harness.mock.clearOverrides();
  await shadowLocator(page, "#reload").click();
  await waitForText(shadowLocator(page, "#status"), "4 Issues im Filter");
  await shadowLocator(page, "#zoom-out").click();
  await waitForText(shadowLocator(page, "#zoom-reset"), "80%");
  await shadowLocator(page, "#zoom-fit").click();
  await waitForText(shadowLocator(page, "#zoom-reset"), "100%");
  assert.equal((await readCanvasMetrics(page)).computedTransform, "matrix(1, 0, 0, 1, 0, 0)");
  await assertAllCardsInsideViewport(page, (await readViewportMetrics(page)).box);
  assertCleanRun(harness, pageErrors);
});

runE2eTest("renders dashed Kontext and Extern neighbor cards with badges, states, links, and connected SVG edges", async (harness) => {
  harness.mock.setRestFixtures(buildContextFixtures());
  const { page, pageErrors } = await openPanelAndWaitStatus(harness, LIST_URL, CONTEXT_STATUS);

  const legendText = await shadowLocator(page, "#legend-text").textContent();
  assert.ok(legendText.includes("gestrichelte Karten sind Kontext-/externe Issues"));

  assertValidEdges(await readEdgeDescriptors(page), [
    edgeKey(29, 30),
    edgeKey(30, 31),
    edgeKey(30, EXT_ID)
  ]);

  const boxes = await readCardBoxes(page);
  assertValidCardBoxes(boxes, [29, 30, 31, EXT_ID]);
  assertVerticalOrder(boxes, [29, 30, 31]);
  assertVerticalOrder(boxes, [30, EXT_ID]);

  await assertDashedNeighborCard(
    page, nodeId(29), "Kontext", "closed", "Geschlossen", `${GITHUB_ORIGIN}/${REPO_SLUG}/issues/29`
  );
  await assertDashedNeighborCard(
    page, EXT_ID, "Extern", "open", "Offen", `${GITHUB_ORIGIN}/${EXT_OWNER}/${EXT_REPO}/issues/77`
  );
  await assertSolidFilteredCard(page, nodeId(30));
  await assertSolidFilteredCard(page, nodeId(31));
  assertAllRestRequests(harness.mockState.apiRequests);
  assertCleanRun(harness, pageErrors);
});

runE2eTest("scrolls on plain wheel without zooming and anchors Ctrl/Cmd+wheel zoom to the cursor point", async (harness) => {
  harness.mock.setRestFixtures(buildLargeGraphFixtures());
  const { page, pageErrors } = await openPanelAndWaitStatus(harness, LIST_URL, LARGE_GRAPH_STATUS);

  const initialVp = await readViewportMetrics(page);
  assert.equal(await shadowLocator(page, "#zoom-reset").textContent(), "100%");
  assert.equal(initialVp.scrollLeft, 0);
  assert.equal(initialVp.scrollTop, 0);
  assert.ok(initialVp.scrollWidth > initialVp.clientWidth + 150);
  assert.ok(initialVp.scrollHeight > initialVp.clientHeight + 150);

  const cursorX = Math.round(initialVp.box.x + 240);
  const cursorY = Math.round(initialVp.box.y + 160);
  assertPointInsideBox("wheel cursor", cursorX, cursorY, initialVp.box);

  await page.mouse.move(cursorX, cursorY);
  await page.mouse.wheel(0, 120);
  await waitForCondition(
    async () => (await readViewportMetrics(page)).scrollTop > 0,
    10000,
    () => "Expected plain wheel event to scroll the viewport vertically"
  );
  assert.equal(await shadowLocator(page, "#zoom-reset").textContent(), "100%");
  assert.equal((await readCanvasMetrics(page)).computedTransform, "matrix(1, 0, 0, 1, 0, 0)");

  await shadowLocator(page, "#viewport").evaluate((el) => {
    el.scrollLeft = 120;
    el.scrollTop = 90;
  });
  const beforeInVp = await readViewportMetrics(page);
  const anchorX = cursorX - beforeInVp.box.x;
  const anchorY = cursorY - beforeInVp.box.y;
  const zoomedInScale = wheelZoom(1, -120);
  const expectedIn = computeAnchoredScroll(1, zoomedInScale, beforeInVp.scrollLeft, beforeInVp.scrollTop, anchorX, anchorY);
  const centerIn = computeAnchoredScroll(
    1,
    zoomedInScale,
    beforeInVp.scrollLeft,
    beforeInVp.scrollTop,
    beforeInVp.clientWidth / 2,
    beforeInVp.clientHeight / 2
  );
  assert.ok(Math.abs(expectedIn.scrollLeft - centerIn.scrollLeft) >= 10);

  await wheelWithModifier(page, "Control", cursorX, cursorY, -120);
  await waitForText(shadowLocator(page, "#zoom-reset"), formatZoomPercent(zoomedInScale));
  const inMatrix = parseMatrixScale((await readCanvasMetrics(page)).computedTransform);
  assert.ok(Math.abs(inMatrix.scaleX - zoomedInScale) < 0.005);
  assert.ok(Math.abs(inMatrix.scaleY - zoomedInScale) < 0.005);

  const afterInVp = await readViewportMetrics(page);
  assertScrollClose(afterInVp, expectedIn, "Ctrl+wheel zoom in");
  assert.ok(afterInVp.scrollLeft > beforeInVp.scrollLeft);
  assert.ok(afterInVp.scrollTop > beforeInVp.scrollTop);

  const zoomedOutScale = wheelZoom(zoomedInScale, 120);
  const expectedOut = computeAnchoredScroll(
    zoomedInScale,
    zoomedOutScale,
    afterInVp.scrollLeft,
    afterInVp.scrollTop,
    cursorX - afterInVp.box.x,
    cursorY - afterInVp.box.y
  );
  await wheelWithModifier(page, "Meta", cursorX, cursorY, 120);
  await waitForText(shadowLocator(page, "#zoom-reset"), formatZoomPercent(zoomedOutScale));
  assert.equal((await readCanvasMetrics(page)).computedTransform, "matrix(1, 0, 0, 1, 0, 0)");

  const afterOutVp = await readViewportMetrics(page);
  assertScrollClose(afterOutVp, expectedOut, "Meta+wheel zoom out");
  assert.ok(afterOutVp.scrollLeft < afterInVp.scrollLeft);
  assert.ok(afterOutVp.scrollTop < afterInVp.scrollTop);
  assert.equal(await page.evaluate(() => window.visualViewport.scale), 1);
  assertCleanRun(harness, pageErrors);
});

runE2eTest("highlights 3-cycle members and cycle edge with hl-both, #gh-dep-arrow-both, and --hl-both on hover and focus", async (harness) => {
  harness.mock.setRestFixtures(buildCycleFixtures());
  const { page, pageErrors } = await openPanelAndWaitStatus(harness, LIST_URL, CYCLE_STATUS);
  const cycleNodes = [301, 302, 303, 304, 305];
  const cycleEdges = [[301, 302], [302, 303], [303, 301], [304, 305]];

  await assertMarkerFills(page, LIGHT_COLORS);

  await cardLocator(page, nodeId(301)).hover();
  await assertCycleHighlightState(page);

  await shadowLocator(page, "#heading-title").hover();
  await waitForComputedStyle(cardLocator(page, nodeId(304)), "opacity", "1");
  await waitForComputedStyle(edgeLocator(page, edgeKey(304, 305)), "opacity", "1");
  await assertClearedNodesAndEdges(page, cycleNodes, cycleEdges);

  await cardLocator(page, nodeId(301)).focus();
  await assertCycleHighlightState(page);

  await page.keyboard.press("Escape");
  await waitForComputedStyle(cardLocator(page, nodeId(304)), "opacity", "1");
  await waitForComputedStyle(edgeLocator(page, edgeKey(304, 305)), "opacity", "1");
  await assertClearedNodesAndEdges(page, cycleNodes, cycleEdges);
  const activeElement = await shadowLocator(page, "#panel").evaluate((el) => el.getRootNode().activeElement);
  assert.equal(activeElement, null);
  assertCleanRun(harness, pageErrors);
});

runE2eTest("updates active, incoming, outgoing, and cycle highlight colors after switching to dark theme", async (harness) => {
  harness.mock.setRestFixtures(buildDarkThemeHighlightFixtures());
  const { page, pageErrors } = await openPanelAndWaitStatus(harness, LIST_URL, DARK_HIGHLIGHT_STATUS);
  const panel = shadowLocator(page, "#panel");
  const darkNodes = [400, 401, 402, 403, 404];
  const darkEdges = [[400, 401], [401, 402], [402, 403], [403, 401], [401, 404]];

  assert.equal(await panel.getAttribute("data-theme"), "light");
  await cardLocator(page, nodeId(401)).focus();
  await assertThemeHighlightState(page, LIGHT_COLORS);

  await setColorMode(page, "dark");
  await waitForAttribute(panel, "data-theme", "dark");
  await waitForBackgroundColor(panel, DARK_BG);
  await assertThemeHighlightState(page, DARK_COLORS);

  await page.keyboard.press("Escape");
  await waitForCondition(
    async () => !(await readCardDetails(page, nodeId(401))).classes.includes("hl-active"),
    10000,
    () => "Expected Escape to clear active highlight on #401"
  );
  await assertClearedNodesAndEdges(page, darkNodes, darkEdges);
  assertCleanRun(harness, pageErrors);
});
