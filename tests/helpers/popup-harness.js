const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const { flushMicrotasks, createStorageLocalStub } = require("./chrome-storage-stub.js");

const ROOT_DIR = path.join(__dirname, "..", "..");
const POPUP_HTML = fs.readFileSync(path.join(ROOT_DIR, "popup.html"), "utf8");
const POPUP_SCRIPT = fs.readFileSync(path.join(ROOT_DIR, "popup.js"), "utf8");

function createPopupEnv(options) {
  const dom = new JSDOM(POPUP_HTML, {
    url: "chrome-extension://test-extension/popup.html",
    runScripts: "outside-only"
  });
  const win = dom.window;
  const doc = win.document;
  const storageStub = createStorageLocalStub(options);

  win.chrome = {
    storage: { local: storageStub.local }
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
    tokenInput: doc.getElementById("token"),
    saveButton: doc.getElementById("save"),
    removeButton: doc.getElementById("remove"),
    status: doc.getElementById("status"),
    flushMicrotasks,
    destroy
  };
}

module.exports = {
  createPopupEnv
};
