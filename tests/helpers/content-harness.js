const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");

const ROOT_DIR = path.join(__dirname, "..", "..");
const HOST_ID = "gh-issue-dependency-graph-host";
const WINDOW_EVENTS = new Set(["popstate", "pageshow", "hashchange"]);

const SCRIPT_FILES = [
  "lib/url-parser.js",
  "lib/graph-layout.js",
  "lib/graph-interaction.js",
  "content.js"
];

const LOADED_SCRIPTS = SCRIPT_FILES.map((relativePath) => {
  const fullPath = path.join(ROOT_DIR, relativePath);
  return {
    filename: fullPath,
    code: fs.readFileSync(fullPath, "utf8")
  };
});

function createRafQueue() {
  let nextId = 1;
  const callbacks = new Map();
  return {
    request(callback) {
      const id = nextId;
      nextId += 1;
      callbacks.set(id, callback);
      return id;
    },
    cancel(id) {
      callbacks.delete(id);
    },
    flush() {
      while (callbacks.size > 0) {
        const batch = Array.from(callbacks.values());
        callbacks.clear();
        for (const callback of batch) callback(Date.now());
      }
    }
  };
}

function createChromeStub(onMessage) {
  let lastError = null;
  const sentMessages = [];
  const pendingRequests = [];
  const messageListeners = [];

  const runtime = {
    get lastError() {
      return lastError;
    },
    onMessage: {
      addListener(listener) {
        messageListeners.push(listener);
      }
    },
    sendMessage(message, callback) {
      const serialized = message === undefined ? undefined : JSON.parse(JSON.stringify(message));
      sentMessages.push(serialized);
      const request = {
        message: serialized,
        respond(response, errorMessage) {
          lastError = errorMessage ? { message: errorMessage } : null;
          try {
            if (typeof callback === "function") callback(response);
          } finally {
            lastError = null;
          }
        }
      };
      pendingRequests.push(request);
      if (typeof onMessage === "function") {
        const autoResponse = onMessage(message, request);
        if (autoResponse !== undefined) request.respond(autoResponse);
      }
    }
  };

  function emitRuntimeMessage(message, sender) {
    for (const listener of messageListeners) listener(message, sender || {}, () => {});
  }

  return { runtime, sentMessages, pendingRequests, emitRuntimeMessage };
}

function dispatchNavigationTrigger(win, doc, trigger) {
  if (trigger === "mutation") {
    doc.body.appendChild(doc.createElement("div"));
    return;
  }
  const target = WINDOW_EVENTS.has(trigger) ? win : doc;
  const EventCtor = trigger === "popstate" ? win.PopStateEvent : win.Event;
  target.dispatchEvent(new EventCtor(trigger));
}

function createContentEnv(options) {
  const opts = options || {};
  const url = opts.url || "https://github.com/octocat/hello-world/issues";
  const dom = new JSDOM(
    "<!doctype html><html><head></head><body><main></main></body></html>",
    { url, runScripts: "outside-only" }
  );
  const win = dom.window;
  const doc = win.document;
  const raf = createRafQueue();
  const chromeStub = createChromeStub(opts.onMessage);

  win.requestAnimationFrame = (cb) => raf.request(cb);
  win.cancelAnimationFrame = (id) => raf.cancel(id);
  win.chrome = { runtime: chromeStub.runtime };

  const context = dom.getInternalVMContext();
  for (const script of LOADED_SCRIPTS) {
    vm.runInContext(script.code, context, { filename: script.filename });
  }

  function getHost() {
    return doc.getElementById(HOST_ID);
  }

  function getShadow() {
    const host = getHost();
    return host ? host.shadowRoot : null;
  }

  function byId(id) {
    const shadow = getShadow();
    return shadow ? shadow.getElementById(id) : null;
  }

  async function flushAll() {
    await Promise.resolve();
    await Promise.resolve();
    raf.flush();
    await Promise.resolve();
    raf.flush();
  }

  async function navigate(nextPath, trigger) {
    win.history.pushState({}, "", nextPath);
    dispatchNavigationTrigger(win, doc, trigger || "turbo:load");
    await flushAll();
  }

  function destroy() {
    win.close();
  }

  return {
    dom,
    window: win,
    document: doc,
    sentMessages: chromeStub.sentMessages,
    pendingRequests: chromeStub.pendingRequests,
    emitRuntimeMessage: chromeStub.emitRuntimeMessage,
    getHost,
    getShadow,
    byId,
    flushAnimationFrames: () => raf.flush(),
    flushAll,
    navigate,
    destroy
  };
}

function makeNode(number, overrides) {
  const extra = overrides || {};
  const owner = extra.owner || "octocat";
  const repo = extra.repo || "hello-world";
  return Object.assign({
    id: `${owner}/${repo}#${number}`,
    owner,
    repo,
    number,
    title: `Issue #${number}`,
    state: "open",
    htmlUrl: `https://github.com/${owner}/${repo}/issues/${number}`,
    depth: 0,
    isPullRequest: false,
    inFilter: true,
    isExternal: false
  }, extra);
}

function makeListResponse(overrides) {
  const extra = overrides || {};
  const nodes = extra.nodes || [];
  const edges = extra.edges || [];
  const isolatedNodes = extra.isolatedNodes || [];
  const contextCount = extra.contextCount !== undefined
    ? extra.contextCount
    : nodes.filter((node) => node.inFilter === false).length;
  return Object.assign({
    ok: true,
    mode: "list",
    repo: { owner: "octocat", name: "hello-world" },
    query: "",
    nodes,
    edges,
    isolatedNodes,
    listedCount: nodes.length - contextCount + isolatedNodes.length,
    connectedCount: nodes.length,
    contextCount,
    isolatedCount: isolatedNodes.length,
    truncated: false
  }, extra);
}

function makeDetailResponse(overrides) {
  const extra = overrides || {};
  const nodes = extra.nodes || [makeNode(42)];
  const edges = extra.edges || [];
  return Object.assign({
    ok: true,
    mode: "issue",
    rootId: nodes[0].id,
    nodes,
    edges,
    blockedByCount: nodes.filter((node) => node.depth < 0).length,
    blockingCount: nodes.filter((node) => node.depth > 0).length,
    truncated: false
  }, extra);
}

module.exports = {
  HOST_ID,
  createContentEnv,
  makeNode,
  makeListResponse,
  makeDetailResponse
};
