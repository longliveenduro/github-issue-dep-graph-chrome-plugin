((globalScope) => {
  const DEFAULT_METRICS = {
    cardWidth: 196,
    cardHeight: 102,
    horizontalGap: 34,
    verticalGap: 76,
    componentGap: 64,
    rowGap: 72,
    padding: 22,
    minWidth: 660,
    minHeight: 260,
    maxRowWidth: 1040
  };

  function resolveMetrics(overrides) {
    return Object.assign({}, DEFAULT_METRICS, overrides || {});
  }

  function compareNodes(a, b) {
    if (a.owner !== b.owner) return a.owner < b.owner ? -1 : 1;
    if (a.repo !== b.repo) return a.repo < b.repo ? -1 : 1;
    return a.number - b.number;
  }

  function groupDetailLevels(nodes) {
    const levels = new Map();
    let minDepth = 0;
    let maxDepth = 0;

    for (const node of nodes) {
      const depth = Number.isFinite(node.depth) ? node.depth : 0;
      minDepth = Math.min(minDepth, depth);
      maxDepth = Math.max(maxDepth, depth);
      if (!levels.has(depth)) levels.set(depth, []);
      levels.get(depth).push(node);
    }
    for (const values of levels.values()) values.sort((a, b) => a.number - b.number);
    return { levels, minDepth, maxDepth };
  }

  function layoutDetailGraph(nodes, metricsOverrides) {
    const m = resolveMetrics(metricsOverrides);
    const { levels, minDepth, maxDepth } = groupDetailLevels(nodes);

    const counts = Array.from(levels.values()).map((items) => items.length);
    const maxCount = counts.length > 0 ? Math.max(...counts) : 1;
    const levelCount = maxDepth - minDepth + 1;
    const width = Math.max(m.minWidth, m.padding * 2 + maxCount * (m.cardWidth + m.horizontalGap));
    const height = Math.max(m.minHeight, m.padding * 2 + levelCount * (m.cardHeight + m.verticalGap));
    const positions = new Map();

    for (const [depth, items] of levels.entries()) {
      const rowWidth = items.length * m.cardWidth + (items.length - 1) * m.horizontalGap;
      const startX = Math.max(m.padding, (width - rowWidth) / 2);
      const y = m.padding + (depth - minDepth) * (m.cardHeight + m.verticalGap);
      items.forEach((node, index) => {
        positions.set(node.id, { x: startX + index * (m.cardWidth + m.horizontalGap), y });
      });
    }

    return { width, height, positions };
  }

  function buildAdjacency(nodes, edges) {
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const undirected = new Map(nodes.map((node) => [node.id, []]));
    const outgoing = new Map(nodes.map((node) => [node.id, []]));
    const incoming = new Map(nodes.map((node) => [node.id, []]));

    for (const edge of edges) {
      if (!nodeById.has(edge.from) || !nodeById.has(edge.to)) continue;
      undirected.get(edge.from).push(edge.to);
      undirected.get(edge.to).push(edge.from);
      outgoing.get(edge.from).push(edge.to);
      incoming.get(edge.to).push(edge.from);
    }
    return { nodeById, undirected, outgoing, incoming };
  }

  function enqueueUnvisitedNeighbors(neighbors, visited, queue) {
    for (const neighbor of neighbors) {
      if (visited.has(neighbor)) continue;
      visited.add(neighbor);
      queue.push(neighbor);
    }
  }

  function bfsComponent(startId, undirected, visited, nodeById) {
    const queue = [startId];
    const compNodes = [];
    visited.add(startId);
    while (queue.length > 0) {
      const id = queue.shift();
      compNodes.push(nodeById.get(id));
      enqueueUnvisitedNeighbors(undirected.get(id), visited, queue);
    }
    return compNodes;
  }

  function minNodeNumber(compNodes) {
    return Math.min(...compNodes.map((node) => node.number));
  }

  function findComponents(nodes, edges) {
    const { nodeById, undirected } = buildAdjacency(nodes, edges);
    const visited = new Set();
    const components = [];

    for (const node of nodes) {
      if (visited.has(node.id)) continue;
      const compNodes = bfsComponent(node.id, undirected, visited, nodeById);
      const idSet = new Set(compNodes.map((item) => item.id));
      const compEdges = edges.filter((edge) => idSet.has(edge.from) && idSet.has(edge.to));
      components.push({ nodes: compNodes, edges: compEdges });
    }

    components.sort((a, b) => {
      if (b.nodes.length !== a.nodes.length) return b.nodes.length - a.nodes.length;
      return minNodeNumber(a.nodes) - minNodeNumber(b.nodes);
    });
    return components;
  }

  function pickCycleBreaker(remaining, inDegree, nodeById) {
    const candidates = Array.from(remaining);
    candidates.sort((idA, idB) => {
      const degDiff = inDegree.get(idA) - inDegree.get(idB);
      if (degDiff !== 0) return degDiff;
      return compareNodes(nodeById.get(idA), nodeById.get(idB));
    });
    return candidates[0];
  }

  function relaxOutgoing(currentId, outgoing, inDegree, layers, remaining, ready) {
    for (const targetId of outgoing.get(currentId)) {
      if (!remaining.has(targetId)) continue;
      const nextLayer = layers.get(currentId) + 1;
      if (nextLayer > layers.get(targetId)) {
        layers.set(targetId, nextLayer);
      }
      const nextDeg = inDegree.get(targetId) - 1;
      inDegree.set(targetId, nextDeg);
      if (nextDeg === 0) ready.push(targetId);
    }
  }

  function assignTopologicalLayers(nodes, edges) {
    const { nodeById, outgoing, incoming } = buildAdjacency(nodes, edges);
    const inDegree = new Map(nodes.map((node) => [node.id, incoming.get(node.id).length]));
    const layers = new Map(nodes.map((node) => [node.id, 0]));
    const remaining = new Set(nodes.map((node) => node.id));
    const ready = nodes
      .filter((node) => inDegree.get(node.id) === 0)
      .sort(compareNodes)
      .map((node) => node.id);

    while (remaining.size > 0) {
      const currentId = ready.length > 0
        ? ready.shift()
        : pickCycleBreaker(remaining, inDegree, nodeById);
      if (!remaining.has(currentId)) continue;
      remaining.delete(currentId);
      relaxOutgoing(currentId, outgoing, inDegree, layers, remaining, ready);
    }
    return layers;
  }

  function predecessorBarycenter(nodeId, incoming, indexById) {
    const preds = (incoming.get(nodeId) || []).filter((predId) => indexById.has(predId));
    if (preds.length === 0) return Number.MAX_SAFE_INTEGER;
    const sum = preds.reduce((acc, predId) => acc + indexById.get(predId), 0);
    return sum / preds.length;
  }

  function orderLayers(nodes, edges, layers) {
    const { incoming } = buildAdjacency(nodes, edges);
    const buckets = new Map();
    for (const node of nodes) {
      const layer = layers.get(node.id) || 0;
      if (!buckets.has(layer)) buckets.set(layer, []);
      buckets.get(layer).push(node);
    }

    const sortedDepths = Array.from(buckets.keys()).sort((a, b) => a - b);
    const indexById = new Map();
    const ordered = new Map();

    for (const depth of sortedDepths) {
      const items = buckets.get(depth);
      if (depth === 0) {
        items.sort(compareNodes);
      } else {
        items.sort((a, b) => {
          const diff = predecessorBarycenter(a.id, incoming, indexById)
            - predecessorBarycenter(b.id, incoming, indexById);
          return diff !== 0 ? diff : compareNodes(a, b);
        });
      }
      items.forEach((node, index) => indexById.set(node.id, index));
      ordered.set(depth, items);
    }
    return ordered;
  }

  function positionLayerRow(items, rowIndex, width, m, positions) {
    const rowWidth = items.length * m.cardWidth + Math.max(0, items.length - 1) * m.horizontalGap;
    const startX = (width - rowWidth) / 2;
    const y = rowIndex * (m.cardHeight + m.verticalGap);
    items.forEach((node, colIndex) => {
      positions.set(node.id, { x: startX + colIndex * (m.cardWidth + m.horizontalGap), y });
    });
  }

  function layoutComponent(component, metricsOverrides) {
    const m = resolveMetrics(metricsOverrides);
    const layers = assignTopologicalLayers(component.nodes, component.edges);
    const ordered = orderLayers(component.nodes, component.edges, layers);
    const layerLists = Array.from(ordered.values());
    const maxCols = Math.max(...layerLists.map((items) => items.length));
    const width = maxCols * m.cardWidth + Math.max(0, maxCols - 1) * m.horizontalGap;
    const height = layerLists.length * m.cardHeight + Math.max(0, layerLists.length - 1) * m.verticalGap;
    const positions = new Map();

    for (let rowIndex = 0; rowIndex < layerLists.length; rowIndex += 1) {
      positionLayerRow(layerLists[rowIndex], rowIndex, width, m, positions);
    }

    return { width, height, positions };
  }

  function layoutListGraph(nodes, edges, metricsOverrides) {
    const m = resolveMetrics(metricsOverrides);
    if (nodes.length === 0) {
      return { width: m.minWidth, height: m.minHeight, positions: new Map() };
    }

    const components = findComponents(nodes, edges);
    const positions = new Map();
    let cursorX = m.padding;
    let cursorY = m.padding;
    let rowHeight = 0;
    let maxUsedX = m.padding;

    for (const component of components) {
      const block = layoutComponent(component, m);
      const exceedsRow = cursorX > m.padding && cursorX + block.width + m.padding > m.maxRowWidth;
      if (exceedsRow) {
        cursorX = m.padding;
        cursorY += rowHeight + m.rowGap;
        rowHeight = 0;
      }

      for (const [id, pos] of block.positions.entries()) {
        positions.set(id, { x: cursorX + pos.x, y: cursorY + pos.y });
      }
      cursorX += block.width + m.componentGap;
      maxUsedX = Math.max(maxUsedX, cursorX - m.componentGap + m.padding);
      rowHeight = Math.max(rowHeight, block.height);
    }

    const totalHeight = cursorY + rowHeight + m.padding;
    return {
      width: Math.max(m.minWidth, maxUsedX),
      height: Math.max(m.minHeight, totalHeight),
      positions
    };
  }

  function edgePath(fromPos, toPos, metricsOverrides) {
    const m = resolveMetrics(metricsOverrides);
    if (fromPos.y < toPos.y) {
      const x1 = fromPos.x + m.cardWidth / 2;
      const y1 = fromPos.y + m.cardHeight;
      const x2 = toPos.x + m.cardWidth / 2;
      const y2 = toPos.y;
      const midY = (y1 + y2) / 2;
      return `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
    }

    if (fromPos.y === toPos.y) {
      const goingRight = fromPos.x <= toPos.x;
      const x1 = goingRight ? fromPos.x + m.cardWidth : fromPos.x;
      const x2 = goingRight ? toPos.x : toPos.x + m.cardWidth;
      const y = fromPos.y + m.cardHeight / 2;
      const ctrlY = fromPos.y - 26;
      const midX = (x1 + x2) / 2;
      return `M ${x1} ${y} Q ${midX} ${ctrlY}, ${x2} ${y}`;
    }

    const x1 = fromPos.x + m.cardWidth;
    const y1 = fromPos.y + m.cardHeight / 2;
    const x2 = toPos.x + m.cardWidth;
    const y2 = toPos.y + m.cardHeight / 2;
    const ctrlX = Math.max(x1, x2) + 44;
    return `M ${x1} ${y1} C ${ctrlX} ${y1}, ${ctrlX} ${y2}, ${x2} ${y2}`;
  }

  const api = {
    DEFAULT_METRICS,
    layoutDetailGraph,
    findComponents,
    assignTopologicalLayers,
    orderLayers,
    layoutComponent,
    layoutListGraph,
    edgePath
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    globalScope.GhDepGraphLayout = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
