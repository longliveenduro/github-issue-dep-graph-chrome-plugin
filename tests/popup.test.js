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

test("saves trimmed token to chrome.storage.local and shows confirmation status", async (t) => {
  const env = createManagedPopup(t);

  env.tokenInput.value = "  github_pat_12345 \t\n";
  env.saveButton.click();
  await env.flushMicrotasks();

  assert.deepEqual(env.storageCalls.set, [{ githubToken: "github_pat_12345" }]);
  assert.equal(env.storage.githubToken, "github_pat_12345");
  assert.equal(env.status.textContent, SAVED_STATUS);
});

test("warns on empty or whitespace-only input without overwriting stored token", async (t) => {
  const env = createManagedPopup(t, {
    initialStorage: { githubToken: "ghp_keep_me" }
  });

  for (const candidate of ["", "   \t\n  "]) {
    env.tokenInput.value = candidate;
    env.saveButton.click();
    await env.flushMicrotasks();
    assert.equal(env.status.textContent, EMPTY_WARNING);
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
  assert.equal(env.status.textContent, REMOVED_STATUS);
});

test("supports full save, overwrite, empty-warning, and remove lifecycle in one session", async (t) => {
  const env = createManagedPopup(t);

  env.tokenInput.value = "first_token";
  env.saveButton.click();
  await env.flushMicrotasks();
  assert.equal(env.storage.githubToken, "first_token");
  assert.equal(env.status.textContent, SAVED_STATUS);

  env.tokenInput.value = "  second_token  ";
  env.saveButton.click();
  await env.flushMicrotasks();
  assert.equal(env.storage.githubToken, "second_token");
  assert.equal(env.status.textContent, SAVED_STATUS);

  env.tokenInput.value = "   ";
  env.saveButton.click();
  await env.flushMicrotasks();
  assert.equal(env.storage.githubToken, "second_token");
  assert.equal(env.status.textContent, EMPTY_WARNING);

  env.removeButton.click();
  await env.flushMicrotasks();
  assert.equal(Object.prototype.hasOwnProperty.call(env.storage, "githubToken"), false);
  assert.equal(env.tokenInput.value, "");
  assert.equal(env.status.textContent, REMOVED_STATUS);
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
  assert.equal(fallbackEnv.status.textContent, "Lademodus gespeichert: Nur REST.");

  fallbackEnv.loadModeSelect.value = "auto";
  fallbackEnv.loadModeSelect.dispatchEvent(new fallbackEnv.window.Event("change"));
  await fallbackEnv.flushMicrotasks();
  assert.equal(fallbackEnv.storage.loadMode, "auto");
  assert.equal(fallbackEnv.status.textContent, "Lademodus gespeichert: Auto (GraphQL mit Token).");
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
  assert.equal(env.rateLimitValue.textContent, "4200 / 5000 Punkte verfügbar");

  env.tokenInput.value = "ghp_new";
  env.saveButton.click();
  await env.flushMicrotasks();
  assert.deepEqual(env.storageCalls.remove, ["graphqlRateLimit"]);
  assert.equal(Object.prototype.hasOwnProperty.call(env.storage, "graphqlRateLimit"), false);
  assert.equal(env.rateLimitValue.textContent, "Noch keine GraphQL-Daten vorhanden.");
});

test("handles manual rate-limit check in-flight state, success, error, and runtime.lastError", (t) => {
  const env = createManagedPopup(t, { initialStorage: { githubToken: "ghp_tok" } });
  const futureReset = new Date(Date.now() + 1800 * 1000).toISOString();

  env.checkRateLimitButton.click();
  assert.equal(env.sentMessages.length, 1);
  assert.deepEqual(env.sentMessages[0], { type: "CHECK_GRAPHQL_RATE_LIMIT" });
  assert.equal(env.checkRateLimitButton.disabled, true);
  assert.equal(env.status.textContent, "Prüfe GraphQL-Rate-Limit …");

  env.checkRateLimitButton.click();
  assert.equal(env.sentMessages.length, 1);

  env.pendingRequests[0].respond({
    ok: true,
    rateLimit: { remaining: 4999, limit: 5000, resetAt: futureReset, cost: 0 }
  });
  assert.equal(env.checkRateLimitButton.disabled, false);
  assert.equal(env.rateLimitValue.textContent, "4999 / 5000 Punkte verfügbar");
  assert.equal(env.status.textContent, "GraphQL-Rate-Limit aktualisiert.");

  env.checkRateLimitButton.click();
  env.pendingRequests[1].respond({ ok: false, error: "Token abgelehnt." });
  assert.equal(env.checkRateLimitButton.disabled, false);
  assert.equal(env.status.textContent, "Token abgelehnt.");
  assert.equal(env.rateLimitValue.textContent, "4999 / 5000 Punkte verfügbar");

  env.checkRateLimitButton.click();
  env.pendingRequests[2].respond(undefined, "Worker stopped");
  assert.equal(env.checkRateLimitButton.disabled, false);
  assert.equal(env.status.textContent, "Erweiterungsfehler: Worker stopped");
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
