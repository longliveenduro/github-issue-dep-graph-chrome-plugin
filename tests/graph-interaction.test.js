const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MIN_ZOOM,
  MAX_ZOOM,
  DEFAULT_ZOOM,
  clampZoom,
  formatZoomPercent,
  stepZoom,
  wheelZoom,
  computeFitZoom,
  computeAnchoredScroll,
  edgeKey,
  computePathHighlight,
  resolveThemeMode
} = require("../lib/graph-interaction.js");

function makeSimpleNodes(ids) {
  return ids.map((id) => ({ id }));
}

test("clampZoom and formatZoomPercent enforce bounds, rounding, and fallback", () => {
  assert.equal(clampZoom(NaN), DEFAULT_ZOOM);
  assert.equal(clampZoom(Infinity), DEFAULT_ZOOM);
  assert.equal(clampZoom(0.05), MIN_ZOOM);
  assert.equal(clampZoom(5), MAX_ZOOM);
  assert.equal(clampZoom(0.66667), 0.667);

  assert.equal(formatZoomPercent(1), "100%");
  assert.equal(formatZoomPercent(0.624), "62%");
  assert.equal(formatZoomPercent(0.01), "25%");
  assert.equal(formatZoomPercent(4), "200%");
});

test("stepZoom moves cleanly across presets from default, intermediate, and boundary values", () => {
  assert.equal(stepZoom(1, 1), 1.25);
  assert.equal(stepZoom(1, -1), 0.8);
  assert.equal(stepZoom(1, 0), 1);

  assert.equal(stepZoom(0.62, 1), 0.65);
  assert.equal(stepZoom(0.62, -1), 0.5);

  assert.equal(stepZoom(MAX_ZOOM, 1), MAX_ZOOM);
  assert.equal(stepZoom(MIN_ZOOM, -1), MIN_ZOOM);
});

test("wheelZoom zooms in on negative deltaY, out on positive, ignores zero/invalid, and clamps", () => {
  assert.ok(wheelZoom(1, -100) > 1);
  assert.ok(wheelZoom(1, 100) < 1);
  assert.equal(wheelZoom(1, 0), 1);
  assert.equal(wheelZoom(1, NaN), 1);
  assert.equal(wheelZoom(MAX_ZOOM, -100), MAX_ZOOM);
  assert.equal(wheelZoom(MIN_ZOOM, 100), MIN_ZOOM);
});

test("computeFitZoom handles wide, tall, small, ultra-large, and zero-sized viewports", () => {
  assert.equal(computeFitZoom(2000, 400, 1032, 600), 0.5);
  assert.equal(computeFitZoom(400, 2000, 800, 1032), 0.5);
  assert.equal(computeFitZoom(200, 150, 900, 600), DEFAULT_ZOOM);
  assert.equal(computeFitZoom(10000, 10000, 500, 500), MIN_ZOOM);
  assert.equal(computeFitZoom(1000, 1000, 0, 500), DEFAULT_ZOOM);
  assert.equal(computeFitZoom(0, 500, 800, 600), DEFAULT_ZOOM);
  assert.equal(computeFitZoom(1000, 500, NaN, 600), DEFAULT_ZOOM);
});

test("computeAnchoredScroll keeps graph point fixed under anchor and clamps negatives", () => {
  assert.deepEqual(
    computeAnchoredScroll(1, 2, 100, 50, 200, 100),
    { scrollLeft: 400, scrollTop: 200 }
  );
  assert.deepEqual(
    computeAnchoredScroll(2, 0.5, 10, 10, 400, 300),
    { scrollLeft: 0, scrollTop: 0 }
  );
  assert.deepEqual(
    computeAnchoredScroll(0, 1, -10, 25, 100, 100),
    { scrollLeft: 0, scrollTop: 25 }
  );
});

test("computePathHighlight traces full transitive upstream and downstream chains", () => {
  const nodes = makeSimpleNodes(["n1", "n2", "n3", "n4"]);
  const edges = [
    { from: "n1", to: "n2" },
    { from: "n2", to: "n3" },
    { from: "n3", to: "n4" }
  ];

  const hl2 = computePathHighlight("n2", nodes, edges);
  assert.equal(hl2.incomingCount, 1);
  assert.equal(hl2.outgoingCount, 2);
  assert.equal(hl2.nodeStates.get("n1"), "in");
  assert.equal(hl2.nodeStates.get("n2"), "active");
  assert.equal(hl2.nodeStates.get("n3"), "out");
  assert.equal(hl2.nodeStates.get("n4"), "out");
  assert.equal(hl2.edgeStates.get(edgeKey(edges[0])), "in");
  assert.equal(hl2.edgeStates.get(edgeKey(edges[1])), "out");
  assert.equal(hl2.edgeStates.get(edgeKey(edges[2])), "out");

  const hl3 = computePathHighlight("n3", nodes, edges);
  assert.equal(hl3.incomingCount, 2);
  assert.equal(hl3.outgoingCount, 1);
  assert.equal(hl3.nodeStates.get("n1"), "in");
  assert.equal(hl3.nodeStates.get("n2"), "in");
  assert.equal(hl3.nodeStates.get("n3"), "active");
  assert.equal(hl3.nodeStates.get("n4"), "out");
});

