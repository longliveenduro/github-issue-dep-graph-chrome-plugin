((globalScope) => {
  const MIN_ZOOM = 0.25;
  const MAX_ZOOM = 2;
  const DEFAULT_ZOOM = 1;
  const ZOOM_STEPS = [0.25, 0.35, 0.5, 0.65, 0.8, 1, 1.25, 1.5, 1.75, 2];

  function clampZoom(scale) {
    if (!Number.isFinite(scale)) return DEFAULT_ZOOM;
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
    return Math.round(clamped * 1000) / 1000;
  }

  function formatZoomPercent(scale) {
    return `${Math.round(clampZoom(scale) * 100)}%`;
  }

  function stepZoomIn(current) {
    for (const step of ZOOM_STEPS) {
      if (step > current + 0.001) return step;
    }
    return MAX_ZOOM;
  }

  function stepZoomOut(current) {
    for (let i = ZOOM_STEPS.length - 1; i >= 0; i -= 1) {
      if (ZOOM_STEPS[i] < current - 0.001) return ZOOM_STEPS[i];
    }
    return MIN_ZOOM;
  }

  function stepZoom(currentZoom, direction) {
    const current = clampZoom(currentZoom);
    if (direction > 0) return stepZoomIn(current);
    if (direction < 0) return stepZoomOut(current);
    return current;
  }

  function wheelZoom(currentZoom, deltaY) {
    const current = clampZoom(currentZoom);
    if (!Number.isFinite(deltaY) || deltaY === 0) return current;
    const factor = deltaY < 0 ? 1.1 : 1 / 1.1;
    return clampZoom(current * factor);
  }

  function isPositiveFinite(value) {
    return Number.isFinite(value) && value > 0;
  }

  function isValidRect(width, height) {
    return isPositiveFinite(width) && isPositiveFinite(height);
  }

  function computeFitZoom(graphWidth, graphHeight, viewportWidth, viewportHeight, padding) {
    const pad = Number.isFinite(padding) && padding >= 0 ? padding : 16;
    if (!isValidRect(graphWidth, graphHeight) || !isValidRect(viewportWidth, viewportHeight)) {
      return DEFAULT_ZOOM;
    }

    const availW = Math.max(1, viewportWidth - pad * 2);
    const availH = Math.max(1, viewportHeight - pad * 2);
    const raw = Math.min(availW / graphWidth, availH / graphHeight, DEFAULT_ZOOM);
    return clampZoom(raw);
  }

  function finiteOrZero(value) {
    return Number.isFinite(value) ? value : 0;
  }

  function computeAnchoredScroll(prevScale, nextScale, scrollLeft, scrollTop, anchorX, anchorY) {
    const left = finiteOrZero(scrollLeft);
    const top = finiteOrZero(scrollTop);
    if (!isPositiveFinite(prevScale) || !isPositiveFinite(nextScale)) {
      return { scrollLeft: Math.max(0, left), scrollTop: Math.max(0, top) };
    }
    const ax = finiteOrZero(anchorX);
    const ay = finiteOrZero(anchorY);
    const graphX = (left + ax) / prevScale;
    const graphY = (top + ay) / prevScale;
    return {
      scrollLeft: Math.max(0, Math.round(graphX * nextScale - ax)),
      scrollTop: Math.max(0, Math.round(graphY * nextScale - ay))
    };
  }

  function edgeKey(edge) {
    return `${edge.from}->${edge.to}`;
  }

  function buildDirectedMaps(nodeIds, edges) {
    const incoming = new Map();
    const outgoing = new Map();
    for (const id of nodeIds) {
      incoming.set(id, []);
      outgoing.set(id, []);
    }
    for (const edge of edges || []) {
      if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue;
      outgoing.get(edge.from).push(edge.to);
      incoming.get(edge.to).push(edge.from);
    }
    return { incoming, outgoing };
  }

  function enqueueReachable(neighbors, visited, startId, result, queue) {
    for (const nextId of neighbors) {
      if (visited.has(nextId)) continue;
      visited.add(nextId);
      if (nextId !== startId) result.add(nextId);
      queue.push(nextId);
    }
  }

  function collectReachable(startId, adjacency) {
    const visited = new Set([startId]);
    const result = new Set();
    const queue = [startId];
    while (queue.length > 0) {
      const currentId = queue.shift();
      const neighbors = adjacency.get(currentId) || [];
      enqueueReachable(neighbors, visited, startId, result, queue);
    }
    return result;
  }

  function classifyNode(id, activeId, ancestors, descendants) {
    if (id === activeId) return "active";
    const isIn = ancestors.has(id);
    const isOut = descendants.has(id);
    if (isIn && isOut) return "both";
    if (isIn) return "in";
    if (isOut) return "out";
    return "dim";
  }

  function isUpstreamEdge(edge, activeId, ancestors) {
    const toOnUpstream = edge.to === activeId || ancestors.has(edge.to);
    return ancestors.has(edge.from) && toOnUpstream;
  }

  function isDownstreamEdge(edge, activeId, descendants) {
    const fromOnDownstream = edge.from === activeId || descendants.has(edge.from);
    return fromOnDownstream && descendants.has(edge.to);
  }

  function classifyEdge(edge, activeId, ancestors, descendants) {
    const isIn = isUpstreamEdge(edge, activeId, ancestors);
    const isOut = isDownstreamEdge(edge, activeId, descendants);
    if (isIn && isOut) return "both";
    if (isIn) return "in";
    if (isOut) return "out";
    return "dim";
  }

  function buildNodeStates(nodeIds, activeId, ancestors, descendants) {
    const nodeStates = new Map();
    for (const id of nodeIds) {
      nodeStates.set(id, classifyNode(id, activeId, ancestors, descendants));
    }
    return nodeStates;
  }

  function buildEdgeStates(nodeIds, edges, activeId, ancestors, descendants) {
    const edgeStates = new Map();
    for (const edge of edges) {
      if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue;
      edgeStates.set(edgeKey(edge), classifyEdge(edge, activeId, ancestors, descendants));
    }
    return edgeStates;
  }

  function computePathHighlight(activeId, nodes, edges) {
    const safeEdges = edges || [];
    const nodeIds = new Set((nodes || []).map((node) => node.id));
    if (!activeId || !nodeIds.has(activeId)) return null;

    const { incoming, outgoing } = buildDirectedMaps(nodeIds, safeEdges);
    const ancestors = collectReachable(activeId, incoming);
    const descendants = collectReachable(activeId, outgoing);

    return {
      activeId,
      nodeStates: buildNodeStates(nodeIds, activeId, ancestors, descendants),
      edgeStates: buildEdgeStates(nodeIds, safeEdges, activeId, ancestors, descendants),
      incomingCount: ancestors.size,
      outgoingCount: descendants.size
    };
  }

  function resolveThemeMode(colorMode) {
    if (typeof colorMode !== "string") return "auto";
    const value = colorMode.trim().toLowerCase();
    if (value === "dark" || value === "light") return value;
    return "auto";
  }

  const api = {
    MIN_ZOOM,
    MAX_ZOOM,
    DEFAULT_ZOOM,
    ZOOM_STEPS,
    clampZoom,
    formatZoomPercent,
    stepZoom,
    wheelZoom,
    computeFitZoom,
    computeAnchoredScroll,
    edgeKey,
    computePathHighlight,
    resolveThemeMode
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    globalScope.GhDepGraphInteraction = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
