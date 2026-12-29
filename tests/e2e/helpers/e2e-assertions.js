"use strict";

const assert = require("node:assert/strict");
const { API_ORIGIN, TEST_TOKEN, nodeId, edgeKey } = require("./e2e-fixtures");
const { readCardDetails, waitForText } = require("./extension-harness");

const ERROR_COLOR_RGB = "rgb(207, 34, 46)";

function extractPageErrors(source) {
  return Array.isArray(source) ? source : source.pageErrors;
}

function assertCleanRun(harness, ...errorSources) {
  assert.deepEqual(harness.mockState.unexpectedRequests, []);
  assert.deepEqual(errorSources.flatMap(extractPageErrors), []);
}

function assertValidCardBox(box, label) {
  assert.ok(box, `Expected bounding box for ${label}`);
  assert.ok(box.width >= 180, `Expected ${label} width >= 180, got ${box.width}`);
  assert.ok(box.height >= 90, `Expected ${label} height >= 90, got ${box.height}`);
}

function assertValidCardBoxes(boxes, refs) {
  for (const ref of refs) {
    const id = nodeId(ref);
    assertValidCardBox(boxes[id], id);
  }
}

function extractEdgeKey(edge) {
  return edge.key;
}

function assertValidEdgePath(edge) {
  assert.ok(edge.d, `Missing path data for ${edge.key}`);
  assert.ok(edge.d.startsWith("M "), `Invalid path data for ${edge.key}: ${edge.d}`);
}

function assertValidEdges(edgeInfo, expectedKeys) {
  assert.ok(edgeInfo.svgBox, "Expected SVG edges bounding box");
  assert.ok(edgeInfo.svgBox.width > 0);
  assert.ok(edgeInfo.svgBox.height > 0);
  const actualKeys = edgeInfo.edges.map(extractEdgeKey).sort();
  assert.deepEqual(actualKeys, expectedKeys.slice().sort());
  for (const edge of edgeInfo.edges) assertValidEdgePath(edge);
}

function assertVerticalOrder(boxes, orderedRefs) {
  for (let i = 1; i < orderedRefs.length; i += 1) {
    const prevId = nodeId(orderedRefs[i - 1]);
    const currId = nodeId(orderedRefs[i]);
    assert.ok(boxes[prevId].y < boxes[currId].y, `Expected ${prevId} above ${currId}`);
  }
}

function assertValidDetailGraph(boxes, edgeInfo) {
  assertValidEdges(edgeInfo, [edgeKey(5, 10), edgeKey(10, 12)]);
  assert.equal(boxes[nodeId(10)].isRoot, true);
  assertVerticalOrder(boxes, [5, 10, 12]);
}

function assertValidListGraph(boxes, edgeInfo) {
  assertValidEdges(edgeInfo, [edgeKey(20, 21)]);
  assertVerticalOrder(boxes, [20, 21]);
}

async function assertNonContextCards(page, refs) {
  for (const ref of refs) {
    const id = nodeId(ref);
    const details = await readCardDetails(page, id);
    assert.equal(details.classes.includes("context"), false, `Expected ${id} to be in filter`);
  }
}

function assertNoTruncation(statusText) {
  assert.equal(statusText.includes("Darstellung gekürzt"), false);
}

function assertAllGraphqlWithToken(reqs, token) {
  const expectedAuth = `Bearer ${token || TEST_TOKEN}`;
  assert.ok(reqs.length > 0, "Expected mocked GraphQL requests");
  for (const req of reqs) {
    assert.equal(req.url, `${API_ORIGIN}/graphql`);
    assert.equal(req.authorization, expectedAuth);
  }
}

function assertRestAuth(req, expectedAuth) {
  if (expectedAuth !== undefined) assert.equal(req.authorization, expectedAuth);
}

async function assertErrorStatus(locator, expectedText) {
  await waitForText(locator, expectedText);
  assert.equal(await locator.getAttribute("class"), "status error");
  assert.equal(await locator.getAttribute("title"), "");
  const color = await locator.evaluate((el) => getComputedStyle(el).color);
  assert.equal(color, ERROR_COLOR_RGB);
}

function assertAllRestRequests(reqs, expectedAuth) {
  assert.ok(reqs.length > 0, "Expected mocked REST requests");
  for (const req of reqs) {
    assert.ok(req.url.startsWith(`${API_ORIGIN}/repos/`), `Unexpected API URL: ${req.url}`);
    assertRestAuth(req, expectedAuth);
  }
}

module.exports = {
  ERROR_COLOR_RGB,
  assertCleanRun,
  assertValidCardBox,
  assertValidCardBoxes,
  assertValidEdges,
  assertVerticalOrder,
  assertValidDetailGraph,
  assertValidListGraph,
  assertNonContextCards,
  assertNoTruncation,
  assertErrorStatus,
  assertAllGraphqlWithToken,
  assertAllRestRequests
};
