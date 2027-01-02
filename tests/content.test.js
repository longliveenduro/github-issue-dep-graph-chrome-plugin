const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createContentEnv,
  makeNode,
  makeListResponse,
  makeDetailResponse
} = require("./helpers/content-harness.js");

const INITIAL_STATUS = "Öffne den Graphen, um Abhängigkeiten zu laden.";

function createManagedEnv(t, options) {
  const env = createContentEnv(options);
  t.after(() => env.destroy());
  return env;
}

function sampleConnectedListResponse(query) {
  return makeListResponse({
    query: query || "",
    nodes: [makeNode(1), makeNode(2)],
    edges: [{ from: "octocat/hello-world#1", to: "octocat/hello-world#2" }],
    isolatedNodes: [makeNode(3), makeNode(4)]
  });
}

test("injects launcher with list chrome on repository issues list page", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  assert.ok(env.getHost());
  assert.equal(env.byId("launcher").textContent, "Abhängigkeiten");
  assert.equal(env.byId("panel").hidden, true);
  assert.equal(env.byId("heading-title").textContent, "Issue-Abhängigkeiten (Übersicht)");
  assert.equal(env.byId("meta").textContent, "octocat/hello-world · Standardfilter: Offene Issues");
  assert.equal(env.byId("legend-root").hidden, true);
  assert.equal(env.byId("toggle-isolated").hidden, false);
  assert.equal(env.sentMessages.length, 0);
});

test("injects launcher with detail chrome on issue detail page", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues/42"
  });

  assert.ok(env.getHost());
  assert.equal(env.byId("heading-title").textContent, "Issue-Abhängigkeiten");
  assert.equal(env.byId("meta").textContent, "octocat/hello-world#42");
  assert.equal(env.byId("legend-root").hidden, false);
  assert.equal(env.byId("toggle-isolated").hidden, true);
  assert.equal(env.sentMessages.length, 0);
});

test("does not inject host on unsupported or reserved GitHub pages", (t) => {
  const unsupportedUrls = [
    "https://github.com/octocat/hello-world/pulls",
    "https://github.com/octocat/hello-world/issues/new",
    "https://github.com/orgs/my-org/issues"
  ];

  for (const url of unsupportedUrls) {
    const env = createManagedEnv(t, { url });
    assert.equal(env.getHost(), null, `expected no host for ${url}`);
  }
});

test("removes host on navigation away and re-inserts on navigation back or DOM removal", async (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  assert.ok(env.getHost());
  await env.navigate("/octocat/hello-world/pulls");
  assert.equal(env.getHost(), null);

  await env.navigate("/octocat/hello-world/issues/7");
  assert.ok(env.getHost());
  assert.equal(env.byId("meta").textContent, "octocat/hello-world#7");

  env.getHost().remove();
  await env.flushAll();
  assert.ok(env.getHost());
  assert.equal(env.byId("meta").textContent, "octocat/hello-world#7");
});

test("caches loaded graph across panel close/reopen and deduplicates in-flight reload", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  env.byId("launcher").click();
  assert.equal(env.byId("panel").hidden, false);
  assert.equal(env.sentMessages.length, 1);
  assert.deepEqual(env.sentMessages[0], {
    type: "LOAD_LIST_DEPENDENCY_GRAPH",
    repo: { owner: "octocat", name: "hello-world", query: "" },
    requestId: 2,
    pageKey: "list:octocat/hello-world?q="
  });

  env.pendingRequests[0].respond(sampleConnectedListResponse());
  env.byId("close").click();
  assert.equal(env.byId("panel").hidden, true);

  env.byId("launcher").click();
  assert.equal(env.sentMessages.length, 1);

  env.byId("reload").click();
  assert.equal(env.sentMessages.length, 2);
  env.byId("reload").click();
  assert.equal(env.sentMessages.length, 2);
});

test("filter change while panel is open resets DOM and reloads via turbo:load, popstate, and mutation", async (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  env.byId("launcher").click();
  env.pendingRequests[0].respond(sampleConnectedListResponse());
  env.byId("toggle-isolated").click();
  assert.equal(env.byId("canvas").querySelectorAll("a.node").length, 2);
  assert.equal(env.byId("isolated-section").hidden, false);

  await env.navigate("/octocat/hello-world/issues?q=label%3Abug", "turbo:load");
  assert.equal(env.byId("meta").textContent, "octocat/hello-world · Filter: label:bug");
  assert.equal(env.byId("canvas").children.length, 0);
  assert.equal(env.byId("isolated-section").hidden, true);
  assert.equal(env.sentMessages.length, 2);
  assert.equal(env.sentMessages[1].repo.query, "label:bug");

  await env.navigate("/octocat/hello-world/issues?q=is%3Aclosed", "popstate");
  assert.equal(env.sentMessages.length, 3);
  assert.equal(env.sentMessages[2].repo.query, "is:closed");

  await env.navigate("/octocat/hello-world/issues?q=assignee%3Aoctocat", "mutation");
  assert.equal(env.sentMessages.length, 4);
  assert.equal(env.sentMessages[3].repo.query, "assignee:octocat");
});

