(() => {
  const HOST_ID = "gh-issue-dependency-graph-host";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const DETAIL_LEGEND = "Blocker oben · blockierte Issues unten · Pfeile zeigen vom Blocker zum blockierten Issue.";
  const LIST_LEGEND = "Pfeile zeigen vom Blocker zum blockierten Issue · gestrichelte Karten sind Kontext-/externe Issues.";
  const INITIAL_STATUS = "Öffne den Graphen, um Abhängigkeiten zu laden.";

  const PANEL_HTML = `
    <style>
      :host { color-scheme: light dark; }
      * { box-sizing: border-box; }
      .launcher {
        border: 1px solid #30363d; border-radius: 999px; padding: 10px 15px;
        background: #24292f; color: #fff; font: 600 13px -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif; cursor: pointer;
        box-shadow: 0 5px 18px #0004;
      }
      .launcher:hover { background: #32383f; }
      .panel {
        position: fixed; right: 18px; bottom: 68px; width: min(960px, calc(100vw - 36px));
        height: min(78vh, 760px); min-height: 330px; display: flex; flex-direction: column;
        color-scheme: light;
        --bg: #fff; --fg: #1f2328; --border: #d0d7de; --muted: #59636e; --card: #f6f8fa; --line: #8c959f;
        --hl-active: #0969da; --hl-in: #bc4c00; --hl-out: #1a7f37; --hl-both: #8250df;
        background: var(--bg); color: var(--fg); border: 1px solid var(--border);
        border-radius: 12px; box-shadow: 0 12px 45px #0005; overflow: hidden;
      }
      .panel[hidden], .smallbtn[hidden], .isolated-section[hidden], .legend-root[hidden] { display: none; }
      .panel[data-theme="light"] {
        color-scheme: light;
        --bg: #fff; --fg: #1f2328; --border: #d0d7de; --muted: #59636e; --card: #f6f8fa; --line: #8c959f;
        --hl-active: #0969da; --hl-in: #bc4c00; --hl-out: #1a7f37; --hl-both: #8250df;
      }
      .panel[data-theme="dark"] {
        color-scheme: dark;
        --bg: #0d1117; --fg: #e6edf3; --border: #30363d; --muted: #8b949e; --card: #161b22; --line: #6e7681;
        --hl-active: #58a6ff; --hl-in: #f0883e; --hl-out: #3fb950; --hl-both: #bc8cff;
      }
      @media (prefers-color-scheme: dark) {
        .panel:not([data-theme="light"]) {
          color-scheme: dark;
          --bg: #0d1117; --fg: #e6edf3; --border: #30363d; --muted: #8b949e; --card: #161b22; --line: #6e7681;
          --hl-active: #58a6ff; --hl-in: #f0883e; --hl-out: #3fb950; --hl-both: #bc8cff;
        }
      }
      .topbar { display:flex; align-items:center; gap:12px; padding:14px 16px; border-bottom:1px solid var(--border); }
      .heading { min-width:0; flex:1; }
      .heading strong { display:block; font-size:14px; }
      .meta { display:block; margin-top:3px; color:var(--muted); font-size:12px; overflow-wrap:anywhere; }
      .actions { display:flex; gap:7px; flex-wrap:wrap; justify-content:flex-end; align-items:center; }
      .zoom-controls { display:inline-flex; align-items:center; gap:4px; }
      .zoom-btn { min-width:28px; padding:6px 7px; font-weight:600; }
      .zoom-reset { min-width:48px; font-variant-numeric:tabular-nums; }
      .smallbtn { border:1px solid var(--border); background:var(--card); color:var(--fg); border-radius:6px; padding:6px 9px; cursor:pointer; font-size:12px; }
      .smallbtn:hover { filter:brightness(.96); }
      .smallbtn:disabled { opacity:0.45; cursor:default; filter:none; }
      .smallbtn[aria-pressed="true"] { border-color:var(--hl-active); color:var(--hl-active); }
      .status { padding:12px 16px; color:var(--muted); font-size:13px; border-bottom:1px solid var(--border); }
      .status.error { color:#cf222e; }
      .viewport { flex:1; overflow:auto; position:relative; background:var(--bg); }
      .viewport.pannable { cursor:grab; }
      .viewport.panning { cursor:grabbing; user-select:none; }
      .canvas-stage { position:relative; min-width:100%; min-height:220px; }
      .canvas { position:relative; min-width:100%; min-height:220px; transform-origin:0 0; }
      .edges { position:absolute; left:0; top:0; overflow:visible; pointer-events:none; }
      .edge { stroke:var(--line, #8c959f); transition:opacity .12s, stroke .12s, stroke-width .12s; }
      .marker-arrow { fill:var(--line, #8c959f); }
      .marker-arrow-in { fill:var(--hl-in, #bc4c00); }
      .marker-arrow-out { fill:var(--hl-out, #1a7f37); }
      .marker-arrow-both { fill:var(--hl-both, #8250df); }
      .edge.hl-in { stroke:var(--hl-in); stroke-width:2.75; opacity:1; }
      .edge.hl-out { stroke:var(--hl-out); stroke-width:2.75; opacity:1; }
      .edge.hl-both { stroke:var(--hl-both); stroke-width:2.75; opacity:1; }
      .edge.hl-dim { opacity:0.16; }
      .node {
        position:absolute; width:196px; min-height:102px; padding:10px 11px; display:flex; flex-direction:column; gap:6px;
        border:1px solid var(--border); border-radius:9px; background:var(--card); color:var(--fg);
        text-decoration:none; box-shadow:0 2px 5px #0001;
        transition:border-color .12s, transform .12s, opacity .12s, box-shadow .12s, background-color .12s;
      }
      .node:hover { border-color:var(--hl-active); transform:translateY(-1px); }
      .node.root { border:2px solid var(--hl-active); background:color-mix(in srgb, var(--card) 82%, var(--hl-active) 18%); }
      .node.context { border-style:dashed; opacity:.9; }
      .node.static { position:static; width:auto; }
      .node.hl-active { border:2px solid var(--hl-active); box-shadow:0 0 0 3px color-mix(in srgb, var(--hl-active) 26%, transparent); z-index:3; opacity:1; }
      .node.hl-in { border-color:var(--hl-in); background:color-mix(in srgb, var(--card) 82%, var(--hl-in) 18%); z-index:2; opacity:1; }
      .node.hl-out { border-color:var(--hl-out); background:color-mix(in srgb, var(--card) 82%, var(--hl-out) 18%); z-index:2; opacity:1; }
      .node.hl-both { border-color:var(--hl-both); background:color-mix(in srgb, var(--card) 82%, var(--hl-both) 18%); z-index:2; opacity:1; }
      .node.hl-dim { opacity:0.28; }
      .node-id { color:var(--muted); font:600 11px ui-monospace, SFMono-Regular, monospace; overflow-wrap:anywhere; }
      .node-title { font-size:12px; line-height:1.35; font-weight:600; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
      .node-foot { display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-top:auto; }
      .state { border-radius:20px; padding:2px 7px; font-size:10px; font-weight:600; background:#dafbe1; color:#116329; }
      .state.open { background:#ddf4ff; color:#0550ae; }
      .state.closed { background:#dafbe1; color:#116329; }
      .state.pr { background:#fbefff; color:#8250df; }
      .badge { border:1px solid var(--border); border-radius:20px; padding:1px 6px; font-size:10px; font-weight:600; color:var(--muted); }
      .isolated-section { border-top:1px solid var(--border); padding:16px 22px 22px; }
      .isolated-title { margin:0 0 12px; font-size:12px; color:var(--muted); font-weight:600; }
      .isolated-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(196px, 1fr)); gap:12px; }
      .legend { display:flex; gap:14px; flex-wrap:wrap; padding:8px 16px; border-top:1px solid var(--border); color:var(--muted); font-size:11px; }
      .legend span { display:inline-flex; align-items:center; gap:5px; }
      .dot { width:8px; height:8px; border-radius:50%; background:var(--hl-active, #0969da); display:inline-block; }
      .dot-in { background:var(--hl-in, #bc4c00); }
      .dot-out { background:var(--hl-out, #1a7f37); }
      .empty { padding:34px 20px; text-align:center; color:var(--muted); font-size:13px; }
      .settings-note { padding:0 16px 12px; color:var(--muted); font-size:11px; }
      @media (max-width:560px) {
        .panel { right:8px; bottom:62px; width:calc(100vw - 16px); height:78vh; }
        .topbar { padding:10px; }
        .launcher { padding:9px 12px; }
      }
    </style>
    <button class="launcher" id="launcher" type="button">Abhängigkeiten</button>
    <section class="panel" id="panel" hidden aria-label="Issue-Abhängigkeitsgraph">
      <header class="topbar">
        <div class="heading">
          <strong id="heading-title">Issue-Abhängigkeiten</strong>
          <span class="meta" id="meta">GitHub blocked-by + blocking</span>
        </div>
        <div class="actions">
          <div class="zoom-controls" id="zoom-controls" role="group" aria-label="Zoom-Steuerung">
            <button class="smallbtn zoom-btn" id="zoom-out" type="button" title="Verkleinern" aria-label="Verkleinern" disabled>−</button>
            <button class="smallbtn zoom-reset" id="zoom-reset" type="button" title="Zoom auf 100 % zurücksetzen" aria-label="Zoom auf 100 % zurücksetzen" disabled>100%</button>
            <button class="smallbtn zoom-btn" id="zoom-in" type="button" title="Vergrößern" aria-label="Vergrößern" disabled>+</button>
            <button class="smallbtn" id="zoom-fit" type="button" title="Gesamten Graphen einpassen" disabled>Einpassen</button>
          </div>
          <button class="smallbtn" id="toggle-isolated" type="button" hidden aria-pressed="false">Isolierte anzeigen (0)</button>
          <button class="smallbtn" id="reload" type="button" title="Neu laden">Neu laden</button>
          <button class="smallbtn" id="close" type="button" title="Schließen">Schließen</button>
        </div>
      </header>
      <div class="status" id="status">${INITIAL_STATUS}</div>
      <div class="viewport" id="viewport">
        <div class="canvas-stage" id="canvas-stage">
          <div class="canvas" id="canvas"></div>
        </div>
        <section class="isolated-section" id="isolated-section" hidden>
          <h3 class="isolated-title" id="isolated-title">Issues ohne Abhängigkeiten</h3>
          <div class="isolated-grid" id="isolated-grid"></div>
        </section>
      </div>
      <div class="legend">
        <span class="legend-root" id="legend-root"><i class="dot"></i> Aktuelles Issue</span>
        <span class="legend-hl"><i class="dot dot-in"></i> Blocker-Pfad</span>
        <span class="legend-hl"><i class="dot dot-out"></i> Blockiert-Pfad</span>
        <span id="legend-text">${DETAIL_LEGEND}</span>
      </div>
      <div class="settings-note">Private Repositories: Token über das Erweiterungssymbol in Chrome hinterlegen.</div>
    </section>
  `;

  const HL_CLASSES = ["hl-active", "hl-in", "hl-out", "hl-both", "hl-dim"];
  const EDGE_MARKERS = {
    in: "url(#gh-dep-arrow-in)",
    out: "url(#gh-dep-arrow-out)",
    both: "url(#gh-dep-arrow-both)"
  };
  const PAN_THRESHOLD_PX = 5;

  let host;
  let shadow;
  let activePageKey = "";
  let loadedPageKey = "";
  let loading = false;
  let loadRequestId = 0;
  let syncScheduled = false;
  let showIsolated = false;
  let lastIsolatedNodes = [];
  let currentZoom = GhDepGraphInteraction.DEFAULT_ZOOM;
  let currentLayout = null;
  let currentGraph = null;
  let hoveredNodeId = "";
  let focusedNodeId = "";
  let suppressNextClick = false;
  const panState = { active: false, dragging: false, startX: 0, startY: 0, startLeft: 0, startTop: 0 };

  function byId(id) {
    return shadow ? shadow.getElementById(id) : null;
  }

  function syncTheme() {
    const panel = byId("panel");
    if (!panel) return;
    const raw = document.documentElement.getAttribute("data-color-mode");
    const mode = GhDepGraphInteraction.resolveThemeMode(raw);
    if (mode === "auto") {
      panel.removeAttribute("data-theme");
      return;
    }
    panel.setAttribute("data-theme", mode);
  }

  function getZoomButtons() {
    const resetBtn = byId("zoom-reset");
    const outBtn = byId("zoom-out");
    const inBtn = byId("zoom-in");
    const fitBtn = byId("zoom-fit");
    if (!resetBtn || !outBtn || !inBtn || !fitBtn) return null;
    return { resetBtn, outBtn, inBtn, fitBtn };
  }

  function updateZoomControls() {
    const buttons = getZoomButtons();
    if (!buttons) return;

    const enabled = Boolean(currentLayout);
    buttons.resetBtn.textContent = GhDepGraphInteraction.formatZoomPercent(currentZoom);
    buttons.resetBtn.disabled = !enabled;
    buttons.fitBtn.disabled = !enabled;
    buttons.outBtn.disabled = !enabled || currentZoom <= GhDepGraphInteraction.MIN_ZOOM + 0.001;
    buttons.inBtn.disabled = !enabled || currentZoom >= GhDepGraphInteraction.MAX_ZOOM - 0.001;
  }

  function resetPanState() {
    panState.active = false;
    panState.dragging = false;
    suppressNextClick = false;
    const viewport = byId("viewport");
    if (!viewport) return;
    viewport.classList.remove("pannable", "panning");
  }

  function resetViewportState() {
    currentZoom = GhDepGraphInteraction.DEFAULT_ZOOM;
    currentLayout = null;
    currentGraph = null;
    hoveredNodeId = "";
    focusedNodeId = "";
    resetPanState();

    const stage = byId("canvas-stage");
    if (stage) {
      stage.style.width = "";
      stage.style.height = "";
    }
    const canvas = byId("canvas");
    if (canvas) {
      canvas.style.transform = "";
      canvas.classList.remove("is-highlighting");
    }
    updateZoomControls();
  }

  function viewportCenterAnchor(viewport) {
    return { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 };
  }

  function applyZoom(nextZoom, anchor) {
    if (!currentLayout) return;
    const viewport = byId("viewport");
    const stage = byId("canvas-stage");
    const canvas = byId("canvas");
    if (!viewport || !stage || !canvas) return;

    const prevZoom = currentZoom;
    const scale = GhDepGraphInteraction.clampZoom(nextZoom);
    currentZoom = scale;
    stage.style.width = `${Math.round(currentLayout.width * scale)}px`;
    stage.style.height = `${Math.round(currentLayout.height * scale)}px`;
    canvas.style.transform = `scale(${scale})`;

    if (anchor) {
      const nextScroll = GhDepGraphInteraction.computeAnchoredScroll(
        prevZoom, scale, viewport.scrollLeft, viewport.scrollTop, anchor.x, anchor.y
      );
      viewport.scrollLeft = nextScroll.scrollLeft;
      viewport.scrollTop = nextScroll.scrollTop;
    }
    updateZoomControls();
  }

  function zoomByStep(direction) {
    const viewport = byId("viewport");
    if (!currentLayout || !viewport) return;
    applyZoom(
      GhDepGraphInteraction.stepZoom(currentZoom, direction),
      viewportCenterAnchor(viewport)
    );
  }

  function resetZoom() {
    const viewport = byId("viewport");
    if (!currentLayout || !viewport) return;
    applyZoom(GhDepGraphInteraction.DEFAULT_ZOOM, viewportCenterAnchor(viewport));
  }

  function fitGraphToView() {
    const viewport = byId("viewport");
    if (!currentLayout || !viewport) return;
    const fitScale = GhDepGraphInteraction.computeFitZoom(
      currentLayout.width, currentLayout.height, viewport.clientWidth, viewport.clientHeight
    );
    applyZoom(fitScale, null);
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
  }

  function closestNodeCard(target) {
    if (!target || typeof target.closest !== "function") return null;
    return target.closest("a.node[data-node-id]");
  }

  function clearHighlightVisuals(canvas) {
    canvas.classList.remove("is-highlighting");
    for (const card of canvas.querySelectorAll("a.node[data-node-id]")) {
      card.classList.remove(...HL_CLASSES);
    }
    for (const path of canvas.querySelectorAll("path.edge[data-edge-key]")) {
      path.classList.remove(...HL_CLASSES);
      path.setAttribute("marker-end", "url(#gh-dep-arrow)");
    }
  }

  function applyHighlightVisuals(canvas, highlight) {
    canvas.classList.add("is-highlighting");
    for (const card of canvas.querySelectorAll("a.node[data-node-id]")) {
      card.classList.remove(...HL_CLASSES);
      const state = highlight.nodeStates.get(card.dataset.nodeId);
      if (state) card.classList.add(`hl-${state}`);
    }
    for (const path of canvas.querySelectorAll("path.edge[data-edge-key]")) {
      path.classList.remove(...HL_CLASSES);
      const state = highlight.edgeStates.get(path.dataset.edgeKey);
      if (state) path.classList.add(`hl-${state}`);
      path.setAttribute("marker-end", EDGE_MARKERS[state] || "url(#gh-dep-arrow)");
    }
  }

  function syncHighlight() {
    const canvas = byId("canvas");
    if (!canvas) return;
    const activeId = hoveredNodeId || focusedNodeId;
    if (!activeId || !currentGraph) {
      clearHighlightVisuals(canvas);
      return;
    }
    const highlight = GhDepGraphInteraction.computePathHighlight(
      activeId, currentGraph.nodes, currentGraph.edges
    );
    if (!highlight) {
      clearHighlightVisuals(canvas);
      return;
    }
    applyHighlightVisuals(canvas, highlight);
  }

  function wheelAnchor(viewport, event) {
    const rect = viewport.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }
    return viewportCenterAnchor(viewport);
  }

  function handleViewportWheel(event) {
    if (!(event.ctrlKey || event.metaKey) || !currentLayout) return;
    const viewport = byId("viewport");
    if (!viewport) return;
    event.preventDefault();
    const nextZoom = GhDepGraphInteraction.wheelZoom(currentZoom, event.deltaY);
    applyZoom(nextZoom, wheelAnchor(viewport, event));
  }

  function isInsideIsolatedSection(target) {
    return Boolean(target && typeof target.closest === "function" && target.closest("#isolated-section"));
  }

  function handleViewportMouseDown(event) {
    if (event.button !== 0 || !currentLayout || isInsideIsolatedSection(event.target)) return;
    const viewport = byId("viewport");
    if (!viewport) return;
    suppressNextClick = false;
    panState.active = true;
    panState.dragging = false;
    panState.startX = event.clientX;
    panState.startY = event.clientY;
    panState.startLeft = viewport.scrollLeft;
    panState.startTop = viewport.scrollTop;
  }

  function handleWindowMouseMove(event) {
    if (!panState.active) return;
    const viewport = byId("viewport");
    if (!viewport) return;
    const dx = event.clientX - panState.startX;
    const dy = event.clientY - panState.startY;
    if (!panState.dragging && Math.hypot(dx, dy) < PAN_THRESHOLD_PX) return;
    panState.dragging = true;
    viewport.classList.add("panning");
    viewport.scrollLeft = Math.max(0, panState.startLeft - dx);
    viewport.scrollTop = Math.max(0, panState.startTop - dy);
  }

  function stopPanning() {
    if (!panState.active) return;
    suppressNextClick = panState.dragging;
    panState.active = false;
    panState.dragging = false;
    const viewport = byId("viewport");
    if (viewport) viewport.classList.remove("panning");
  }

  function handleCanvasClick(event) {
    if (!suppressNextClick) return;
    suppressNextClick = false;
    event.preventDefault();
    event.stopPropagation();
  }

  function handleCanvasMouseOver(event) {
    if (panState.dragging) return;
    const node = closestNodeCard(event.target);
    const nextId = node ? node.dataset.nodeId : "";
    if (nextId === hoveredNodeId) return;
    hoveredNodeId = nextId;
    syncHighlight();
  }

  function handleCanvasMouseLeave() {
    if (!hoveredNodeId) return;
    hoveredNodeId = "";
    syncHighlight();
  }

  function handleCanvasFocusIn(event) {
    const node = closestNodeCard(event.target);
    const nextId = node ? node.dataset.nodeId : "";
    if (nextId === focusedNodeId) return;
    focusedNodeId = nextId;
    syncHighlight();
  }

  function handleCanvasFocusOut(event) {
    const canvas = byId("canvas");
    const nextNode = closestNodeCard(event.relatedTarget);
    if (nextNode && canvas && canvas.contains(nextNode)) return;
    if (!focusedNodeId) return;
    focusedNodeId = "";
    syncHighlight();
  }

  function handleCanvasKeyDown(event) {
    if (event.key !== "Escape" || !focusedNodeId) return;
    focusedNodeId = "";
    const active = shadow ? shadow.activeElement : null;
    if (active && typeof active.blur === "function") active.blur();
    syncHighlight();
  }

  function clearRenderedGraph() {
    resetViewportState();
    const canvas = byId("canvas");
    if (canvas) {
      canvas.replaceChildren();
      canvas.style.width = "";
      canvas.style.height = "";
    }
    renderIsolatedSection();
    setStatus(INITIAL_STATUS);
  }

  function resetLoadState(nextKey) {
    activePageKey = nextKey;
    loadedPageKey = "";
    loading = false;
    loadRequestId += 1;
    lastIsolatedNodes = [];
    if (shadow) clearRenderedGraph();
  }

  function updateIsolatedToggle() {
    const toggle = byId("toggle-isolated");
    if (!toggle) return;
    const count = lastIsolatedNodes.length;
    toggle.textContent = showIsolated
      ? `Isolierte ausblenden (${count})`
      : `Isolierte anzeigen (${count})`;
    toggle.setAttribute("aria-pressed", String(showIsolated));
  }

  function appendIsolatedCards(grid, nodes) {
    for (const node of nodes) {
      grid.appendChild(makeNodeCard(node, null, null, null, true));
    }
  }

  function renderIsolatedSection() {
    const section = byId("isolated-section");
    const grid = byId("isolated-grid");
    const title = byId("isolated-title");
    if (!section || !grid || !title) return;

    const shouldShow = showIsolated && lastIsolatedNodes.length > 0;
    section.hidden = !shouldShow;
    grid.replaceChildren();
    if (!shouldShow) return;

    title.textContent = `Issues ohne Abhängigkeiten (${lastIsolatedNodes.length})`;
    appendIsolatedCards(grid, lastIsolatedNodes);
  }

  function panelMetaText(page, isList) {
    if (isList) return `${page.owner}/${page.name} · ${GhDepGraphUrl.formatFilterLabel(page.query)}`;
    return `${page.owner}/${page.name}#${page.number}`;
  }

  function syncChromeIsolatedControls(isList) {
    if (isList) {
      updateIsolatedToggle();
      return;
    }
    lastIsolatedNodes = [];
    renderIsolatedSection();
  }

  function updatePanelChrome(page) {
    if (!shadow || !page) return;
    syncTheme();
    const isList = page.mode === "list";
    byId("heading-title").textContent = isList
      ? "Issue-Abhängigkeiten (Übersicht)"
      : "Issue-Abhängigkeiten";
    byId("meta").textContent = panelMetaText(page, isList);
    byId("legend-root").hidden = isList;
    byId("legend-text").textContent = isList ? LIST_LEGEND : DETAIL_LEGEND;
    byId("toggle-isolated").hidden = !isList;
    syncChromeIsolatedControls(isList);
  }

  function attachViewportEvents() {
    const viewport = byId("viewport");
    const canvas = byId("canvas");
    viewport.addEventListener("wheel", handleViewportWheel, { passive: false });
    viewport.addEventListener("mousedown", handleViewportMouseDown);
    canvas.addEventListener("click", handleCanvasClick, true);
    canvas.addEventListener("mouseover", handleCanvasMouseOver);
    canvas.addEventListener("mouseleave", handleCanvasMouseLeave);
    canvas.addEventListener("focusin", handleCanvasFocusIn);
    canvas.addEventListener("focusout", handleCanvasFocusOut);
    canvas.addEventListener("keydown", handleCanvasKeyDown);
  }

  function attachPanelEvents() {
    byId("launcher").addEventListener("click", () => {
      const panel = byId("panel");
      panel.hidden = !panel.hidden;
      if (!panel.hidden && loadedPageKey !== activePageKey) loadGraph();
    });
    byId("close").addEventListener("click", () => {
      byId("panel").hidden = true;
    });
    byId("reload").addEventListener("click", () => loadGraph({ forceRefresh: true }));
    byId("zoom-out").addEventListener("click", () => zoomByStep(-1));
    byId("zoom-reset").addEventListener("click", resetZoom);
    byId("zoom-in").addEventListener("click", () => zoomByStep(1));
    byId("zoom-fit").addEventListener("click", fitGraphToView);
    byId("toggle-isolated").addEventListener("click", () => {
      showIsolated = !showIsolated;
      updateIsolatedToggle();
      renderIsolatedSection();
    });
    attachViewportEvents();
  }

  function createHost() {
    if (host && host.isConnected) return;
    host = document.getElementById(HOST_ID);
    if (host) {
      shadow = host.shadowRoot;
      loadedPageKey = "";
      if (shadow) {
        syncTheme();
        return;
      }
      host.remove();
    }

    host = document.createElement("div");
    host.id = HOST_ID;
    host.style.position = "fixed";
    host.style.zIndex = "2147483646";
    host.style.right = "18px";
    host.style.bottom = "18px";
    host.style.fontFamily = "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif";
    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = PANEL_HTML;
    document.documentElement.appendChild(host);
    loadedPageKey = "";
    syncTheme();
    attachPanelEvents();
  }

  function setStatus(message, kind, tooltip) {
    const status = byId("status");
    if (!status) return;
    status.textContent = message;
    status.className = kind === "error" ? "status error" : "status";
    status.title = tooltip || "";
  }

  function stateLabel(node) {
    if (node.isPullRequest) return "Pull Request";
    return node.state === "closed" ? "Geschlossen" : "Offen";
  }

  function contextBadgeLabel(node) {
    if (node.isExternal) return "Extern";
    if (node.inFilter === false) return "Kontext";
    return "";
  }

  function applyCardPosition(link, left, top, isStatic) {
    if (isStatic) {
      link.classList.add("static");
      return;
    }
    link.style.left = `${left}px`;
    link.style.top = `${top}px`;
  }

  function appendBadge(foot, className, text) {
    const el = document.createElement("span");
    el.className = className;
    el.textContent = text;
    foot.appendChild(el);
  }

  function createCardFoot(node, rootId) {
    const foot = document.createElement("span");
    foot.className = "node-foot";
    appendBadge(foot, `state ${node.isPullRequest ? "pr" : node.state}`, stateLabel(node));

    const badgeText = contextBadgeLabel(node);
    if (badgeText) appendBadge(foot, "badge", badgeText);
    if (rootId && node.id === rootId) appendBadge(foot, "node-id", "AKTUELL");
    return foot;
  }

  function makeNodeCard(node, left, top, rootId, isStatic) {
    const link = document.createElement("a");
    link.className = "node";
    if (rootId && node.id === rootId) link.classList.add("root");
    if (node.inFilter === false) link.classList.add("context");
    if (!isStatic) {
      link.dataset.nodeId = node.id;
      link.draggable = false;
    }
    link.href = node.htmlUrl;
    link.title = `${node.owner}/${node.repo}#${node.number} – ${node.title}`;
    applyCardPosition(link, left, top, isStatic);

    const idEl = document.createElement("span");
    idEl.className = "node-id";
    idEl.textContent = `${node.owner}/${node.repo}#${node.number}`;

    const titleEl = document.createElement("span");
    titleEl.className = "node-title";
    titleEl.textContent = node.title;

    link.append(idEl, titleEl, createCardFoot(node, rootId));
    return link;
  }

  function createArrowMarker(id, className) {
    const marker = document.createElementNS(SVG_NS, "marker");
    marker.setAttribute("id", id);
    marker.setAttribute("markerWidth", "8");
    marker.setAttribute("markerHeight", "8");
    marker.setAttribute("refX", "6");
    marker.setAttribute("refY", "3");
    marker.setAttribute("orient", "auto");
    const arrow = document.createElementNS(SVG_NS, "path");
    arrow.setAttribute("d", "M0,0 L0,6 L7,3 z");
    arrow.setAttribute("class", className);
    marker.appendChild(arrow);
    return marker;
  }

  function createEdgeSvg(width, height, edges, positions) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.classList.add("edges");
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

    const defs = document.createElementNS(SVG_NS, "defs");
    defs.append(
      createArrowMarker("gh-dep-arrow", "marker-arrow"),
      createArrowMarker("gh-dep-arrow-in", "marker-arrow-in"),
      createArrowMarker("gh-dep-arrow-out", "marker-arrow-out"),
      createArrowMarker("gh-dep-arrow-both", "marker-arrow-both")
    );
    svg.appendChild(defs);

    for (const edge of edges) {
      const fromPos = positions.get(edge.from);
      const toPos = positions.get(edge.to);
      if (!fromPos || !toPos) continue;
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("class", "edge");
      path.setAttribute("d", GhDepGraphLayout.edgePath(fromPos, toPos));
      path.setAttribute("fill", "none");
      path.setAttribute("stroke-width", "2");
      path.setAttribute("data-edge-key", GhDepGraphInteraction.edgeKey(edge));
      path.setAttribute("data-edge-from", edge.from);
      path.setAttribute("data-edge-to", edge.to);
      path.setAttribute("marker-end", "url(#gh-dep-arrow)");
      svg.appendChild(path);
    }
    return svg;
  }

  function showEmptyMessage(canvas, message) {
    canvas.style.width = "100%";
    canvas.style.height = "160px";
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = message;
    canvas.appendChild(empty);
  }

  function emptyMessageFor(isList, nodes, edges) {
    if (isList && nodes.length === 0) {
      return "Für den aktuellen Filter wurden keine Issues mit Abhängigkeiten gefunden.";
    }
    if (!isList && nodes.length === 1 && edges.length === 0) {
      return "Für dieses Issue wurden keine Abhängigkeiten in beide Richtungen gefunden.";
    }
    return "";
  }

  function appendPositionedCards(canvas, nodes, positions, rootId) {
    for (const node of nodes) {
      const pos = positions.get(node.id);
      if (pos) canvas.appendChild(makeNodeCard(node, pos.x, pos.y, rootId, false));
    }
  }

  function syncListIsolated(isList, isolatedNodes) {
    if (!isList) return;
    lastIsolatedNodes = isolatedNodes || [];
    updateIsolatedToggle();
    renderIsolatedSection();
  }

  function activateViewport(nodes, edges, layout) {
    currentGraph = { nodes, edges };
    currentLayout = { width: layout.width, height: layout.height };
    currentZoom = GhDepGraphInteraction.DEFAULT_ZOOM;
    const viewport = byId("viewport");
    if (viewport) viewport.classList.add("pannable");
    applyZoom(currentZoom, null);
    if (viewport) {
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
    }
  }

  function renderGraph(data) {
    resetViewportState();
    const canvas = byId("canvas");
    canvas.replaceChildren();
    const nodes = data.nodes || [];
    const edges = data.edges || [];
    const isList = data.mode === "list";

    syncListIsolated(isList, data.isolatedNodes);

    const emptyMessage = emptyMessageFor(isList, nodes, edges);
    if (emptyMessage) {
      showEmptyMessage(canvas, emptyMessage);
      return;
    }

    const layout = isList
      ? GhDepGraphLayout.layoutListGraph(nodes, edges)
      : GhDepGraphLayout.layoutDetailGraph(nodes);
    canvas.style.width = `${layout.width}px`;
    canvas.style.height = `${layout.height}px`;
    canvas.appendChild(createEdgeSvg(layout.width, layout.height, edges, layout.positions));
    appendPositionedCards(canvas, nodes, layout.positions, isList ? null : data.rootId);
    activateViewport(nodes, edges, layout);
  }

  function formatLoadModeSuffix(response) {
    if (response.apiMode === "graphql") return " · Modus: GraphQL-Batch";
    if (response.fallbackUsed) return " · Modus: REST-Fallback (GraphQL fehlgeschlagen)";
    if (response.manualRest) return " · Modus: REST (manuell)";
    return "";
  }

  function formatStatusSuffixes(response) {
    const modeSuffix = formatLoadModeSuffix(response);
    const cacheSuffix = response.cached ? " · aus Cache" : "";
    const truncatedSuffix = response.truncated ? " · Darstellung gekürzt (Limit erreicht)" : "";
    return `${modeSuffix}${cacheSuffix}${truncatedSuffix}`;
  }

  function formatStatusSummary(response) {
    const suffixes = formatStatusSuffixes(response);
    if (response.mode === "list") {
      return `${response.listedCount} Issues im Filter · ${response.connectedCount} im Graphen (${response.contextCount} Kontext) · ${response.isolatedCount} ohne Abhängigkeiten · ${response.edges.length} Kanten${suffixes}`;
    }
    const blockers = response.blockedByCount || 0;
    const blocked = response.blockingCount || 0;
    return `${response.nodes.length} Issues · ${blockers} blockieren dieses Ticket · ${blocked} werden davon blockiert · ${response.edges.length} Kanten${suffixes}`;
  }

  function buildRequestMessage(page, requestId, forceRefresh) {
    const message = page.mode === "list"
      ? {
        type: "LOAD_LIST_DEPENDENCY_GRAPH",
        repo: { owner: page.owner, name: page.name, query: page.query }
      }
      : {
        type: "LOAD_DEPENDENCY_GRAPH",
        repo: { owner: page.owner, name: page.name, number: page.number }
      };
    message.requestId = requestId;
    message.pageKey = page.key;
    if (forceRefresh) message.forceRefresh = true;
    return message;
  }

  function isStaleResponse(requestId, requestKey) {
    return requestId !== loadRequestId || requestKey !== activePageKey || !shadow;
  }

  function extractResponseError(response) {
    if (chrome.runtime.lastError) {
      return `Erweiterungsfehler: ${chrome.runtime.lastError.message}`;
    }
    if (!response || !response.ok) {
      return (response && response.error) || "Die Abhängigkeiten konnten nicht geladen werden.";
    }
    return "";
  }

  function formatCacheAgeTooltip(response) {
    if (!response.cached) return "";
    const ageMs = response.cacheAgeMs;
    if (typeof ageMs === "number" && Number.isFinite(ageMs) && ageMs >= 0) {
      return `Aus Kurzzeit-Cache (vor ${Math.round(ageMs / 1000)} s)`;
    }
    return "Aus Kurzzeit-Cache";
  }

  function statusTooltipFor(response) {
    const parts = [];
    if (response.fallbackUsed && response.fallbackReason) {
      parts.push(`GraphQL-Fehler: ${response.fallbackReason}`);
    }
    const cacheTooltip = formatCacheAgeTooltip(response);
    if (cacheTooltip) parts.push(cacheTooltip);
    return parts.join(" · ");
  }

  function batchDirectionLabel(direction) {
    return direction === "blocking" ? "Blockiert" : "Blocker";
  }

  function batchUnitLabel(apiMode) {
    return apiMode === "graphql" ? "Batches" : "Abfragen";
  }

  const PROGRESS_FORMATTERS = {
    issues(p) {
      const pageLabel = p.maxPages ? `${p.page}/${p.maxPages}` : `${p.page}`;
      return `Lade Issues (Seite ${pageLabel}, ${p.loadedCount} geladen) …`;
    },
    issues_loaded(p) {
      return `${p.listedCount} Issues geladen – prüfe Abhängigkeiten …`;
    },
    batches(p) {
      const dirLabel = batchDirectionLabel(p.direction);
      const unitLabel = batchUnitLabel(p.apiMode);
      return `${p.listedCount} Issues geladen · ${dirLabel}-${unitLabel} ${p.completed}/${p.total} …`;
    },
    detail_root(p) {
      return `Issue #${p.number} geladen – lade Abhängigkeiten …`;
    },
    detail_batches(p) {
      const unitLabel = batchUnitLabel(p.apiMode);
      return `Lade Abhängigkeiten (Ebene ${p.depth}/${p.maxDepth} · ${unitLabel} ${p.completed}/${p.total} · ${p.discoveredCount} Issues) …`;
    },
    fallback() {
      return "GraphQL fehlgeschlagen – wechsle zu REST-Fallback …";
    }
  };

  function formatProgressStatus(progress) {
    if (!progress || typeof progress !== "object") return "";
    const formatter = PROGRESS_FORMATTERS[progress.phase];
    return typeof formatter === "function" ? formatter(progress) : "";
  }

  function handleRuntimeMessage(message) {
    if (!message || message.type !== "GRAPH_LOAD_PROGRESS") return;
    if (!loading || isStaleResponse(message.requestId, message.pageKey)) return;
    const statusText = formatProgressStatus(message.progress);
    if (statusText) setStatus(statusText);
  }

  function handleGraphResponse(requestId, requestKey, response) {
    if (isStaleResponse(requestId, requestKey)) return;
    loading = false;
    const errorMessage = extractResponseError(response);
    if (errorMessage) {
      setStatus(errorMessage, "error");
      return;
    }
    loadedPageKey = activePageKey;
    setStatus(formatStatusSummary(response), "info", statusTooltipFor(response));
    renderGraph(response);
  }

  function loadGraph(options) {
    const page = GhDepGraphUrl.parseGitHubPage(location.pathname, location.search);
    if (!page || !shadow || loading) return;
    const forceRefresh = Boolean(options && options.forceRefresh);
    loading = true;
    activePageKey = page.key;
    const requestKey = page.key;
    const requestId = ++loadRequestId;
    updatePanelChrome(page);
    setStatus("Lade Abhängigkeiten von GitHub …");

    chrome.runtime.sendMessage(buildRequestMessage(page, requestId, forceRefresh), (response) => {
      handleGraphResponse(requestId, requestKey, response);
    });
  }

  function removeHost() {
    resetViewportState();
    if (host && host.isConnected) host.remove();
    host = null;
    shadow = null;
    if (activePageKey) resetLoadState("");
  }

  function syncPage() {
    const page = GhDepGraphUrl.parseGitHubPage(location.pathname, location.search);
    if (!page) {
      removeHost();
      return;
    }

    const changedPage = page.key !== activePageKey;
    if (changedPage) resetLoadState(page.key);
    createHost();
    updatePanelChrome(page);

    const panel = byId("panel");
    if (changedPage && panel && !panel.hidden) {
      loadGraph();
    }
  }

  function scheduleSync() {
    if (syncScheduled) return;
    syncScheduled = true;
    requestAnimationFrame(() => {
      syncScheduled = false;
      syncPage();
    });
  }

  function init() {
    const observer = new MutationObserver(scheduleSync);
    observer.observe(document.documentElement, { childList: true, subtree: true });

    const themeObserver = new MutationObserver(syncTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-color-mode"]
    });

    window.addEventListener("mousemove", handleWindowMouseMove);
    window.addEventListener("mouseup", stopPanning);
    window.addEventListener("blur", stopPanning);
    window.addEventListener("popstate", scheduleSync);
    window.addEventListener("pageshow", scheduleSync);
    window.addEventListener("hashchange", scheduleSync);
    document.addEventListener("turbo:load", scheduleSync);
    document.addEventListener("turbo:render", scheduleSync);
    document.addEventListener("pjax:complete", scheduleSync);
    chrome.runtime.onMessage.addListener(handleRuntimeMessage);

    syncPage();
  }

  init();
})();
