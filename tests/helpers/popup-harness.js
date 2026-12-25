const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const { flushMicrotasks, createStorageLocalStub } = require("./chrome-storage-stub.js");

const ROOT_DIR = path.join(__dirname, "..", "..");
const POPUP_HTML = fs.readFileSync(path.join(ROOT_DIR, "popup.html"), "utf8");
const POPUP_SCRIPT = fs.readFileSync(path.join(ROOT_DIR, "popup.js"), "utf8");

function createRuntimeStub(onMessage) {
  let lastError = null;
  const sentMessages = [];
  const pendingRequests = [];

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

  return { runtime, sentMessages, pendingRequests };
}

function createPopupEnv(options) {
  const opts = options || {};
  const dom = new JSDOM(POPUP_HTML, {
    url: "chrome-extension://test-extension/popup.html",
    runScripts: "outside-only"
  });
  const win = dom.window;
  const doc = win.document;
  const storageStub = createStorageLocalStub(opts);
  const runtimeStub = createRuntimeStub(opts.onMessage);

  win.chrome = {
    storage: {
      local: storageStub.local,
      onChanged: storageStub.onChanged
    },
    runtime: runtimeStub.runtime
  };

  vm.runInContext(POPUP_SCRIPT, dom.getInternalVMContext(), { filename: "popup.js" });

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