test("filter change while panel is closed clears stale DOM and defers loading until reopened", async (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  env.byId("launcher").click();
  env.pendingRequests[0].respond(sampleConnectedListResponse());
  env.byId("toggle-isolated").click();
  env.byId("close").click();

  await env.navigate("/octocat/hello-world/issues?q=is%3Aclosed", "turbo:load");
  assert.equal(env.sentMessages.length, 1);
  assert.equal(env.byId("canvas").children.length, 0);
  assert.equal(env.byId("isolated-section").hidden, true);
  assert.equal(env.byId("status").textContent, INITIAL_STATUS);
  assert.equal(env.byId("meta").textContent, "octocat/hello-world · Filter: is:closed");

  env.byId("launcher").click();
  assert.equal(env.sentMessages.length, 2);
  assert.equal(env.sentMessages[1].repo.query, "is:closed");
});

test("ignores stale response after SPA filter change and renders only the active request", async (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  env.byId("launcher").click();
  await env.navigate("/octocat/hello-world/issues?q=label%3Abug", "turbo:load");
  assert.equal(env.pendingRequests.length, 2);

  env.pendingRequests[0].respond(makeListResponse({ nodes: [makeNode(99)], edges: [] }));
  assert.equal(env.byId("canvas").children.length, 0);
  assert.match(env.byId("status").textContent, /Lade Abhängigkeiten/);

  env.pendingRequests[1].respond(makeListResponse({
    query: "label:bug",
    nodes: [makeNode(10), makeNode(11)],
    edges: [{ from: "octocat/hello-world#10", to: "octocat/hello-world#11" }]
  }));
  const cardIds = Array.from(env.byId("canvas").querySelectorAll(".node-id")).map((el) => el.textContent);
  assert.deepEqual(cardIds, ["octocat/hello-world#10", "octocat/hello-world#11"]);
});

test("switches from list mode to detail mode on open panel and hides isolated section", async (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  env.byId("launcher").click();
  env.pendingRequests[0].respond(sampleConnectedListResponse());
  env.byId("toggle-isolated").click();
  assert.equal(env.byId("isolated-section").hidden, false);

  await env.navigate("/octocat/hello-world/issues/12", "turbo:load");
  assert.equal(env.byId("heading-title").textContent, "Issue-Abhängigkeiten");
  assert.equal(env.byId("meta").textContent, "octocat/hello-world#12");
  assert.equal(env.byId("toggle-isolated").hidden, true);
  assert.equal(env.byId("isolated-section").hidden, true);
  assert.equal(env.byId("legend-root").hidden, false);
  assert.deepEqual(env.sentMessages[1], {
    type: "LOAD_DEPENDENCY_GRAPH",
    repo: { owner: "octocat", name: "hello-world", number: "12" },
    requestId: 4,
    pageKey: "issue:octocat/hello-world#12"
  });
});

test("toggles isolated issues without making additional API requests", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  env.byId("launcher").click();
  env.pendingRequests[0].respond(sampleConnectedListResponse());

  const toggle = env.byId("toggle-isolated");
  assert.equal(toggle.textContent, "Isolierte anzeigen (2)");
  assert.equal(toggle.getAttribute("aria-pressed"), "false");
  assert.equal(env.byId("isolated-section").hidden, true);

  toggle.click();
  assert.equal(toggle.textContent, "Isolierte ausblenden (2)");
  assert.equal(toggle.getAttribute("aria-pressed"), "true");
  assert.equal(env.byId("isolated-section").hidden, false);
  assert.equal(env.byId("isolated-title").textContent, "Issues ohne Abhängigkeiten (2)");
  assert.equal(env.byId("isolated-grid").querySelectorAll("a.node.static").length, 2);
  assert.equal(env.sentMessages.length, 1);

  toggle.click();
  assert.equal(toggle.textContent, "Isolierte anzeigen (2)");
  assert.equal(toggle.getAttribute("aria-pressed"), "false");
  assert.equal(env.byId("isolated-section").hidden, true);
  assert.equal(env.byId("isolated-grid").children.length, 0);
  assert.equal(env.sentMessages.length, 1);
});

test("shows isolated issues even when list graph has no connected nodes", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  env.byId("launcher").click();
  env.pendingRequests[0].respond(makeListResponse({
    nodes: [],
    edges: [],
    isolatedNodes: [makeNode(5)]
  }));

  assert.equal(
    env.byId("canvas").querySelector(".empty").textContent,
    "Für den aktuellen Filter wurden keine Issues mit Abhängigkeiten gefunden."
  );
  env.byId("toggle-isolated").click();
  assert.equal(env.byId("isolated-section").hidden, false);
  assert.equal(env.byId("isolated-grid").querySelectorAll("a.node.static").length, 1);
  assert.equal(env.sentMessages.length, 1);
});

