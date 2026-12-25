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

test("loads an existing stored token into the password input on startup", (t) => {
  const env = createManagedPopup(t, {
    initialStorage: { githubToken: "ghp_existing_token" }
  });

  assert.deepEqual(env.storageCalls.get, ["githubToken"]);
  assert.equal(env.tokenInput.type, "password");
  assert.equal(env.tokenInput.value, "ghp_existing_token");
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

  assert.deepEqual(env.storageCalls.remove, ["githubToken"]);
  assert.equal(Object.prototype.hasOwnProperty.call(env.storage, "githubToken"), false);
  assert.equal(env.tokenInput.value, "");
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
