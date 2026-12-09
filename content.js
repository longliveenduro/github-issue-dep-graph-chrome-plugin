(() => {
  const HOST_ID = "gh-issue-dependency-graph-host";
  let host;
  let shadow;
  let activeRepoKey = "";
  let loadedRepoKey = "";
  let loading = false;
  let loadRequestId = 0;

  function parseIssueUrl() {
    const match = location.pathname.match(/^\/([^/]+)\/([^/]+)\/issues\/(\d+)\/?$/);
    if (!match) return null;
    return { owner: match[1], name: match[2], number: match[3] };
  }

  function createHost() {
    if (host && host.isConnected) return;
    host = document.getElementById(HOST_ID);
    if (host) {
      shadow = host.shadowRoot;
      loadedRepoKey = "";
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
    shadow.innerHTML = `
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
          position: fixed; right: 18px; bottom: 68px; width: min(900px, calc(100vw - 36px));
          height: min(78vh, 760px); min-height: 330px; display: flex; flex-direction: column;
          background: var(--bg, #fff); color: var(--fg, #1f2328); border: 1px solid var(--border, #d0d7de);
          border-radius: 12px; box-shadow: 0 12px 45px #0005; overflow: hidden;
        }
        .panel[hidden] { display: none; }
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
        .actions { display:flex; gap:7px; }
        .smallbtn { border:1px solid var(--border); background:var(--card); color:var(--fg); border-radius:6px; padding:6px 9px; cursor:pointer; font-size:12px; }
        .smallbtn:hover { filter:brightness(.96); }
        .status { padding:12px 16px; color:var(--muted); font-size:13px; border-bottom:1px solid var(--border); }
        .status.error { color:#cf222e; }
        .viewport { flex:1; overflow:auto; position:relative; background:var(--bg); }
        .canvas { position:relative; min-width:100%; min-height:100%; }
        .edges { position:absolute; left:0; top:0; overflow:visible; pointer-events:none; }
        .node {
          position:absolute; width:196px; min-height:102px; padding:10px 11px; display:flex; flex-direction:column; gap:6px;
          border:1px solid var(--border); border-radius:9px; background:var(--card); color:var(--fg);
          text-decoration:none; box-shadow:0 2px 5px #0001; transition:border-color .12s, transform .12s;
        }
        .node:hover { border-color:#0969da; transform:translateY(-1px); }
        .node.root { border:2px solid #0969da; background:color-mix(in srgb, var(--card) 82%, #0969da 18%); }
        .node-id { color:var(--muted); font:600 11px ui-monospace, SFMono-Regular, monospace; }
        .node-title { font-size:12px; line-height:1.35; font-weight:600; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
        .node-foot { display:flex; gap:6px; align-items:center; margin-top:auto; }
        .state { border-radius:20px; padding:2px 7px; font-size:10px; font-weight:600; background:#dafbe1; color:#116329; }
        .state.open { background:#ddf4ff; color:#0550ae; }
        .state.closed { background:#dafbe1; color:#116329; }
        .state.pr { background:#fbefff; color:#8250df; }
        .legend { display:flex; gap:14px; padding:8px 16px; border-top:1px solid var(--border); color:var(--muted); font-size:11px; }
        .legend span { display:inline-flex; align-items:center; gap:5px; }
        .dot { width:8px;height:8px;border-radius:50%;background:#0969da;display:inline-block; }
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
          <div class="heading"><strong>Issue-Abhängigkeiten</strong><span class="meta" id="meta">GitHub blocked-by + blocking</span></div>
          <div class="actions">
            <button class="smallbtn" id="reload" type="button" title="Neu laden">Neu laden</button>
            <button class="smallbtn" id="close" type="button" title="Schließen">Schließen</button>
          </div>
        </header>
        <div class="status" id="status">Öffne den Graphen, um Abhängigkeiten zu laden.</div>
        <div class="viewport" id="viewport"><div class="canvas" id="canvas"></div></div>
        <div class="legend"><span><i class="dot"></i> Aktuelles Issue</span><span>Blocker oben · blockierte Issues unten · Pfeile zeigen vom Blocker zum blockierten Issue.</span></div>
        <div class="settings-note">Private Repositories: Token über das Erweiterungssymbol in Chrome hinterlegen.</div>
      </section>
    `;
    // Appending to <html> keeps the launcher independent from GitHub's page layout.
    document.documentElement.appendChild(host);
    loadedRepoKey = "";

    shadow.getElementById("launcher").addEventListener("click", () => {
      const panel = shadow.getElementById("panel");
      panel.hidden = !panel.hidden;
      if (!panel.hidden && loadedRepoKey !== activeRepoKey) loadGraph();
    });
    shadow.getElementById("close").addEventListener("click", () => {
      shadow.getElementById("panel").hidden = true;
    });
    shadow.getElementById("reload").addEventListener("click", loadGraph);
  }

  function setStatus(message, kind = "normal") {
    const status = shadow.getElementById("status");
    status.textContent = message;
    status.className = `status${kind === "error" ? " error" : ""}`;
  }

  function makeNodeCard(node, left, top, rootId) {
    const link = document.createElement("a");
    link.className = `node${node.id === rootId ? " root" : ""}`;
    link.href = node.htmlUrl;
    link.style.left = `${left}px`;
    link.style.top = `${top}px`;
    link.title = `${node.owner}/${node.repo}#${node.number} – ${node.title}`;

    const id = document.createElement("span");
    id.className = "node-id";
    id.textContent = `${node.owner}/${node.repo}#${node.number}`;

    const title = document.createElement("span");
    title.className = "node-title";
    title.textContent = node.title;

    const foot = document.createElement("span");
    foot.className = "node-foot";
    const state = document.createElement("span");
    state.className = `state ${node.isPullRequest ? "pr" : node.state}`;
    state.textContent = node.isPullRequest ? "Pull Request" : (node.state === "closed" ? "Geschlossen" : "Offen");
    foot.appendChild(state);
    if (node.id === rootId) {
      const current = document.createElement("span");
      current.className = "node-id";
      current.textContent = "AKTUELL";
      foot.appendChild(current);
    }
    link.append(id, title, foot);
    return link;
  }

  function renderGraph(data) {
    const canvas = shadow.getElementById("canvas");
    canvas.replaceChildren();
    const nodes = data.nodes || [];
    const edges = data.edges || [];
    if (nodes.length === 1 && edges.length === 0) {
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "Für dieses Issue wurden keine Abhängigkeiten in beide Richtungen gefunden.";
      canvas.appendChild(empty);
      return;
    }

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

    const cardWidth = 196;
    const cardHeight = 102;
    const horizontalGap = 34;
    const verticalGap = 76;
    const maxCount = Math.max(...Array.from(levels.values()).map((items) => items.length));
    const levelCount = maxDepth - minDepth + 1;
    const width = Math.max(660, 44 + maxCount * (cardWidth + horizontalGap));
    const height = Math.max(260, 44 + levelCount * (cardHeight + verticalGap));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const positions = new Map();
    for (const [depth, items] of levels.entries()) {
      const rowWidth = items.length * cardWidth + (items.length - 1) * horizontalGap;
      const startX = Math.max(22, (width - rowWidth) / 2);
      const y = 22 + (depth - minDepth) * (cardHeight + verticalGap);
      items.forEach((node, index) => {
        const x = startX + index * (cardWidth + horizontalGap);
        positions.set(node.id, { x, y });
      });
    }

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.classList.add("edges");
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const defs = document.createElementNS(svgNS, "defs");
    const marker = document.createElementNS(svgNS, "marker");
    marker.setAttribute("id", "gh-dep-arrow");
    marker.setAttribute("markerWidth", "8");
    marker.setAttribute("markerHeight", "8");
    marker.setAttribute("refX", "6");
    marker.setAttribute("refY", "3");
    marker.setAttribute("orient", "auto");
    const arrow = document.createElementNS(svgNS, "path");
    arrow.setAttribute("d", "M0,0 L0,6 L7,3 z");
    arrow.setAttribute("fill", "#8c959f");
    marker.appendChild(arrow);
    defs.appendChild(marker);
    svg.appendChild(defs);

    for (const edge of edges) {
      const from = positions.get(edge.from);
      const to = positions.get(edge.to);
      if (!from || !to) continue;
      const x1 = from.x + cardWidth / 2;
      const y1 = from.y + cardHeight;
      const x2 = to.x + cardWidth / 2;
      const y2 = to.y;
      const path = document.createElementNS(svgNS, "path");
      const midY = (y1 + y2) / 2;
      path.setAttribute("d", `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "#8c959f");
      path.setAttribute("stroke-width", "2");
      path.setAttribute("marker-end", "url(#gh-dep-arrow)");
      svg.appendChild(path);
    }
    canvas.appendChild(svg);

    for (const node of nodes) {
      const pos = positions.get(node.id);
      canvas.appendChild(makeNodeCard(node, pos.x, pos.y, data.rootId));
    }
  }

  function loadGraph() {
    const repo = parseIssueUrl();
    if (!repo || !shadow || loading) return;
    loading = true;
    activeRepoKey = `${repo.owner}/${repo.name}#${repo.number}`;
    const requestKey = activeRepoKey;
    const requestId = ++loadRequestId;
    setStatus("Lade Abhängigkeiten von GitHub …");
    shadow.getElementById("meta").textContent = activeRepoKey;

    chrome.runtime.sendMessage({ type: "LOAD_DEPENDENCY_GRAPH", repo }, (response) => {
      // Ignore late responses from an Issue page we have already navigated away from.
      if (requestId !== loadRequestId || requestKey !== activeRepoKey || !shadow) return;
      loading = false;
      if (chrome.runtime.lastError) {
        setStatus(`Erweiterungsfehler: ${chrome.runtime.lastError.message}`, "error");
        return;
      }
      if (!response || !response.ok) {
        setStatus(response?.error || "Die Abhängigkeiten konnten nicht geladen werden.", "error");
        return;
      }
      loadedRepoKey = activeRepoKey;
      const count = response.nodes.length;
      const edgeCount = response.edges.length;
      const blockers = response.blockedByCount ?? 0;
      const blocked = response.blockingCount ?? 0;
      setStatus(`${count} Issues · ${blockers} blockieren dieses Ticket · ${blocked} werden davon blockiert · ${edgeCount} Kanten${response.truncated ? " · Darstellung gekürzt (Limit erreicht)" : ""}`);
      renderGraph(response);
    });
  }

  function syncPage() {
    const repo = parseIssueUrl();
    if (!repo) {
      if (host && host.isConnected) host.remove();
      if (activeRepoKey) {
        activeRepoKey = "";
        loadedRepoKey = "";
        loading = false;
        loadRequestId += 1;
      }
      host = null;
      shadow = null;
      return;
    }

    const nextKey = `${repo.owner}/${repo.name}#${repo.number}`;
    const changedIssue = nextKey !== activeRepoKey;
    if (changedIssue) {
      activeRepoKey = nextKey;
      loadedRepoKey = "";
      loading = false;
      loadRequestId += 1;
    }

    // GitHub replaces parts of the document during Turbo navigation. Re-create
    // the launcher if that replacement detached our host, even if the URL did
    // not change (the cause of the first-load/reload-only button bug).
    createHost();

    if (changedIssue && shadow && !shadow.getElementById("panel").hidden) {
      loadGraph();
    }
  }

  function init() {
    // Observe all GitHub pages, not just URLs that are Issues at initial load.
    // GitHub is a SPA, so a user can navigate into an Issue without a full reload.
    const observer = new MutationObserver(() => syncPage());
    observer.observe(document.documentElement, { childList: true, subtree: true });

    window.addEventListener("popstate", syncPage);
    window.addEventListener("pageshow", syncPage);
    window.addEventListener("hashchange", syncPage);
    document.addEventListener("turbo:load", syncPage);
    document.addEventListener("turbo:render", syncPage);
    document.addEventListener("pjax:complete", syncPage);

    syncPage();
  }

  init();
})();