test("renders context, external, PR, and state badges along with SVG edges in list mode", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  env.byId("launcher").click();
  env.pendingRequests[0].respond(makeListResponse({
    nodes: [
      makeNode(1, { state: "open", inFilter: true, isExternal: false }),
      makeNode(2, { state: "closed", inFilter: false, isExternal: false }),
      makeNode(9, {
        owner: "ext",
        repo: "lib",
        state: "open",
        inFilter: false,
        isExternal: true,
        isPullRequest: true
      })
    ],
    edges: [
      { from: "octocat/hello-world#2", to: "octocat/hello-world#1" },
      { from: "octocat/hello-world#1", to: "ext/lib#9" }
    ]
  }));

  const cards = env.byId("canvas").querySelectorAll("a.node");
  assert.equal(cards.length, 3);
  assert.equal(cards[0].classList.contains("context"), false);
  assert.equal(cards[0].querySelector(".state.open").textContent, "Offen");
  assert.equal(cards[0].querySelector(".badge"), null);

  assert.equal(cards[1].classList.contains("context"), true);
  assert.equal(cards[1].querySelector(".state.closed").textContent, "Geschlossen");
  assert.equal(cards[1].querySelector(".badge").textContent, "Kontext");

  assert.equal(cards[2].classList.contains("context"), true);
  assert.equal(cards[2].querySelector(".state.pr").textContent, "Pull Request");
  assert.equal(cards[2].querySelector(".badge").textContent, "Extern");

  const svg = env.byId("canvas").querySelector("svg.edges");
  assert.ok(svg);
  assert.ok(svg.querySelector("marker#gh-dep-arrow"));
  const edgePaths = Array.from(svg.children).filter((el) => el.tagName.toLowerCase() === "path");
  assert.equal(edgePaths.length, 2);
});

test("renders root marker, AKTUELL label, and truncation summary in detail mode", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues/42"
  });

  env.byId("launcher").click();
  env.pendingRequests[0].respond(makeDetailResponse({
    rootId: "octocat/hello-world#42",
    nodes: [
      makeNode(41, { depth: -1 }),
      makeNode(42, { depth: 0 }),
      makeNode(43, { depth: 1 })
    ],
    edges: [
      { from: "octocat/hello-world#41", to: "octocat/hello-world#42" },
      { from: "octocat/hello-world#42", to: "octocat/hello-world#43" }
    ],
    truncated: true
  }));

  const rootCard = env.byId("canvas").querySelector("a.node.root");
  assert.ok(rootCard);
  assert.match(rootCard.querySelector(".node-foot").textContent, /AKTUELL/);
  assert.equal(
    env.byId("status").textContent,
    "3 Issues · 1 blockieren dieses Ticket · 1 werden davon blockiert · 2 Kanten · Darstellung gekürzt (Limit erreicht)"
  );
});

test("displays API errors without caching failed load and clears stale graph on filter change error", async (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  env.byId("launcher").click();
  env.pendingRequests[0].respond({ ok: false, error: "GitHub-API-Limit erreicht." });
  assert.equal(env.byId("status").className, "status error");
  assert.equal(env.byId("status").textContent, "GitHub-API-Limit erreicht.");

  env.byId("close").click();
  env.byId("launcher").click();
  assert.equal(env.sentMessages.length, 2);

  env.pendingRequests[1].respond(sampleConnectedListResponse());
  assert.equal(env.byId("canvas").querySelectorAll("a.node").length, 2);

  await env.navigate("/octocat/hello-world/issues?q=bad%3Aquery", "turbo:load");
  env.pendingRequests[2].respond({ ok: false, error: "Ungültige Suchanfrage." });
  assert.equal(env.byId("status").className, "status error");
  assert.equal(env.byId("status").textContent, "Ungültige Suchanfrage.");
  assert.equal(env.byId("canvas").children.length, 0);
  assert.equal(env.byId("isolated-section").hidden, true);
});

test("displays fallback error for empty response and runtime.lastError", (t) => {
  const envMissing = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });
  envMissing.byId("launcher").click();
  envMissing.pendingRequests[0].respond(undefined);
  assert.equal(envMissing.byId("status").className, "status error");
  assert.equal(
    envMissing.byId("status").textContent,
    "Die Abhängigkeiten konnten nicht geladen werden."
  );

  const envRuntime = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });
  envRuntime.byId("launcher").click();
  envRuntime.pendingRequests[0].respond(undefined, "Service worker unavailable");
  assert.equal(envRuntime.byId("status").className, "status error");
  assert.equal(
    envRuntime.byId("status").textContent,
    "Erweiterungsfehler: Service worker unavailable"
  );
});

test("displays empty state message on issue detail page without dependencies", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues/42"
  });

  env.byId("launcher").click();
  env.pendingRequests[0].respond(makeDetailResponse({
    rootId: "octocat/hello-world#42",
    nodes: [makeNode(42, { depth: 0 })],
    edges: []
  }));

  assert.equal(
    env.byId("canvas").querySelector(".empty").textContent,
    "Für dieses Issue wurden keine Abhängigkeiten in beide Richtungen gefunden."
  );
});

test("displays GraphQL-Batch mode indicator in list and detail status", (t) => {
  const listEnv = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });
  listEnv.byId("launcher").click();
  listEnv.pendingRequests[0].respond(makeListResponse({
    nodes: [makeNode(1), makeNode(2)],
    edges: [{ from: "octocat/hello-world#1", to: "octocat/hello-world#2" }],
    apiMode: "graphql",
    fallbackUsed: false
  }));
  assert.match(listEnv.byId("status").textContent, /· Modus: GraphQL-Batch$/);
  assert.equal(listEnv.byId("status").title, "");

  const detailEnv = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues/42"
  });
  detailEnv.byId("launcher").click();
  detailEnv.pendingRequests[0].respond(makeDetailResponse({
    rootId: "octocat/hello-world#42",
    nodes: [makeNode(42, { depth: 0 })],
    edges: [],
    apiMode: "graphql",
    fallbackUsed: false
  }));
  assert.match(detailEnv.byId("status").textContent, /· Modus: GraphQL-Batch$/);
});

