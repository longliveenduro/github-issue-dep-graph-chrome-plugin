const test = require("node:test");
const assert = require("node:assert/strict");
const {
  layoutDetailGraph,
  findComponents,
  assignTopologicalLayers,
  orderLayers,
  layoutListGraph,
  edgePath
} = require("../lib/graph-layout.js");

function node(number, depth, owner, repo) {
  const o = owner || "o";
  const r = repo || "r";
  return { id: `${o}/${r}#${number}`, owner: o, repo: r, number, depth: depth || 0 };
}

test("layoutDetailGraph centers nodes by depth rows", () => {
  const nodes = [node(1, -1), node(2, 0), node(3, 1), node(4, 1)];
  const layout = layoutDetailGraph(nodes);
  assert.equal(layout.positions.size, 4);
  assert.ok(layout.positions.get("o/r#1").y < layout.positions.get("o/r#2").y);
  assert.ok(layout.positions.get("o/r#2").y < layout.positions.get("o/r#3").y);
  assert.equal(layout.positions.get("o/r#3").y, layout.positions.get("o/r#4").y);
  assert.ok(layout.positions.get("o/r#3").x < layout.positions.get("o/r#4").x);
});

test("findComponents splits disconnected subgraphs and sorts by size then min number", () => {
  const nodes = [node(10), node(11), node(1), node(2), node(3)];
  const edges = [
    { from: "o/r#10", to: "o/r#11" },
    { from: "o/r#1", to: "o/r#2" },
    { from: "o/r#2", to: "o/r#3" }
  ];
  const components = findComponents(nodes, edges);
  assert.equal(components.length, 2);
  assert.equal(components[0].nodes.length, 3);
  assert.equal(components[1].nodes.length, 2);
});

test("assignTopologicalLayers computes longest path in diamond graph", () => {
  const nodes = [node(1), node(2), node(3), node(4)];
  const edges = [
    { from: "o/r#1", to: "o/r#2" },
    { from: "o/r#2", to: "o/r#3" },
    { from: "o/r#1", to: "o/r#4" },
    { from: "o/r#3", to: "o/r#4" }
  ];
  const layers = assignTopologicalLayers(nodes, edges);
  assert.equal(layers.get("o/r#1"), 0);
  assert.equal(layers.get("o/r#2"), 1);
  assert.equal(layers.get("o/r#3"), 2);
  assert.equal(layers.get("o/r#4"), 3);
});

test("assignTopologicalLayers terminates deterministically on cycles without dropping nodes", () => {
  const nodes = [node(1), node(2), node(3)];
  const edges = [
    { from: "o/r#1", to: "o/r#2" },
    { from: "o/r#2", to: "o/r#3" },
    { from: "o/r#3", to: "o/r#1" }
  ];
  const layers = assignTopologicalLayers(nodes, edges);
  assert.equal(layers.size, 3);
  for (const item of nodes) {
    assert.ok(Number.isFinite(layers.get(item.id)));
  }
});

test("layoutListGraph wraps wide component blocks into multiple rows", () => {
  const nodes = [node(1), node(2), node(3), node(4), node(5), node(6)];
  const edges = [
    { from: "o/r#1", to: "o/r#2" },
    { from: "o/r#3", to: "o/r#4" },
    { from: "o/r#5", to: "o/r#6" }
  ];
  const layout = layoutListGraph(nodes, edges, { maxRowWidth: 500 });
  assert.equal(layout.positions.size, 6);
  const ys = new Set([
    layout.positions.get("o/r#1").y,
    layout.positions.get("o/r#3").y,
    layout.positions.get("o/r#5").y
  ]);
  assert.ok(ys.size >= 2);
});

test("edgePath generates distinct SVG paths for downward, same-row, and upward edges", () => {
  const downward = edgePath({ x: 0, y: 0 }, { x: 0, y: 200 });
  const sameRow = edgePath({ x: 0, y: 100 }, { x: 250, y: 100 });
  const upward = edgePath({ x: 0, y: 200 }, { x: 0, y: 0 });
  assert.match(downward, /^M .+ C /);
  assert.match(sameRow, /^M .+ Q /);
  assert.match(upward, /^M .+ C /);
  assert.notEqual(downward, upward);
});

test("covers empty graphs, NaN depth, component tie-breaks, cycle degrees, and barycenter ordering", () => {
  const emptyDetail = layoutDetailGraph([]);
  assert.equal(emptyDetail.positions.size, 0);
  assert.ok(emptyDetail.width > 0 && emptyDetail.height > 0);

  const nanDepth = layoutDetailGraph([node(1, NaN), node(2, 0)]);
  assert.equal(nanDepth.positions.get("o/r#1").y, nanDepth.positions.get("o/r#2").y);

  const emptyList = layoutListGraph([], []);
  assert.equal(emptyList.positions.size, 0);
  assert.ok(emptyList.width > 0 && emptyList.height > 0);

  const equalComps = findComponents(
    [node(5), node(6), node(1), node(2)],
    [
      { from: "o/r#5", to: "o/r#6" },
      { from: "o/r#1", to: "o/r#2" },
      { from: "o/r#1", to: "o/r#999" }
    ]
  );
  assert.equal(equalComps.length, 2);
  assert.equal(equalComps[0].nodes[0].number, 1);

  const cycleNodes = [node(1, 0, "b", "r"), node(2, 0, "a", "x"), node(3, 0, "a", "y")];
  const cycleLayers = assignTopologicalLayers(cycleNodes, [
    { from: "b/r#1", to: "a/x#2" },
    { from: "a/x#2", to: "a/y#3" },
    { from: "a/y#3", to: "b/r#1" },
    { from: "b/r#1", to: "a/y#3" }
  ]);
  assert.equal(cycleLayers.size, 3);

  const orderNodes = [node(10), node(20), node(30), node(40), node(50)];
  const orderEdges = [
    { from: "o/r#10", to: "o/r#40" },
    { from: "o/r#20", to: "o/r#30" }
  ];
  const layers = new Map([
    ["o/r#10", 0],
    ["o/r#20", 0],
    ["o/r#30", 1],
    ["o/r#40", 1],
    ["o/r#50", 1]
  ]);
  const ordered = orderLayers(orderNodes, orderEdges, layers);
  assert.deepEqual(
    ordered.get(1).map((item) => item.number),
    [40, 30, 50]
  );

  const tieLayers = new Map([["o/r#1", 0], ["o/r#2", 1], ["o/r#3", 1]]);
  const tieOrdered = orderLayers(
    [node(1), node(3), node(2)],
    [{ from: "o/r#1", to: "o/r#2" }, { from: "o/r#1", to: "o/r#3" }],
    tieLayers
  );
  assert.deepEqual(tieOrdered.get(1).map((item) => item.number), [2, 3]);

  const sameRowLeft = edgePath({ x: 250, y: 100 }, { x: 0, y: 100 });
  assert.match(sameRowLeft, /^M 250 .+ Q .+ 196 /);
});
