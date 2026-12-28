const test = require("node:test");
const assert = require("node:assert/strict");
const { createPopupEnv } = require("./helpers/popup-harness.js");

const EMPTY_WARNING = "Bitte einen Token eintragen oder auf Entfernen klicken.";
const SAVED_STATUS = "Token lokal gespeichert.";
const REMOVED_STATUS = "Token entfernt.";

function createManagedPopup(t, options) {
  const env = createPopupEnv(options);
  t.after(() => env.destroy());
  return env;
}

function formatExpectedTime(iso) {
  const date = new Date(iso);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function assertStatus(status, expectedText, expectedKind, expectedRole) {
  assert.equal(status.textContent, expectedText);
  assert.equal(status.dataset.kind, expectedKind);
  assert.equal(status.className, `status-${expectedKind}`);
  assert.equal(status.getAttribute("role"), expectedRole || (expectedKind === "error" ? "alert" : "status"));
}

function rejectWith(reason) {
  return () => Promise.reject(reason);
}

function throwWith(error) {
  return () => {
    throw error;
  };
}

function callbackWithLastError(message, value) {
  return (_arg, callback, _store, helpers) => {
    helpers.withLastError(message, () => {
      if (typeof callback === "function") callback(value);
    });
  };
}

test("loads an existing stored token into the password input on startup", (t) => {
  const env = createManagedPopup(t, {
    initialStorage: { githubToken: "ghp_existing_token" }
  });

  assert.deepEqual(env.storageCalls.get, [["githubToken", "loadMode", "graphqlRateLimit"]]);
  assert.equal(env.tokenInput.type, "password");
  assert.equal(env.tokenInput.value, "ghp_existing_token");
  assert.equal(env.loadModeSelect.value, "auto");
  assert.equal(env.checkRateLimitButton.disabled, false);
  assert.equal(env.rateLimitValue.textContent, "Noch keine GraphQL-Daten vorhanden.");
  assert.equal(env.status.textContent, "");
  assert.equal(env.status.dataset.kind, undefined);
});

test("leaves token input empty when no token or a non-string value is stored", (t) => {
  const invalidValues = [undefined, null, 12345, { value: "abc" }];

  for (const storedValue of invalidValues) {
    const initialStorage = storedValue === undefined ? {} : { githubToken: storedValue };
    const env = createManagedPopup(t, { initialStorage });
    assert.equal(env.tokenInput.value, "");
    assert.equal(env.status.textContent, "");
  }
});

test("saves trimmed token to chrome.storage.local and syncs trimmed input value", async (t) => {
  const env = createManagedPopup(t);

  env.tokenInput.value = "  github_pat_12345 \t\n";
  env.saveButton.click();
  await env.flushMicrotasks();

  assert.deepEqual(env.storageCalls.set, [{ githubToken: "github_pat_12345" }]);
  assert.equal(env.storage.githubToken, "github_pat_12345");
  assert.equal(env.tokenInput.value, "github_pat_12345");
  assertStatus(env.status, SAVED_STATUS, "success");
});

test("submits trimmed token via form submit (Enter equivalent) without page reload", async (t) => {
  const env = createManagedPopup(t);

  assert.ok(env.tokenForm);
  assert.equal(env.tokenInput.form, env.tokenForm);
  assert.equal(env.saveButton.type, "submit");
  assert.equal(env.removeButton.type, "button");
  assert.equal(env.loadModeSelect.form, null);

  env.tokenInput.value = "  github_pat_enter  ";
  const submitEvent = new env.window.Event("submit", { bubbles: true, cancelable: true });
  env.tokenForm.dispatchEvent(submitEvent);
  assert.equal(submitEvent.defaultPrevented, true);
  await env.flushMicrotasks();

  assert.deepEqual(env.storageCalls.set, [{ githubToken: "github_pat_enter" }]);
  assert.equal(env.storage.githubToken, "github_pat_enter");
  assert.equal(env.tokenInput.value, "github_pat_enter");
  assertStatus(env.status, SAVED_STATUS, "success");

  env.tokenInput.value = "   ";
  if (typeof env.tokenForm.requestSubmit === "function") {
    env.tokenForm.requestSubmit();
  } else {
    env.tokenForm.dispatchEvent(new env.window.Event("submit", { bubbles: true, cancelable: true }));
  }
  await env.flushMicrotasks();

  assert.equal(env.storageCalls.set.length, 1);
  assertStatus(env.status, EMPTY_WARNING, "warn");
});

test("warns on empty or whitespace-only input without overwriting stored token", async (t) => {
  const env = createManagedPopup(t, {
    initialStorage: { githubToken: "ghp_keep_me" }
  });

  for (const candidate of ["", "   \t\n  "]) {
    env.tokenInput.value = candidate;
    env.saveButton.click();
    await env.flushMicrotasks();
    assertStatus(env.status, EMPTY_WARNING, "warn");
  }

  assert.deepEqual(env.storageCalls.set, []);
  assert.equal(env.storage.githubToken, "ghp_keep_me");
});

test("removes stored token, clears input, and shows removed status", async (t) => {
  const env = createManagedPopup(t, {
    initialStorage: { githubToken: "ghp_delete_me" }
  });

  env.removeButton.click();
  await env.flushMicrotasks();

  assert.deepEqual(env.storageCalls.remove, [["githubToken", "graphqlRateLimit"]]);
  assert.equal(Object.prototype.hasOwnProperty.call(env.storage, "githubToken"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(env.storage, "graphqlRateLimit"), false);
  assert.equal(env.tokenInput.value, "");
  assert.equal(env.checkRateLimitButton.disabled, true);
  assert.equal(env.rateLimitValue.textContent, "Kein Token hinterlegt (REST-Modus aktiv).");
  assertStatus(env.status, REMOVED_STATUS, "success");
});

test("supports full save, overwrite, empty-warning, and remove lifecycle in one session", async (t) => {
  const env = createManagedPopup(t);

  env.tokenInput.value = "first_token";
  env.saveButton.click();
  await env.flushMicrotasks();
  assert.equal(env.storage.githubToken, "first_token");
  assertStatus(env.status, SAVED_STATUS, "success");

  env.tokenInput.value = "  second_token  ";
  env.saveButton.click();
  await env.flushMicrotasks();
  assert.equal(env.storage.githubToken, "second_token");
  assert.equal(env.tokenInput.value, "second_token");
  assertStatus(env.status, SAVED_STATUS, "success");

  env.tokenInput.value = "   ";
  env.saveButton.click();
  await env.flushMicrotasks();
  assert.equal(env.storage.githubToken, "second_token");
  assertStatus(env.status, EMPTY_WARNING, "warn");

  env.removeButton.click();
  await env.flushMicrotasks();
  assert.equal(Object.prototype.hasOwnProperty.call(env.storage, "githubToken"), false);
  assert.equal(env.tokenInput.value, "");
  assertStatus(env.status, REMOVED_STATUS, "success");
});

test("initializes loadMode, defaults unknown values to auto, and persists changes", async (t) => {
  const restEnv = createManagedPopup(t, { initialStorage: { loadMode: "rest" } });
  assert.equal(restEnv.loadModeSelect.value, "rest");

  const fallbackEnv = createManagedPopup(t, { initialStorage: { loadMode: "invalid" } });
  assert.equal(fallbackEnv.loadModeSelect.value, "auto");

  fallbackEnv.loadModeSelect.value = "rest";
  fallbackEnv.loadModeSelect.dispatchEvent(new fallbackEnv.window.Event("change"));
  await fallbackEnv.flushMicrotasks();
  assert.deepEqual(fallbackEnv.storageCalls.set, [{ loadMode: "rest" }]);
  assert.equal(fallbackEnv.storage.loadMode, "rest");
  assertStatus(fallbackEnv.status, "Lademodus gespeichert: Nur REST.", "success");

  fallbackEnv.loadModeSelect.value = "auto";
  fallbackEnv.loadModeSelect.dispatchEvent(new fallbackEnv.window.Event("change"));
  await fallbackEnv.flushMicrotasks();
  assert.equal(fallbackEnv.storage.loadMode, "auto");
  assertStatus(fallbackEnv.status, "Lademodus gespeichert: Auto (GraphQL mit Token).", "success");
});

test("renders normal, warn, exhausted, expired, and invalid rate-limit states accurately", (t) => {
  const futureReset = new Date(Date.now() + 3600 * 1000).toISOString();
  const pastReset = new Date(Date.now() - 600 * 1000).toISOString();
  const updatedAt = new Date().toISOString();

  const noTokenEnv = createManagedPopup(t);
  assert.equal(noTokenEnv.checkRateLimitButton.disabled, true);
  assert.equal(noTokenEnv.rateLimitValue.textContent, "Kein Token hinterlegt (REST-Modus aktiv).");
  assert.equal(noTokenEnv.rateLimitMeta.textContent, "");

  const normalEnv = createManagedPopup(t, {
    initialStorage: {
      githubToken: "ghp_tok",
      graphqlRateLimit: { remaining: 4980, limit: 5000, resetAt: futureReset, cost: 3, updatedAt }
    }
  });
  assert.equal(normalEnv.rateLimitValue.textContent, "4980 / 5000 Punkte verfügbar");
  assert.equal(normalEnv.rateLimitValue.className, "rate-limit-value");
  assert.equal(normalEnv.rateLimitMeta.title, futureReset);
  assert.match(normalEnv.rateLimitMeta.textContent, new RegExp(`Reset: ${formatExpectedTime(futureReset)} Uhr`));
  assert.match(normalEnv.rateLimitMeta.textContent, /Letzte Kosten: 3/);
  assert.match(normalEnv.rateLimitMeta.textContent, new RegExp(`Stand: ${formatExpectedTime(updatedAt)} Uhr`));

  const warnEnv = createManagedPopup(t, {
    initialStorage: {
      githubToken: "ghp_tok",
      graphqlRateLimit: { remaining: 500, limit: 5000, resetAt: futureReset, cost: 0 }
    }
  });
  assert.equal(warnEnv.rateLimitValue.className, "rate-limit-value warn");
  assert.doesNotMatch(warnEnv.rateLimitMeta.textContent, /Letzte Kosten/);

  const exhaustedEnv = createManagedPopup(t, {
    initialStorage: {
      githubToken: "ghp_tok",
      graphqlRateLimit: { remaining: 0, limit: 5000, resetAt: pastReset, cost: 1 }
    }
  });
  assert.equal(exhaustedEnv.rateLimitValue.className, "rate-limit-value exhausted");
  assert.match(exhaustedEnv.rateLimitMeta.textContent, /\(abgelaufen\)/);

  const invalidEnv = createManagedPopup(t, {
    initialStorage: {
      githubToken: "ghp_tok",
      graphqlRateLimit: { remaining: "bad", limit: 0 }
    }
  });
  assert.equal(invalidEnv.rateLimitValue.textContent, "Noch keine GraphQL-Daten vorhanden.");
});

test("clears cached rate limit when overwriting with a different token but keeps it for the same token", async (t) => {
  const cachedLimit = { remaining: 4200, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 2 };
  const env = createManagedPopup(t, {
    initialStorage: { githubToken: "ghp_old", graphqlRateLimit: cachedLimit }
  });

  env.tokenInput.value = "  ghp_old  ";
  env.saveButton.click();
  await env.flushMicrotasks();
  assert.deepEqual(env.storageCalls.remove, []);
  assert.equal(env.tokenInput.value, "ghp_old");
  assert.equal(env.rateLimitValue.textContent, "4200 / 5000 Punkte verfügbar");
  assertStatus(env.status, SAVED_STATUS, "success");

  env.tokenInput.value = "ghp_new";
  env.saveButton.click();
  await env.flushMicrotasks();
  assert.deepEqual(env.storageCalls.remove, ["graphqlRateLimit"]);
  assert.equal(Object.prototype.hasOwnProperty.call(env.storage, "graphqlRateLimit"), false);
  assert.equal(env.rateLimitValue.textContent, "Noch keine GraphQL-Daten vorhanden.");
  assertStatus(env.status, SAVED_STATUS, "success");
});

test("handles manual rate-limit check in-flight state, success, error, and runtime.lastError", (t) => {
  const env = createManagedPopup(t, { initialStorage: { githubToken: "ghp_tok" } });
  const futureReset = new Date(Date.now() + 1800 * 1000).toISOString();

  env.checkRateLimitButton.click();
  assert.equal(env.sentMessages.length, 1);
  assert.deepEqual(env.sentMessages[0], { type: "CHECK_GRAPHQL_RATE_LIMIT" });
  assert.equal(env.checkRateLimitButton.disabled, true);
  assertStatus(env.status, "Prüfe GraphQL-Rate-Limit …", "info");

  env.checkRateLimitButton.click();
  assert.equal(env.sentMessages.length, 1);

  env.pendingRequests[0].respond({
    ok: true,
    rateLimit: { remaining: 4999, limit: 5000, resetAt: futureReset, cost: 0 }
  });
  assert.equal(env.checkRateLimitButton.disabled, false);
  assert.equal(env.rateLimitValue.textContent, "4999 / 5000 Punkte verfügbar");
  assertStatus(env.status, "GraphQL-Rate-Limit aktualisiert.", "success");

  env.checkRateLimitButton.click();
  env.pendingRequests[1].respond({ ok: false, error: "Token abgelehnt." });
  assert.equal(env.checkRateLimitButton.disabled, false);
  assertStatus(env.status, "Token abgelehnt.", "error", "alert");
  assert.equal(env.rateLimitValue.textContent, "4999 / 5000 Punkte verfügbar");

  env.checkRateLimitButton.click();
  env.pendingRequests[2].respond(undefined, "Worker stopped");
  assert.equal(env.checkRateLimitButton.disabled, false);
  assertStatus(env.status, "Erweiterungsfehler: Worker stopped", "error", "alert");
});

test("reacts live to chrome.storage.onChanged updates for local area only", (t) => {
  const env = createManagedPopup(t, { initialStorage: { githubToken: "ghp_tok" } });
  assert.equal(env.rateLimitValue.textContent, "Noch keine GraphQL-Daten vorhanden.");

  env.emitStorageChange({
    loadMode: { newValue: "rest" },
    graphqlRateLimit: { newValue: { remaining: 4500, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 4 } }
  }, "sync");
  assert.equal(env.loadModeSelect.value, "auto");
  assert.equal(env.rateLimitValue.textContent, "Noch keine GraphQL-Daten vorhanden.");

  env.emitStorageChange({
    loadMode: { newValue: "rest" },
    graphqlRateLimit: { newValue: { remaining: 4500, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 4 } }
  }, "local");
  assert.equal(env.loadModeSelect.value, "rest");
  assert.equal(env.rateLimitValue.textContent, "4500 / 5000 Punkte verfügbar");

  env.emitStorageChange({ graphqlRateLimit: { newValue: null } }, "local");
  assert.equal(env.rateLimitValue.textContent, "Noch keine GraphQL-Daten vorhanden.");
});

test("visually distinguishes success, warn, and error statuses via kind, class, role, and color", async (t) => {
  const env = createManagedPopup(t);

  env.tokenInput.value = "ghp_color_test";
  env.saveButton.click();
  await env.flushMicrotasks();
  assertStatus(env.status, SAVED_STATUS, "success");
  const successColor = env.window.getComputedStyle(env.status).color;

  env.tokenInput.value = "";
  env.saveButton.click();
  await env.flushMicrotasks();
  assertStatus(env.status, EMPTY_WARNING, "warn");
  const warnColor = env.window.getComputedStyle(env.status).color;

  env.checkRateLimitButton.click();
  env.pendingRequests[0].respond({ ok: false, error: "Fehlgeschlagen." });
  assertStatus(env.status, "Fehlgeschlagen.", "error", "alert");
  const errorColor = env.window.getComputedStyle(env.status).color;

  assert.ok(successColor && warnColor && errorColor);
  assert.notEqual(successColor, warnColor);
  assert.notEqual(successColor, errorColor);
  assert.notEqual(warnColor, errorColor);
});

test("handles chrome.storage.local.get errors on startup", async (t) => {
  const cases = [
    {
      name: "lastError",
      onGet: callbackWithLastError("Storage offline", undefined),
      expected: "Einstellungen konnten nicht geladen werden: Storage offline"
    },
    {
      name: "rejected promise",
      onGet: rejectWith(new Error("Read failed")),
      expected: "Einstellungen konnten nicht geladen werden: Read failed"
    },
    {
      name: "falsy rejection",
      onGet: rejectWith(""),
      expected: "Einstellungen konnten nicht geladen werden: Unbekannter Speicherfehler."
    },
    {
      name: "sync throw",
      onGet: throwWith(new Error("Sync boom")),
      expected: "Einstellungen konnten nicht geladen werden: Sync boom"
    }
  ];

  for (const item of cases) {
    const env = createManagedPopup(t, { onGet: item.onGet });
    await env.flushMicrotasks();
    assertStatus(env.status, item.expected, "error", "alert");
    assert.equal(env.checkRateLimitButton.disabled, true);
    assert.equal(env.rateLimitValue.textContent, "Kein Token hinterlegt (REST-Modus aktiv).");
    assert.equal(env.loadModeSelect.value, "auto");
  }
});

test("handles chrome.storage.local.set errors when saving token without overwriting state", async (t) => {
  const cachedLimit = { remaining: 4200, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 2 };
  const cases = [
    {
      onSet: rejectWith(new Error("Quota exceeded")),
      expected: "Token konnte nicht gespeichert werden: Quota exceeded"
    },
    {
      onSet: callbackWithLastError("Write denied", undefined),
      expected: "Token konnte nicht gespeichert werden: Write denied"
    }
  ];

  for (const item of cases) {
    const env = createManagedPopup(t, {
      initialStorage: { githubToken: "ghp_old", graphqlRateLimit: cachedLimit },
      onSet: item.onSet
    });
    env.tokenInput.value = "  ghp_new  ";
    env.saveButton.click();
    await env.flushMicrotasks();

    assertStatus(env.status, item.expected, "error", "alert");
    assert.equal(env.tokenInput.value, "  ghp_new  ");
    assert.equal(env.storage.githubToken, "ghp_old");
    assert.deepEqual(env.storage.graphqlRateLimit, cachedLimit);
    assert.equal(env.rateLimitValue.textContent, "4200 / 5000 Punkte verfügbar");
  }
});

test("reports error when token save succeeds but clearing old rate-limit cache fails", async (t) => {
  const cachedLimit = { remaining: 4200, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 2 };
  const env = createManagedPopup(t, {
    initialStorage: { githubToken: "ghp_old", graphqlRateLimit: cachedLimit },
    onRemove: rejectWith(new Error("Cache remove failed"))
  });

  env.tokenInput.value = "  ghp_new  ";
  env.saveButton.click();
  await env.flushMicrotasks();

  assert.equal(env.storage.githubToken, "ghp_new");
  assert.equal(env.tokenInput.value, "ghp_new");
  assert.equal(env.checkRateLimitButton.disabled, false);
  assertStatus(
    env.status,
    "Token gespeichert, aber Rate-Limit-Cache konnte nicht zurückgesetzt werden: Cache remove failed",
    "error",
    "alert"
  );
});

test("handles chrome.storage.local.remove errors without clearing token or cached rate limit", async (t) => {
  const cachedLimit = { remaining: 4200, limit: 5000, resetAt: "2026-12-25T19:00:00Z", cost: 2 };
  const cases = [
    {
      onRemove: rejectWith(new Error("Remove failed")),
      expected: "Token konnte nicht entfernt werden: Remove failed"
    },
    {
      onRemove: callbackWithLastError("Storage busy", undefined),
      expected: "Token konnte nicht entfernt werden: Storage busy"
    }
  ];

  for (const item of cases) {
    const env = createManagedPopup(t, {
      initialStorage: { githubToken: "ghp_keep", graphqlRateLimit: cachedLimit },
      onRemove: item.onRemove
    });
    env.removeButton.click();
    await env.flushMicrotasks();

    assertStatus(env.status, item.expected, "error", "alert");
    assert.equal(env.tokenInput.value, "ghp_keep");
    assert.equal(env.storage.githubToken, "ghp_keep");
    assert.equal(env.checkRateLimitButton.disabled, false);
    assert.equal(env.rateLimitValue.textContent, "4200 / 5000 Punkte verfügbar");
  }
});

test("handles chrome.storage.local.set errors on loadMode change and reverts select value", async (t) => {
  const cases = [
    {
      onSet: rejectWith(new Error("Mode save failed")),
      expected: "Lademodus konnte nicht gespeichert werden: Mode save failed"
    },
    {
      onSet: callbackWithLastError("Read-only storage", undefined),
      expected: "Lademodus konnte nicht gespeichert werden: Read-only storage"
    }
  ];

  for (const item of cases) {
    const env = createManagedPopup(t, {
      initialStorage: { loadMode: "auto" },
      onSet: item.onSet
    });
    env.loadModeSelect.value = "rest";
    env.loadModeSelect.dispatchEvent(new env.window.Event("change"));
    await env.flushMicrotasks();

    assert.equal(env.loadModeSelect.value, "auto");
    assert.notEqual(env.storage.loadMode, "rest");
    assertStatus(env.status, item.expected, "error", "alert");
  }
});

test("covers error message fallbacks, double-settled storage calls, invalid dates, and click guards", async (t) => {
  let forceEmptyLastError = false;
  const emptyLastErrEnv = createManagedPopup(t, {
    initialStorage: { githubToken: "ghp_tok" },
    onSet: (_arg, callback) => {
      forceEmptyLastError = true;
      try {
        callback();
      } finally {
        forceEmptyLastError = false;
      }
    }
  });
  Object.defineProperty(emptyLastErrEnv.window.chrome.runtime, "lastError", {
    get: () => (forceEmptyLastError ? { message: "" } : null),
    configurable: true
  });
  emptyLastErrEnv.tokenInput.value = "ghp_next";
  emptyLastErrEnv.saveButton.click();
  await emptyLastErrEnv.flushMicrotasks();
  assertStatus(
    emptyLastErrEnv.status,
    "Token konnte nicht gespeichert werden: Unbekannter Speicherfehler.",
    "error",
    "alert"
  );

  const stringErrEnv = createManagedPopup(t, { onGet: rejectWith("  Custom error  ") });
  await stringErrEnv.flushMicrotasks();
  assertStatus(stringErrEnv.status, "Einstellungen konnten nicht geladen werden: Custom error", "error", "alert");

  const objErrEnv = createManagedPopup(t, { onGet: rejectWith({ message: 42 }) });
  await objErrEnv.flushMicrotasks();
  assertStatus(
    objErrEnv.status,
    "Einstellungen konnten nicht geladen werden: Unbekannter Speicherfehler.",
    "error",
    "alert"
  );

  const doubleSuccessEnv = createManagedPopup(t, {
    initialStorage: { githubToken: "ghp_tok" },
    onSet: (_arg, callback) => {
      callback();
      return Promise.resolve();
    }
  });
  doubleSuccessEnv.tokenInput.value = "ghp_next";
  doubleSuccessEnv.saveButton.click();
  await doubleSuccessEnv.flushMicrotasks();
  assertStatus(doubleSuccessEnv.status, SAVED_STATUS, "success");

  const doubleFailEnv = createManagedPopup(t, {
    initialStorage: { githubToken: "ghp_tok" },
    onSet: (_arg, callback, _store, helpers) => {
      helpers.withLastError("First fail", () => callback());
      return Promise.reject(new Error("Second fail"));
    }
  });
  doubleFailEnv.tokenInput.value = "ghp_next";
  doubleFailEnv.saveButton.click();
  await doubleFailEnv.flushMicrotasks();
  assertStatus(doubleFailEnv.status, "Token konnte nicht gespeichert werden: First fail", "error", "alert");

  const invalidDateEnv = createManagedPopup(t, {
    initialStorage: {
      githubToken: "ghp_tok",
      graphqlRateLimit: { remaining: 100, limit: 5000, resetAt: "not-a-date", cost: 0 }
    }
  });
  assert.equal(invalidDateEnv.rateLimitMeta.textContent, "");

  const undefinedStoreEnv = createManagedPopup(t, {
    onGet: (_arg, callback) => callback(undefined)
  });
  await undefinedStoreEnv.flushMicrotasks();
  assert.equal(undefinedStoreEnv.tokenInput.value, "");
  assert.equal(undefinedStoreEnv.loadModeSelect.value, "auto");

  undefinedStoreEnv.checkRateLimitButton.dispatchEvent(new undefinedStoreEnv.window.Event("click"));
  assert.equal(undefinedStoreEnv.sentMessages.length, 0);

  const badRespEnv = createManagedPopup(t, { initialStorage: { githubToken: "ghp_tok" } });
  badRespEnv.checkRateLimitButton.click();
  badRespEnv.checkRateLimitButton.dispatchEvent(new badRespEnv.window.Event("click"));
  assert.equal(badRespEnv.sentMessages.length, 1);

  badRespEnv.pendingRequests[0].respond({ ok: false });
  assertStatus(badRespEnv.status, "Rate-Limit konnte nicht abgerufen werden.", "error", "alert");

  badRespEnv.checkRateLimitButton.click();
  badRespEnv.pendingRequests[1].respond({ ok: true, rateLimit: { remaining: "bad", limit: 0 } });
  assertStatus(badRespEnv.status, "Rate-Limit konnte nicht abgerufen werden.", "error", "alert");

  badRespEnv.emitStorageChange(null, "local");
  badRespEnv.emitStorageChange({ loadMode: { newValue: "rest" } }, "local");
  assert.equal(badRespEnv.loadModeSelect.value, "rest");
});

test("renders extension version badge from chrome.runtime.getManifest and handles missing or invalid values", (t) => {
  const defaultEnv = createManagedPopup(t);
  assert.equal(defaultEnv.versionBadge.textContent, "v0.0.1");
  assert.equal(defaultEnv.versionBadge.title, "Version 0.0.1");
  assert.equal(defaultEnv.versionBadge.getAttribute("aria-label"), "Version 0.0.1");

  const trimmedEnv = createManagedPopup(t, { manifest: { version: " 0.2.0 " } });
  assert.equal(trimmedEnv.versionBadge.textContent, "v0.2.0");
  assert.equal(trimmedEnv.versionBadge.title, "Version 0.2.0");

  const emptyCases = [
    { omitGetManifest: true },
    { manifest: null },
    { manifest: {} },
    { manifest: { version: "   " } },
    { manifest: { version: 123 } }
  ];
  for (const options of emptyCases) {
    const env = createManagedPopup(t, options);
    assert.equal(env.versionBadge.textContent, "");
    assert.equal(env.versionBadge.getAttribute("title"), null);
    assert.equal(env.versionBadge.getAttribute("aria-label"), null);
  }
});