test("displays REST-Fallback status with tooltip reason and clears tooltip on next normal load", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });
  env.byId("launcher").click();
  env.pendingRequests[0].respond(makeListResponse({
    nodes: [makeNode(1)],
    edges: [],
    apiMode: "rest",
    fallbackUsed: true,
    fallbackReason: "API rate limit exceeded"
  }));
  assert.match(env.byId("status").textContent, /· Modus: REST-Fallback \(GraphQL fehlgeschlagen\)/);
  assert.equal(env.byId("status").title, "GraphQL-Fehler: API rate limit exceeded");

  env.byId("reload").click();
  env.pendingRequests[1].respond(makeListResponse({
    nodes: [makeNode(1)],
    edges: [],
    apiMode: "graphql",
    fallbackUsed: false
  }));
  assert.match(env.byId("status").textContent, /· Modus: GraphQL-Batch$/);
  assert.equal(env.byId("status").title, "");
});

test("displays manual REST indicator in list and detail mode and omits it for automatic REST", (t) => {
  const listEnv = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });
  listEnv.byId("launcher").click();
  listEnv.pendingRequests[0].respond(makeListResponse({
    nodes: [makeNode(1)],
    edges: [],
    apiMode: "rest",
    fallbackUsed: false,
    manualRest: true
  }));
  assert.match(listEnv.byId("status").textContent, /· Modus: REST \(manuell\)$/);

  listEnv.byId("reload").click();
  listEnv.pendingRequests[1].respond(makeListResponse({
    nodes: [makeNode(1)],
    edges: [],
    apiMode: "rest",
    fallbackUsed: false,
    manualRest: false
  }));
  assert.doesNotMatch(listEnv.byId("status").textContent, /Modus:/);

  const detailEnv = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues/42"
  });
  detailEnv.byId("launcher").click();
  detailEnv.pendingRequests[0].respond(makeDetailResponse({
    rootId: "octocat/hello-world#42",
    nodes: [makeNode(42, { depth: 0 })],
    edges: [],
    apiMode: "rest",
    fallbackUsed: false,
    manualRest: true
  }));
  assert.match(detailEnv.byId("status").textContent, /· Modus: REST \(manuell\)$/);
});

function setViewportSize(viewport, width, height) {
  Object.defineProperty(viewport, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(viewport, "clientHeight", { value: height, configurable: true });
}

function getCard(env, id) {
  return env.byId("canvas").querySelector(`a.node[data-node-id="${id}"]`);
}

function getEdge(env, key) {
  return env.byId("canvas").querySelector(`path.edge[data-edge-key="${key}"]`);
}

function sampleChainListResponse() {
  return makeListResponse({
    nodes: [makeNode(1), makeNode(2), makeNode(3), makeNode(4), makeNode(5), makeNode(6)],
    edges: [
      { from: "octocat/hello-world#1", to: "octocat/hello-world#2" },
      { from: "octocat/hello-world#2", to: "octocat/hello-world#3" },
      { from: "octocat/hello-world#3", to: "octocat/hello-world#4" },
      { from: "octocat/hello-world#5", to: "octocat/hello-world#6" }
    ],
    isolatedNodes: [makeNode(99)]
  });
}

function clickButtonRepeatedly(btn, times) {
  for (let i = 0; i < times; i += 1) btn.click();
}

test("zoom controls stay disabled before load and on empty state, step/reset/bound cleanly, and reset on reload", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });

  assert.equal(env.byId("zoom-out").disabled, true);
  assert.equal(env.byId("zoom-reset").disabled, true);
  assert.equal(env.byId("zoom-in").disabled, true);
  assert.equal(env.byId("zoom-fit").disabled, true);

  env.byId("launcher").click();
  env.pendingRequests[0].respond(sampleConnectedListResponse());

  assert.equal(env.byId("zoom-reset").textContent, "100%");
  assert.equal(env.byId("zoom-out").disabled, false);
  assert.equal(env.byId("zoom-in").disabled, false);
  assert.equal(env.byId("canvas").style.transform, "scale(1)");
  const baseWidth = Number.parseFloat(env.byId("canvas").style.width);
  assert.equal(env.byId("canvas-stage").style.width, `${Math.round(baseWidth)}px`);

  env.byId("zoom-in").click();
  assert.equal(env.byId("zoom-reset").textContent, "125%");
  assert.equal(env.byId("canvas").style.transform, "scale(1.25)");
  assert.equal(env.byId("canvas-stage").style.width, `${Math.round(baseWidth * 1.25)}px`);

  clickButtonRepeatedly(env.byId("zoom-in"), 5);
  assert.equal(env.byId("zoom-reset").textContent, "200%");
  assert.equal(env.byId("zoom-in").disabled, true);

  env.byId("zoom-reset").click();
  assert.equal(env.byId("zoom-reset").textContent, "100%");
  assert.equal(env.byId("zoom-in").disabled, false);

  clickButtonRepeatedly(env.byId("zoom-out"), 6);
  assert.equal(env.byId("zoom-reset").textContent, "25%");
  assert.equal(env.byId("zoom-out").disabled, true);

  env.byId("reload").click();
  env.pendingRequests[1].respond(makeListResponse({ nodes: [], edges: [] }));
  assert.equal(env.byId("zoom-reset").textContent, "100%");
  assert.equal(env.byId("zoom-out").disabled, true);
  assert.equal(env.byId("zoom-fit").disabled, true);
  assert.equal(env.byId("viewport").classList.contains("pannable"), false);
});

