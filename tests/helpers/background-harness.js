const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { flushMicrotasks, createStorageLocalStub } = require("./chrome-storage-stub.js");

const ROOT_DIR = path.join(__dirname, "..", "..");
const BACKGROUND_SCRIPT_PATH = path.join(ROOT_DIR, "background.js");
const BACKGROUND_SCRIPT = fs.readFileSync(BACKGROUND_SCRIPT_PATH, "utf8");

function invokeOrDefault(handler, args, fallback) {
  return typeof handler === "function" ? handler(...args) : Promise.resolve(fallback);
}

function createBuilderStub(opts, builderCalls) {
  return {
    buildDependencyGraph(repo, token, options) {
      const normalizedOptions = cloneMessagePayload(options);
      builderCalls.push({ method: "buildDependencyGraph", repo, token, options: normalizedOptions });
      return invokeOrDefault(opts.onBuildDependencyGraph, [repo, token, options], { ok: true, mode: "issue" });
    },
    buildListDependencyGraph(repo, token, options) {
      const normalizedOptions = cloneMessagePayload(options);
      builderCalls.push({ method: "buildListDependencyGraph", repo, token, options: normalizedOptions });
      return invokeOrDefault(opts.onBuildListDependencyGraph, [repo, token, options], { ok: true, mode: "list" });
    }
  };
}

function createGraphqlStub(opts, graphqlCalls) {
  const fallback = { remaining: 4990, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 0 };
  return {
    fetchRateLimitGraphql(token) {
      graphqlCalls.push({ method: "fetchRateLimitGraphql", token });
      return invokeOrDefault(opts.onFetchRateLimit, [token], fallback);
    }
  };
}

function runImportedScript(context, scriptPath) {
  const fullPath = path.join(ROOT_DIR, scriptPath);
  const code = fs.readFileSync(fullPath, "utf8");
  vm.runInContext(code, context, { filename: fullPath });
}

function cloneMessagePayload(payload) {
  return payload === undefined ? undefined : JSON.parse(JSON.stringify(payload));
}

function createDispatchHelper(listeners) {
  return async function dispatchMessage(message, sender) {
    const listener = listeners[0];
    const sendResponseCalls = [];
    let resolveResponse;
    const responsePromise = new Promise((resolve) => {
      resolveResponse = resolve;
    });

    function sendResponse(payload) {
      const serialized = cloneMessagePayload(payload);
      sendResponseCalls.push(serialized);
      resolveResponse(serialized);
    }

    const returned = listener(message, sender || {}, sendResponse);
    if (returned !== true) {
      await flushMicrotasks();
      return {
        returned,
        responded: sendResponseCalls.length > 0,
        response: sendResponseCalls[0],
        sendResponseCalls
      };
    }

    const response = await responsePromise;
    await flushMicrotasks();
    return {
      returned,
      responded: true,
      response,
      sendResponseCalls
    };
  };
}

function createFakeClock(initialNow) {
  if (typeof initialNow !== "number") {
    return { DateCtor: Date, advanceTime: () => {} };
  }
  let currentNow = initialNow;
  function FakeDate(...args) {
    if (!new.target) return new Date(currentNow).toString();
    return args.length === 0 ? new Date(currentNow) : new Date(...args);
  }
  FakeDate.now = () => currentNow;
  FakeDate.parse = Date.parse;
  FakeDate.UTC = Date.UTC;
  return {
    DateCtor: FakeDate,
    advanceTime(ms) {
      currentNow += ms;
    }
  };
}

function createTabsStub(opts, tabMessages) {
  if (opts.omitTabsApi) return undefined;
  return {
    sendMessage(tabId, message, options) {
      tabMessages.push({
        tabId,
        message: cloneMessagePayload(message),
        options: cloneMessagePayload(options)
      });
      if (typeof opts.onTabSendMessage === "function") {
        return opts.onTabSendMessage(tabId, message, options);
      }
      return Promise.resolve();
    }
  };
}

function createBackgroundEnv(options) {
  const opts = options || {};
  const storageStub = createStorageLocalStub(opts);
  const clock = createFakeClock(opts.initialNow);
  const importedScripts = [];
  const listeners = [];
  const builderCalls = [];
  const graphqlCalls = [];
  const tabMessages = [];

  const chrome = {
    storage: {
      local: storageStub.local,
      onChanged: opts.omitStorageOnChanged ? undefined : storageStub.onChanged
    },
    runtime: {
      onMessage: {
        addListener(fn) {
          listeners.push(fn);
        }
      }
    }
  };
  const tabsStub = createTabsStub(opts, tabMessages);
  if (tabsStub) chrome.tabs = tabsStub;

  const sandbox = {
    chrome,
    console,
    Date: clock.DateCtor,
    URL,
    URLSearchParams,
    Response,
    Headers,
    fetch: opts.fetchImpl
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const context = vm.createContext(sandbox);
  sandbox.importScripts = (...paths) => {
    importedScripts.push(...paths);
    if (opts.loadRealScripts === true) {
      for (const scriptPath of paths) runImportedScript(context, scriptPath);
      return;
    }
    if (paths.includes("lib/graph-cache.js")) {
      runImportedScript(context, "lib/graph-cache.js");
    }
    sandbox.GhDepGraphBuilder = createBuilderStub(opts, builderCalls);
    sandbox.GhDepGraphGraphql = createGraphqlStub(opts, graphqlCalls);
  };

  vm.runInContext(BACKGROUND_SCRIPT, context, { filename: BACKGROUND_SCRIPT_PATH });

  return {
    context: sandbox,
    importedScripts,
    listeners,
    storage: storageStub.store,
    storageCalls: storageStub.calls,
    builderCalls,
    graphqlCalls,
    tabMessages,
    emitStorageChange: storageStub.emitChange,
    advanceTime: clock.advanceTime,
    clearGraphCache: () => sandbox.clearGraphCache(),
    dispatchMessage: createDispatchHelper(listeners)
  };
}

module.exports = {
  createBackgroundEnv
};
