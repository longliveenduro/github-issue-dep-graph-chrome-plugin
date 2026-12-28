const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const { flushMicrotasks, createStorageLocalStub } = require("./chrome-storage-stub.js");

const ROOT_DIR = path.join(__dirname, "..", "..");
const POPUP_HTML = fs.readFileSync(path.join(ROOT_DIR, "popup.html"), "utf8");
const POPUP_SCRIPT_PATH = path.join(ROOT_DIR, "popup.js");
const POPUP_SCRIPT = fs.readFileSync(POPUP_SCRIPT_PATH, "utf8");
const DEFAULT_MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "manifest.json"), "utf8"));

function createRuntimeStub(onMessage, manifestOptions) {
  const cfg = manifestOptions || {};
  let lastError = null;
  const sentMessages = [];
  const pendingRequests = [];

  function withLastError(errorMessage, fn) {
    lastError = errorMessage ? { message: errorMessage } : null;
    try {
      return fn();
    } finally {
      lastError = null;
    }
  }

  const runtime = {
    get lastError() {
      return lastError;
    },
    sendMessage(message, callback) {
      const serialized = message === undefined ? undefined : JSON.parse(JSON.stringify(message));
      sentMessages.push(serialized);
      const request = {
        message: serialized,
        respond(response, errorMessage) {
          withLastError(errorMessage, () => {
            if (typeof callback === "function") callback(response);
          });
        }
      };
      pendingRequests.push(request);
      if (typeof onMessage === "function") {
        const autoResponse = onMessage(message, request);
        if (autoResponse !== undefined) request.respond(autoResponse);
      }
    }
  };

  if (!cfg.omitGetManifest) {
    runtime.getManifest = () => cfg.manifest;
  }

  return { runtime, sentMessages, pendingRequests, withLastError };
}

function bindStorageHook(hook, helpers) {
  if (typeof hook !== "function") return undefined;
  return (arg, callback, store) => hook(arg, callback, store, helpers);
}

function createPopupEnv(options) {
  const opts = options || {};
  const dom = new JSDOM(POPUP_HTML, {
    url: "chrome-extension://test-extension/popup.html",
    runScripts: "outside-only"
  });
  const win = dom.window;
  const doc = win.document;
  const manifest = Object.prototype.hasOwnProperty.call(opts, "manifest") ? opts.manifest : DEFAULT_MANIFEST;
  const runtimeStub = createRuntimeStub(opts.onMessage, {
    manifest,
    omitGetManifest: Boolean(opts.omitGetManifest)
  });
  const hookHelpers = { withLastError: runtimeStub.withLastError };
  const storageStub = createStorageLocalStub(Object.assign({}, opts, {
    onGet: bindStorageHook(opts.onGet, hookHelpers),
    onSet: bindStorageHook(opts.onSet, hookHelpers),
    onRemove: bindStorageHook(opts.onRemove, hookHelpers)
  }));

  win.chrome = {
    storage: {
      local: storageStub.local,
      onChanged: storageStub.onChanged
    },
    runtime: runtimeStub.runtime
  };

  vm.runInContext(POPUP_SCRIPT, dom.getInternalVMContext(), { filename: POPUP_SCRIPT_PATH });

  function destroy() {
    win.close();
  }

  return {
    dom,
    window: win,
    document: doc,
    storage: storageStub.store,
    storageCalls: storageStub.calls,
    emitStorageChange: storageStub.emitChange,
    sentMessages: runtimeStub.sentMessages,
    pendingRequests: runtimeStub.pendingRequests,
    versionBadge: doc.getElementById("extension-version"),
    tokenForm: doc.getElementById("token-form"),
    tokenInput: doc.getElementById("token"),
    saveButton: doc.getElementById("save"),
    removeButton: doc.getElementById("remove"),
    loadModeSelect: doc.getElementById("load-mode"),
    checkRateLimitButton: doc.getElementById("check-rate-limit"),
    rateLimitValue: doc.getElementById("rate-limit-value"),
    rateLimitMeta: doc.getElementById("rate-limit-meta"),
    status: doc.getElementById("status"),
    flushMicrotasks,
    destroy
  };
}

module.exports = {
  createPopupEnv
};