test("fit-to-view scales large graphs down, caps small graphs at 100%, and resets scroll", (t) => {
  const detailEnv = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues/42"
  });
  detailEnv.byId("launcher").click();
  detailEnv.pendingRequests[0].respond(makeDetailResponse({
    rootId: "octocat/hello-world#42",
    nodes: [
      makeNode(1, { depth: -1 }),
      makeNode(2, { depth: -1 }),
      makeNode(3, { depth: -1 }),
      makeNode(4, { depth: -1 }),
      makeNode(5, { depth: -1 }),
      makeNode(42, { depth: 0 })
    ],
    edges: [{ from: "octocat/hello-world#1", to: "octocat/hello-world#42" }]
  }));

  const viewport = detailEnv.byId("viewport");
  setViewportSize(viewport, 532, 400);
  viewport.scrollLeft = 180;
  viewport.scrollTop = 90;
  detailEnv.byId("zoom-fit").click();

  const graphW = Number.parseFloat(detailEnv.byId("canvas").style.width);
  const expected = Math.round(Math.min(500 / graphW, 1) * 100);
  assert.equal(detailEnv.byId("zoom-reset").textContent, `${expected}%`);
  assert.ok(expected < 100);
  assert.equal(viewport.scrollLeft, 0);
  assert.equal(viewport.scrollTop, 0);

  setViewportSize(viewport, 3000, 2000);
  detailEnv.byId("zoom-fit").click();
  assert.equal(detailEnv.byId("zoom-reset").textContent, "100%");
});

test("wheel zoom requires Ctrl or Cmd modifier and leaves plain wheel events untouched", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });
  env.byId("launcher").click();
  env.pendingRequests[0].respond(sampleConnectedListResponse());

  const viewport = env.byId("viewport");
  setViewportSize(viewport, 600, 400);

  const plainWheel = new env.window.WheelEvent("wheel", { deltaY: -120, cancelable: true, bubbles: true });
  viewport.dispatchEvent(plainWheel);
  assert.equal(plainWheel.defaultPrevented, false);
  assert.equal(env.byId("zoom-reset").textContent, "100%");

  const ctrlWheel = new env.window.WheelEvent("wheel", {
    deltaY: -120,
    ctrlKey: true,
    cancelable: true,
    bubbles: true
  });
  viewport.dispatchEvent(ctrlWheel);
  assert.equal(ctrlWheel.defaultPrevented, true);
  assert.equal(env.byId("zoom-reset").textContent, "110%");

  const metaWheel = new env.window.WheelEvent("wheel", {
    deltaY: 120,
    metaKey: true,
    cancelable: true,
    bubbles: true
  });
  viewport.dispatchEvent(metaWheel);
  assert.equal(metaWheel.defaultPrevented, true);
  assert.equal(env.byId("zoom-reset").textContent, "100%");
});

test("drag-panning scrolls viewport, suppresses click after drag, ignores jitter and isolated section", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });
  env.byId("launcher").click();
  env.pendingRequests[0].respond(sampleChainListResponse());
  env.byId("toggle-isolated").click();

  const viewport = env.byId("viewport");
  const card = getCard(env, "octocat/hello-world#1");
  assert.equal(card.draggable, false);
  assert.equal(viewport.classList.contains("pannable"), true);

  viewport.scrollLeft = 100;
  viewport.scrollTop = 80;
  card.dispatchEvent(new env.window.MouseEvent("mousedown", { button: 0, clientX: 200, clientY: 150, bubbles: true }));
  env.window.dispatchEvent(new env.window.MouseEvent("mousemove", { clientX: 160, clientY: 130, bubbles: true }));
  assert.equal(viewport.classList.contains("panning"), true);
  assert.equal(viewport.scrollLeft, 140);
  assert.equal(viewport.scrollTop, 100);
  env.window.dispatchEvent(new env.window.MouseEvent("mouseup", { bubbles: true }));
  assert.equal(viewport.classList.contains("panning"), false);

  const suppressedClick = new env.window.MouseEvent("click", { bubbles: true, cancelable: true });
  card.dispatchEvent(suppressedClick);
  assert.equal(suppressedClick.defaultPrevented, true);

  card.dispatchEvent(new env.window.MouseEvent("mousedown", { button: 0, clientX: 200, clientY: 150, bubbles: true }));
  env.window.dispatchEvent(new env.window.MouseEvent("mousemove", { clientX: 202, clientY: 152, bubbles: true }));
  env.window.dispatchEvent(new env.window.MouseEvent("mouseup", { bubbles: true }));
  const allowedClick = new env.window.MouseEvent("click", { bubbles: true, cancelable: true });
  card.dispatchEvent(allowedClick);
  assert.equal(allowedClick.defaultPrevented, false);

  const isolatedCard = env.byId("isolated-grid").querySelector("a.node.static");
  isolatedCard.dispatchEvent(new env.window.MouseEvent("mousedown", { button: 0, clientX: 200, clientY: 150, bubbles: true }));
  env.window.dispatchEvent(new env.window.MouseEvent("mousemove", { clientX: 100, clientY: 50, bubbles: true }));
  assert.equal(viewport.scrollLeft, 140);
  assert.equal(viewport.classList.contains("panning"), false);
  env.window.dispatchEvent(new env.window.MouseEvent("mouseup", { bubbles: true }));
});