test("computePathHighlight dims bypass edges and disconnected components in diamond graphs", () => {
  const nodes = makeSimpleNodes(["A", "B", "C", "X", "Y"]);
  const edges = [
    { from: "A", to: "B" },
    { from: "B", to: "C" },
    { from: "A", to: "C" },
    { from: "A", to: "X" },
    { from: "Y", to: "Y" }
  ];

  const hl = computePathHighlight("B", nodes, edges);
  assert.equal(hl.nodeStates.get("A"), "in");
  assert.equal(hl.nodeStates.get("B"), "active");
  assert.equal(hl.nodeStates.get("C"), "out");
  assert.equal(hl.nodeStates.get("X"), "dim");
  assert.equal(hl.nodeStates.get("Y"), "dim");

  assert.equal(hl.edgeStates.get("A->B"), "in");
  assert.equal(hl.edgeStates.get("B->C"), "out");
  assert.equal(hl.edgeStates.get("A->C"), "dim");
  assert.equal(hl.edgeStates.get("A->X"), "dim");
  assert.equal(hl.edgeStates.get("Y->Y"), "dim");
});

test("computePathHighlight terminates on cycles and marks bidirectional members as both", () => {
  const nodes = makeSimpleNodes(["c1", "c2", "c3", "z"]);
  const edges = [
    { from: "c1", to: "c2" },
    { from: "c2", to: "c3" },
    { from: "c3", to: "c1" }
  ];

  const hl = computePathHighlight("c1", nodes, edges);
  assert.equal(hl.incomingCount, 2);
  assert.equal(hl.outgoingCount, 2);
  assert.equal(hl.nodeStates.get("c1"), "active");
  assert.equal(hl.nodeStates.get("c2"), "both");
  assert.equal(hl.nodeStates.get("c3"), "both");
  assert.equal(hl.nodeStates.get("z"), "dim");
  assert.equal(hl.edgeStates.get("c1->c2"), "out");
  assert.equal(hl.edgeStates.get("c2->c3"), "both");
  assert.equal(hl.edgeStates.get("c3->c1"), "in");
});

test("computePathHighlight ignores missing active node and resolveThemeMode normalizes modes", () => {
  const nodes = makeSimpleNodes(["n1"]);
  assert.equal(computePathHighlight("", nodes, []), null);
  assert.equal(computePathHighlight("unknown", nodes, []), null);

  assert.equal(resolveThemeMode("dark"), "dark");
  assert.equal(resolveThemeMode(" LIGHT "), "light");
  assert.equal(resolveThemeMode("auto"), "auto");
  assert.equal(resolveThemeMode("sepia"), "auto");
  assert.equal(resolveThemeMode(null), "auto");
  assert.equal(resolveThemeMode(undefined), "auto");
});

test("covers padding, invalid dimension/scroll inputs, unknown edges, and null graph inputs", () => {
  assert.equal(computeFitZoom(1000, 500, 500, 500, 0), 0.5);
  assert.equal(computeFitZoom(1000, 500, 564, 500, 32), 0.5);
  assert.equal(computeFitZoom(1000, 500, 532, 500, -10), 0.5);
  assert.equal(computeFitZoom(1000, 0, 800, 600), DEFAULT_ZOOM);
  assert.equal(computeFitZoom(1000, 500, 800, 0), DEFAULT_ZOOM);

  assert.deepEqual(
    computeAnchoredScroll(1, 0, -5, NaN, NaN, undefined),
    { scrollLeft: 0, scrollTop: 0 }
  );
  assert.deepEqual(
    computeAnchoredScroll(1, 2, NaN, undefined, NaN, undefined),
    { scrollLeft: 0, scrollTop: 0 }
  );

  const nodes = makeSimpleNodes(["a", "b"]);
  const hl = computePathHighlight("a", nodes, [
    { from: "a", to: "b" },
    { from: "a", to: "missing" },
    { from: "missing", to: "b" }
  ]);
  assert.equal(hl.edgeStates.size, 1);
  assert.equal(hl.edgeStates.get("a->b"), "out");

  assert.equal(computePathHighlight("a", null, null), null);
  const noEdges = computePathHighlight("a", nodes, null);
  assert.equal(noEdges.edgeStates.size, 0);
  assert.equal(noEdges.incomingCount, 0);
  assert.equal(noEdges.outgoingCount, 0);
});
