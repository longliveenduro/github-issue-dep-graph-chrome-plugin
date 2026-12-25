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
        background: var(--bg, #fff); color: var(--fg, #1f2328); border: 1px solid var(--border, #d0d7de);
        border-radius: 12px; box-shadow: 0 12px 45px #0005; overflow: hidden;
      }
      .panel[hidden], .smallbtn[hidden], .isolated-section[hidden], .legend-root[hidden] { display: none; }
      @media (prefers-color-scheme: dark) {
        .panel { --bg: #0d1117; --fg: #e6edf3; --border: #30363d; --muted: #8b949e; --card: #161b22; --line: #484f58; }
      }
      @media (prefers-color-scheme: light) {
        .panel { --bg: #fff; --fg: #1f2328; --border: #d0d7de; --muted: #59636e; --card: #f6f8fa; --line: #afb8c1; }
      }
      .topbar { display:flex; align-items:center; gap:12px; padding:14px 16px; border-bottom:1px solid var(--border); }
      .heading { min-width:0; flex:1; }
      .heading strong { display:block; font-size:14px; }
      .meta { display:block; margin-top:3px; color:var(--muted); font-size:12px; overflow-wrap:anywhere; }
      .actions { display:flex; gap:7px; flex-wrap:wrap; justify-content:flex-end; }
      .smallbtn { border:1px solid var(--border); background:var(--card); color:var(--fg); border-radius:6px; padding:6px 9px; cursor:pointer; font-size:12px; }
      .smallbtn:hover { filter:brightness(.96); }
      .smallbtn[aria-pressed="true"] { border-color:#0969da; color:#0969da; }
      .status { padding:12px 16px; color:var(--muted); font-size:13px; border-bottom:1px solid var(--border); }
      .status.error { color:#cf222e; }
      .viewport { flex:1; overflow:auto; position:relative; background:var(--bg); }
      .canvas { position:relative; min-width:100%; min-height:220px; }
      .edges { position:absolute; left:0; top:0; overflow:visible; pointer-events:none; }
      .node {
        position:absolute; width:196px; min-height:102px; padding:10px 11px; display:flex; flex-direction:column; gap:6px;
        border:1px solid var(--border); border-radius:9px; background:var(--card); color:var(--fg);
        text-decoration:none; box-shadow:0 2px 5px #0001; transition:border-color .12s, transform .12s;
      }
      .node:hover { border-color:#0969da; transform:translateY(-1px); }
      .node.root { border:2px solid #0969da; background:color-mix(in srgb, var(--card) 82%, #0969da 18%); }
      .node.context { border-style:dashed; opacity:.9; }
      .node.static { position:static; width:auto; }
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
      .dot { width:8px; height:8px; border-radius:50%; background:#0969da; display:inline-block; }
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
          <button class="smallbtn" id="toggle-isolated" type="button" hidden aria-pressed="false">Isolierte anzeigen (0)</button>
          <button class="smallbtn" id="reload" type="button" title="Neu laden">Neu laden</button>
          <button class="smallbtn" id="close" type="button" title="Schließen">Schließen</button>
        </div>
      </header>
      <div class="status" id="status">${INITIAL_STATUS}</div>
      <div class="viewport" id="viewport">
        <div class="canvas" id="canvas"></div>
        <section class="isolated-section" id="isolated-section" hidden>
          <h3 class="isolated-title" id="isolated-title">Issues ohne Abhängigkeiten</h3>
          <div class="isolated-grid" id="isolated-grid"></div>
        </section>
      </div>
      <div class="legend">
        <span class="legend-root" id="legend-root"><i class="dot"></i> Aktuelles Issue</span>
        <span id="legend-text">${DETAIL_LEGEND}</span>
      </div>
      <div class="settings-note">Private Repositories: Token über das Erweiterungssymbol in Chrome hinterlegen.</div>
    </section>
  `;

  let host;
  let shadow;
  let activePageKey = "";
  let loadedPageKey = "";
  let loading = false;
  let loadRequestId = 0;
  let syncScheduled = false;
  let showIsolated = false;
  let lastIsolatedNodes = [];

  function byId(id) {
    return shadow ? shadow.getElementById(id) : null;
  }

  function clearRenderedGraph() {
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

  function attachPanelEvents() {
    byId("launcher").addEventListener("click", () => {
      const panel = byId("panel");
      panel.hidden = !panel.hidden;
      if (!panel.hidden && loadedPageKey !== activePageKey) loadGraph();
    });
    byId("close").addEventListener("click", () => {
      byId("panel").hidden = true;
    });
    byId("reload").addEventListener("click", loadGraph);
    byId("toggle-isolated").addEventListener("click", () => {
      showIsolated = !showIsolated;
      updateIsolatedToggle();
      renderIsolatedSection();
    });
  }

  function createHost() {
    if (host && host.isConnected) return;
    host = document.getElementById(HOST_ID);
    if (host) {
      shadow = host.shadowRoot;
      loadedPageKey = "";
      if (shadow) return;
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

  function createEdgeSvg(width, height, edges, positions) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.classList.add("edges");
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

    const defs = document.createElementNS(SVG_NS, "defs");
    const marker = document.createElementNS(SVG_NS, "marker");
    marker.setAttribute("id", "gh-dep-arrow");
    marker.setAttribute("markerWidth", "8");
    marker.setAttribute("markerHeight", "8");
    marker.setAttribute("refX", "6");
    marker.setAttribute("refY", "3");
    marker.setAttribute("orient", "auto");
    const arrow = document.createElementNS(SVG_NS, "path");
    arrow.setAttribute("d", "M0,0 L0,6 L7,3 z");
    arrow.setAttribute("fill", "#8c959f");
    marker.appendChild(arrow);
    defs.appendChild(marker);
    svg.appendChild(defs);

    for (const edge of edges) {
      const fromPos = positions.get(edge.from);
      const toPos = positions.get(edge.to);
      if (!fromPos || !toPos) continue;
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", GhDepGraphLayout.edgePath(fromPos, toPos));
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "#8c959f");
      path.setAttribute("stroke-width", "2");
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

  function renderGraph(data) {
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
  }

  function formatLoadModeSuffix(response) {
    if (response.apiMode === "graphql") return " · Modus: GraphQL-Batch";
    if (response.fallbackUsed) return " · Modus: REST-Fallback (GraphQL fehlgeschlagen)";
    return "";
  }

  function formatStatusSummary(response) {
    const modeSuffix = formatLoadModeSuffix(response);
    const truncatedSuffix = response.truncated ? " · Darstellung gekürzt (Limit erreicht)" : "";
    if (response.mode === "list") {
      return `${response.listedCount} Issues im Filter · ${response.connectedCount} im Graphen (${response.contextCount} Kontext) · ${response.isolatedCount} ohne Abhängigkeiten · ${response.edges.length} Kanten${modeSuffix}${truncatedSuffix}`;
    }
    const blockers = response.blockedByCount || 0;
    const blocked = response.blockingCount || 0;
    return `${response.nodes.length} Issues · ${blockers} blockieren dieses Ticket · ${blocked} werden davon blockiert · ${response.edges.length} Kanten${modeSuffix}${truncatedSuffix}`;
  }

  function buildRequestMessage(page) {
    if (page.mode === "list") {
      return {
        type: "LOAD_LIST_DEPENDENCY_GRAPH",
        repo: { owner: page.owner, name: page.name, query: page.query }
      };
    }
    return {
      type: "LOAD_DEPENDENCY_GRAPH",
      repo: { owner: page.owner, name: page.name, number: page.number }
    };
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

  function fallbackTooltipFor(response) {
    if (response.fallbackUsed && response.fallbackReason) {
      return `GraphQL-Fehler: ${response.fallbackReason}`;
    }
    return "";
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
    setStatus(formatStatusSummary(response), "info", fallbackTooltipFor(response));
    renderGraph(response);
  }

  function loadGraph() {
    const page = GhDepGraphUrl.parseGitHubPage(location.pathname, location.search);
    if (!page || !shadow || loading) return;
    loading = true;
    activePageKey = page.key;
    const requestKey = page.key;
    const requestId = ++loadRequestId;
    updatePanelChrome(page);
    setStatus("Lade Abhängigkeiten von GitHub …");

    chrome.runtime.sendMessage(buildRequestMessage(page), (response) => {
      handleGraphResponse(requestId, requestKey, response);
    });
  }

  function removeHost() {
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

    window.addEventListener("popstate", scheduleSync);
    window.addEventListener("pageshow", scheduleSync);
    window.addEventListener("hashchange", scheduleSync);
    document.addEventListener("turbo:load", scheduleSync);
    document.addEventListener("turbo:render", scheduleSync);
    document.addEventListener("pjax:complete", scheduleSync);

    syncPage();
  }

  init();
})();