test("hover and focus highlight full transitive paths, keep isolated unaffected, and clear on leave or Escape", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });
  env.byId("launcher").click();
  env.pendingRequests[0].respond(sampleChainListResponse());
  env.byId("toggle-isolated").click();

  const card2Title = getCard(env, "octocat/hello-world#2").querySelector(".node-title");
  card2Title.dispatchEvent(new env.window.MouseEvent("mouseover", { bubbles: true }));
  assert.equal(getCard(env, "octocat/hello-world#1").classList.contains("hl-in"), true);
  assert.equal(getCard(env, "octocat/hello-world#2").classList.contains("hl-active"), true);
  assert.equal(getCard(env, "octocat/hello-world#3").classList.contains("hl-out"), true);
  assert.equal(getCard(env, "octocat/hello-world#4").classList.contains("hl-out"), true);
  assert.equal(getCard(env, "octocat/hello-world#5").classList.contains("hl-dim"), true);

  assert.equal(getEdge(env, "octocat/hello-world#1->octocat/hello-world#2").getAttribute("marker-end"), "url(#gh-dep-arrow-in)");
  assert.equal(getEdge(env, "octocat/hello-world#2->octocat/hello-world#3").getAttribute("marker-end"), "url(#gh-dep-arrow-out)");
  assert.equal(getEdge(env, "octocat/hello-world#3->octocat/hello-world#4").getAttribute("marker-end"), "url(#gh-dep-arrow-out)");
  assert.equal(getEdge(env, "octocat/hello-world#5->octocat/hello-world#6").classList.contains("hl-dim"), true);

  const isolatedCard = env.byId("isolated-grid").querySelector("a.node.static");
  assert.equal(isolatedCard.classList.contains("hl-dim"), false);

  env.byId("canvas").dispatchEvent(new env.window.MouseEvent("mouseleave", { bubbles: false }));
  assert.equal(getCard(env, "octocat/hello-world#2").classList.contains("hl-active"), false);
  assert.equal(getEdge(env, "octocat/hello-world#1->octocat/hello-world#2").getAttribute("marker-end"), "url(#gh-dep-arrow)");

  const card3 = getCard(env, "octocat/hello-world#3");
  card3.dispatchEvent(new env.window.FocusEvent("focusin", { bubbles: true }));
  assert.equal(getCard(env, "octocat/hello-world#1").classList.contains("hl-in"), true);
  assert.equal(getCard(env, "octocat/hello-world#3").classList.contains("hl-active"), true);
  assert.equal(getCard(env, "octocat/hello-world#4").classList.contains("hl-out"), true);

  getCard(env, "octocat/hello-world#5").dispatchEvent(new env.window.MouseEvent("mouseover", { bubbles: true }));
  assert.equal(getCard(env, "octocat/hello-world#5").classList.contains("hl-active"), true);
  env.byId("canvas").dispatchEvent(new env.window.MouseEvent("mouseleave", { bubbles: false }));
  assert.equal(getCard(env, "octocat/hello-world#3").classList.contains("hl-active"), true);

  card3.dispatchEvent(new env.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(getCard(env, "octocat/hello-world#3").classList.contains("hl-active"), false);
});

test("syncs panel data-theme with GitHub html[data-color-mode] live", async (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues/42"
  });
  assert.equal(env.byId("panel").getAttribute("data-theme"), null);

  env.document.documentElement.setAttribute("data-color-mode", "dark");
  await env.flushAll();
  assert.equal(env.byId("panel").getAttribute("data-theme"), "dark");

  env.document.documentElement.setAttribute("data-color-mode", "light");
  await env.flushAll();
  assert.equal(env.byId("panel").getAttribute("data-theme"), "light");

  env.document.documentElement.setAttribute("data-color-mode", "auto");
  await env.flushAll();
  assert.equal(env.byId("panel").getAttribute("data-theme"), null);
});

