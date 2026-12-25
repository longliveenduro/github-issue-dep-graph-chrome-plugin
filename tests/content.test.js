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
    repo: { owner: "octocat", name: "hello-world", query: "" }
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
    repo: { owner: "octocat", name: "hello-world", number: "12" }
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