test("uses bounding rect anchor for wheel zoom, guards mouse/focus/key events, and recovers host", async (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });
  env.byId("launcher").click();
  env.pendingRequests[0].respond(makeListResponse({
    nodes: [makeNode(1), makeNode(2)],
    edges: [
      { from: "octocat/hello-world#1", to: "octocat/hello-world#2" },
      { from: "octocat/hello-world#1", to: "octocat/hello-world#999" }
    ]
  }));

  const viewport = env.byId("viewport");
  setViewportSize(viewport, 600, 400);
  viewport.getBoundingClientRect = () => ({ left: 10, top: 20, width: 600, height: 400 });
  viewport.scrollLeft = 100;
  viewport.scrollTop = 50;
  viewport.dispatchEvent(new env.window.WheelEvent("wheel", {
    deltaY: -120,
    clientX: 110,
    clientY: 70,
    ctrlKey: true,
    cancelable: true,
    bubbles: true
  }));
  assert.equal(env.byId("zoom-reset").textContent, "110%");
  assert.ok(viewport.scrollLeft > 100);
  assert.ok(viewport.scrollTop > 50);

  const canvas = env.byId("canvas");
  const card1 = getCard(env, "octocat/hello-world#1");
  const card2 = getCard(env, "octocat/hello-world#2");
  canvas.dispatchEvent(new env.window.MouseEvent("mouseleave", { bubbles: false }));
  card1.dispatchEvent(new env.window.MouseEvent("mousedown", { button: 2, clientX: 50, clientY: 50, bubbles: true }));
  env.window.dispatchEvent(new env.window.MouseEvent("mousemove", { clientX: 10, clientY: 10, bubbles: true }));
  assert.equal(viewport.classList.contains("panning"), false);

  card1.dispatchEvent(new env.window.MouseEvent("mousedown", { button: 0, clientX: 100, clientY: 100, bubbles: true }));
  env.window.dispatchEvent(new env.window.MouseEvent("mousemove", { clientX: 80, clientY: 90, bubbles: true }));
  card2.dispatchEvent(new env.window.MouseEvent("mouseover", { bubbles: true }));
  env.window.dispatchEvent(new env.window.MouseEvent("mousemove", { clientX: 70, clientY: 85, bubbles: true }));
  env.window.dispatchEvent(new env.window.MouseEvent("mouseup", { bubbles: true }));
  assert.equal(card2.classList.contains("hl-active"), false);

  card1.dispatchEvent(new env.window.MouseEvent("mouseover", { bubbles: true }));
  card1.dispatchEvent(new env.window.MouseEvent("mouseover", { bubbles: true }));
  canvas.dispatchEvent(new env.window.MouseEvent("mouseover", { bubbles: true }));
  assert.equal(card1.classList.contains("hl-active"), false);

  card1.dispatchEvent(new env.window.FocusEvent("focusout", { bubbles: true }));
  card1.dispatchEvent(new env.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  card1.focus();
  card1.dispatchEvent(new env.window.FocusEvent("focusin", { bubbles: true }));
  card1.dispatchEvent(new env.window.FocusEvent("focusin", { bubbles: true }));
  card1.dispatchEvent(new env.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.equal(card1.classList.contains("hl-active"), true);
  card1.dispatchEvent(new env.window.FocusEvent("focusout", { bubbles: true, relatedTarget: card2 }));
  assert.equal(card1.classList.contains("hl-active"), true);
  card1.dispatchEvent(new env.window.FocusEvent("focusout", { bubbles: true, relatedTarget: env.byId("close") }));
  assert.equal(card1.classList.contains("hl-active"), false);

  card1.focus();
  card1.dispatchEvent(new env.window.FocusEvent("focusin", { bubbles: true }));
  card1.dispatchEvent(new env.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(card1.classList.contains("hl-active"), false);

  const orphan = env.document.createElement("a");
  orphan.className = "node";
  orphan.dataset.nodeId = "octocat/hello-world#999";
  canvas.appendChild(orphan);
  orphan.dispatchEvent(new env.window.MouseEvent("mouseover", { bubbles: true }));
  assert.equal(canvas.classList.contains("is-highlighting"), false);

  env.byId("launcher").click();
  assert.equal(env.byId("panel").hidden, true);

  env.byId("reload").click();
  env.pendingRequests[1].respond(makeListResponse({
    nodes: [makeNode(1)],
    edges: [],
    apiMode: "rest",
    fallbackUsed: true,
    fallbackReason: ""
  }));
  assert.equal(env.byId("status").title, "");

  env.window.history.pushState({}, "", "/octocat/hello-world/pulls");
  env.document.dispatchEvent(new env.window.Event("turbo:load"));
  env.document.dispatchEvent(new env.window.Event("turbo:load"));
  await env.flushAll();
  assert.equal(env.getHost(), null);

  const brokenHost = env.document.createElement("div");
  brokenHost.id = "gh-issue-dependency-graph-host";
  env.document.documentElement.appendChild(brokenHost);
  await env.navigate("/octocat/hello-world/issues", "turbo:load");
  assert.ok(env.getHost().shadowRoot);

  await env.navigate("/octocat/hello-world/pulls", "turbo:load");
  const preExistingHost = env.document.createElement("div");
  preExistingHost.id = "gh-issue-dependency-graph-host";
  const preShadow = preExistingHost.attachShadow({ mode: "open" });
  preShadow.innerHTML = "<section id='panel'><strong id='heading-title'></strong><span id='meta'></span><span id='legend-root'></span><span id='legend-text'></span><button id='toggle-isolated'></button></section>";
  env.document.documentElement.appendChild(preExistingHost);
  env.document.documentElement.setAttribute("data-color-mode", "dark");
  await env.navigate("/octocat/hello-world/issues/7", "turbo:load");
  assert.equal(env.getHost(), preExistingHost);
  assert.equal(preShadow.getElementById("panel").getAttribute("data-theme"), "dark");
});

test("sends forceRefresh on reload and displays cache-hit suffix and combined tooltips", (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });
  env.byId("launcher").click();
  assert.equal("forceRefresh" in env.sentMessages[0], false);
  env.pendingRequests[0].respond(makeListResponse({
    nodes: [makeNode(1)],
    edges: [],
    apiMode: "graphql",
    cached: true,
    cacheAgeMs: 12400
  }));
  assert.match(env.byId("status").textContent, /· Modus: GraphQL-Batch · aus Cache$/);
  assert.equal(env.byId("status").title, "Aus Kurzzeit-Cache (vor 12 s)");

  env.byId("reload").click();
  assert.equal(env.sentMessages[1].forceRefresh, true);
  assert.equal(env.sentMessages[1].requestId, env.sentMessages[0].requestId + 1);
  env.pendingRequests[1].respond(makeListResponse({
    nodes: [makeNode(1)],
    edges: [],
    apiMode: "rest",
    fallbackUsed: true,
    fallbackReason: "Rate limited",
    cached: true,
    cacheAgeMs: -5
  }));
  assert.match(env.byId("status").textContent, /· Modus: REST-Fallback \(GraphQL fehlgeschlagen\) · aus Cache$/);
  assert.equal(env.byId("status").title, "GraphQL-Fehler: Rate limited · Aus Kurzzeit-Cache");

  env.byId("reload").click();
  env.pendingRequests[2].respond(makeListResponse({
    nodes: [makeNode(1)],
    edges: [],
    apiMode: "graphql"
  }));
  assert.doesNotMatch(env.byId("status").textContent, /aus Cache/);
  assert.equal(env.byId("status").title, "");
});

test("renders progress updates per phase and ignores stale, late, or unknown progress messages", async (t) => {
  const env = createManagedEnv(t, {
    url: "https://github.com/octocat/hello-world/issues"
  });
  env.byId("launcher").click();
  const req1 = env.sentMessages[0];

  const emitProgress = (requestId, pageKey, progress) => {
    env.emitRuntimeMessage({ type: "GRAPH_LOAD_PROGRESS", requestId, pageKey, progress });
  };

  env.emitRuntimeMessage(null);
  env.emitRuntimeMessage({ type: "OTHER_EVENT" });
  emitProgress(req1.requestId, req1.pageKey, null);
  emitProgress(req1.requestId, req1.pageKey, { phase: "unknown" });
  assert.equal(env.byId("status").textContent, "Lade Abhängigkeiten von GitHub …");

  emitProgress(req1.requestId, req1.pageKey, { phase: "issues", page: 2, maxPages: 5, loadedCount: 150 });
  assert.equal(env.byId("status").textContent, "Lade Issues (Seite 2/5, 150 geladen) …");

  emitProgress(req1.requestId, req1.pageKey, { phase: "issues", page: 3, loadedCount: 200 });
  assert.equal(env.byId("status").textContent, "Lade Issues (Seite 3, 200 geladen) …");

  emitProgress(req1.requestId, req1.pageKey, { phase: "issues_loaded", listedCount: 26 });
  assert.equal(env.byId("status").textContent, "26 Issues geladen – prüfe Abhängigkeiten …");

  emitProgress(req1.requestId, req1.pageKey, {
    phase: "batches",
    apiMode: "graphql",
    direction: "blockedBy",
    listedCount: 26,
    completed: 1,
    total: 2
  });
  assert.equal(env.byId("status").textContent, "26 Issues geladen · Blocker-Batches 1/2 …");

  emitProgress(req1.requestId, req1.pageKey, {
    phase: "batches",
    apiMode: "rest",
    direction: "blocking",
    listedCount: 10,
    completed: 3,
    total: 4
  });
  assert.equal(env.byId("status").textContent, "10 Issues geladen · Blockiert-Abfragen 3/4 …");

  emitProgress(req1.requestId, req1.pageKey, { phase: "detail_root", number: 42 });
  assert.equal(env.byId("status").textContent, "Issue #42 geladen – lade Abhängigkeiten …");

  emitProgress(req1.requestId, req1.pageKey, {
    phase: "detail_batches",
    apiMode: "graphql",
    depth: 2,
    maxDepth: 4,
    completed: 1,
    total: 3,
    discoveredCount: 18
  });
  assert.equal(env.byId("status").textContent, "Lade Abhängigkeiten (Ebene 2/4 · Batches 1/3 · 18 Issues) …");

  emitProgress(req1.requestId, req1.pageKey, { phase: "fallback" });
  assert.equal(env.byId("status").textContent, "GraphQL fehlgeschlagen – wechsle zu REST-Fallback …");

  // SPA filter change invalidates request 1 progress immediately.
  await env.navigate("/octocat/hello-world/issues?q=label%3Abug", "turbo:load");
  const req2 = env.sentMessages[1];
  emitProgress(req1.requestId, req1.pageKey, { phase: "issues_loaded", listedCount: 999 });
  assert.equal(env.byId("status").textContent, "Lade Abhängigkeiten von GitHub …");

  emitProgress(req2.requestId, "list:octocat/hello-world?q=", { phase: "issues_loaded", listedCount: 888 });
  assert.equal(env.byId("status").textContent, "Lade Abhängigkeiten von GitHub …");

  env.pendingRequests[1].respond(makeListResponse({ nodes: [makeNode(1)], edges: [] }));
  const finalStatus = env.byId("status").textContent;
  emitProgress(req2.requestId, req2.pageKey, { phase: "issues_loaded", listedCount: 777 });
  assert.equal(env.byId("status").textContent, finalStatus);
});
