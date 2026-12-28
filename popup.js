const versionBadge = document.getElementById("extension-version");
const tokenForm = document.getElementById("token-form");
const tokenInput = document.getElementById("token");
const removeButton = document.getElementById("remove");
const loadModeSelect = document.getElementById("load-mode");
const checkRateLimitButton = document.getElementById("check-rate-limit");
const rateLimitValue = document.getElementById("rate-limit-value");
const rateLimitMeta = document.getElementById("rate-limit-meta");
const status = document.getElementById("status");

const EMPTY_TOKEN_WARNING = "Bitte einen Token eintragen oder auf Entfernen klicken.";
const FALLBACK_STORAGE_ERROR = "Unbekannter Speicherfehler.";
const FALLBACK_RATE_LIMIT_ERROR = "Rate-Limit konnte nicht abgerufen werden.";

let savedToken = "";
let savedLoadMode = "auto";
let currentRateLimit = null;
let checkingRateLimit = false;

function setStatus(message, kind) {
  status.textContent = message;
  if (!message) {
    delete status.dataset.kind;
    status.className = "";
    status.setAttribute("role", "status");
    return;
  }
  const normalizedKind = kind || "info";
  status.dataset.kind = normalizedKind;
  status.className = `status-${normalizedKind}`;
  status.setAttribute("role", normalizedKind === "error" ? "alert" : "status");
}

function getRuntimeLastError() {
  const runtime = chrome.runtime;
  const lastError = runtime && runtime.lastError;
  if (!lastError) return "";
  return lastError.message || FALLBACK_STORAGE_ERROR;
}

function readErrorMessage(error) {
  if (typeof error === "string") return error.trim();
  return error && typeof error.message === "string" ? error.message.trim() : "";
}

function formatStorageError(prefix, error) {
  return `${prefix}: ${readErrorMessage(error) || FALLBACK_STORAGE_ERROR}`;
}

function normalizeStorageError(error) {
  if (error instanceof Error) return error;
  return new Error(readErrorMessage(error) || FALLBACK_STORAGE_ERROR);
}

function createStorageFinisher(onSuccess, onError) {
  let settled = false;
  return {
    succeed(value) {
      if (settled) return;
      settled = true;
      onSuccess(value);
    },
    fail(error) {
      if (settled) return;
      settled = true;
      onError(normalizeStorageError(error));
    }
  };
}

function handleStorageCallback(finisher, value) {
  const lastError = getRuntimeLastError();
  if (lastError) {
    finisher.fail(new Error(lastError));
    return;
  }
  finisher.succeed(value);
}

function attachStoragePromise(maybePromise, finisher, onValue) {
  if (!maybePromise || typeof maybePromise.then !== "function") return;
  maybePromise.then(onValue, (error) => {
    finisher.fail(error);
  });
}

function invokeStorage(method, arg, onSuccess, onError) {
  const finisher = createStorageFinisher(onSuccess, onError);
  const onValue = (value) => handleStorageCallback(finisher, value);
  try {
    const maybePromise = chrome.storage.local[method](arg, onValue);
    attachStoragePromise(maybePromise, finisher, onValue);
  } catch (error) {
    finisher.fail(error);
  }
}

function storageAsync(method, arg) {
  return new Promise((resolve, reject) => {
    invokeStorage(method, arg, resolve, reject);
  });
}

function normalizeLoadMode(value) {
  return value === "rest" ? "rest" : "auto";
}

function isValidInt(value, minValue) {
  return typeof value === "number" && Number.isFinite(value) && value >= minValue;
}

function isValidRateLimit(entry) {
  if (!entry || typeof entry !== "object") return false;
  return isValidInt(entry.remaining, 0) && isValidInt(entry.limit, 1);
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function formatLocalTime(iso) {
  if (typeof iso !== "string" || !iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function rateLimitValueClass(entry) {
  if (entry.remaining === 0) return "rate-limit-value exhausted";
  if (entry.remaining / entry.limit <= 0.1) return "rate-limit-value warn";
  return "rate-limit-value";
}

function formatResetPart(resetAt) {
  const timeText = formatLocalTime(resetAt);
  if (!timeText) return "";
  const suffix = Date.parse(resetAt) <= Date.now() ? " (abgelaufen)" : "";
  return `Reset: ${timeText} Uhr${suffix}`;
}

function formatRateLimitMeta(entry) {
  const parts = [];
  const resetPart = formatResetPart(entry.resetAt);
  if (resetPart) parts.push(resetPart);
  if (typeof entry.cost === "number" && entry.cost > 0) {
    parts.push(`Letzte Kosten: ${entry.cost}`);
  }
  const updatedText = formatLocalTime(entry.updatedAt);
  if (updatedText) parts.push(`Stand: ${updatedText} Uhr`);
  return parts.join(" · ");
}

function updateCheckButton() {
  checkRateLimitButton.disabled = checkingRateLimit || !savedToken;
  checkRateLimitButton.title = savedToken
    ? "Aktuelles GraphQL-Rate-Limit ohne Punkteverbrauch abfragen"
    : "Bitte zuerst einen GitHub-Token speichern.";
}

function renderEmptyRateLimit() {
  rateLimitValue.className = "rate-limit-value";
  rateLimitMeta.title = "";
  if (!savedToken) {
    rateLimitValue.textContent = "Kein Token hinterlegt (REST-Modus aktiv).";
    rateLimitMeta.textContent = "";
    return;
  }
  rateLimitValue.textContent = "Noch keine GraphQL-Daten vorhanden.";
  rateLimitMeta.textContent = "Aktualisiert sich bei GraphQL-Abfragen oder per „Jetzt prüfen“.";
}

function renderRateLimit() {
  updateCheckButton();
  if (!isValidRateLimit(currentRateLimit)) {
    renderEmptyRateLimit();
    return;
  }
  rateLimitValue.textContent = `${currentRateLimit.remaining} / ${currentRateLimit.limit} Punkte verfügbar`;
  rateLimitValue.className = rateLimitValueClass(currentRateLimit);
  rateLimitMeta.textContent = formatRateLimitMeta(currentRateLimit);
  rateLimitMeta.title = currentRateLimit.resetAt || "";
}

function applyInitialStorage(stored) {
  const data = stored || {};
  if (typeof data.githubToken === "string") {
    savedToken = data.githubToken.trim();
    tokenInput.value = savedToken;
  }
  savedLoadMode = normalizeLoadMode(data.loadMode);
  loadModeSelect.value = savedLoadMode;
  currentRateLimit = isValidRateLimit(data.graphqlRateLimit) ? data.graphqlRateLimit : null;
  renderRateLimit();
}

function handleInitialStorageError(error) {
  savedToken = "";
  savedLoadMode = "auto";
  currentRateLimit = null;
  loadModeSelect.value = savedLoadMode;
  renderRateLimit();
  setStatus(formatStorageError("Einstellungen konnten nicht geladen werden", error), "error");
}

function fallbackRateLimitError(response) {
  return (response && response.error) || FALLBACK_RATE_LIMIT_ERROR;
}

function rateLimitErrorMessage(response) {
  const lastError = getRuntimeLastError();
  if (lastError) return `Erweiterungsfehler: ${lastError}`;
  if (!response || !response.ok) return fallbackRateLimitError(response);
  return isValidRateLimit(response.rateLimit) ? "" : FALLBACK_RATE_LIMIT_ERROR;
}

function handleRateLimitResponse(response) {
  checkingRateLimit = false;
  const errorMessage = rateLimitErrorMessage(response);
  if (errorMessage) {
    setStatus(errorMessage, "error");
    renderRateLimit();
    return;
  }
  currentRateLimit = response.rateLimit;
  renderRateLimit();
  setStatus("GraphQL-Rate-Limit aktualisiert.", "success");
}

function applyLoadModeChange(change) {
  if (!change) return;
  savedLoadMode = normalizeLoadMode(change.newValue);
  loadModeSelect.value = savedLoadMode;
}

function applyRateLimitChange(change) {
  if (!change) return;
  const nextLimit = change.newValue;
  currentRateLimit = isValidRateLimit(nextLimit) ? nextLimit : null;
  renderRateLimit();
}

function applyLocalStorageChange(changes, areaName) {
  if (areaName !== "local" || !changes) return;
  applyLoadModeChange(changes.loadMode);
  applyRateLimitChange(changes.graphqlRateLimit);
}

async function resetRateLimitOnTokenChange(previousToken, token) {
  if (!previousToken || previousToken === token) return true;
  try {
    await storageAsync("remove", "graphqlRateLimit");
    currentRateLimit = null;
    return true;
  } catch (error) {
    renderRateLimit();
    setStatus(
      formatStorageError("Token gespeichert, aber Rate-Limit-Cache konnte nicht zurückgesetzt werden", error),
      "error"
    );
    return false;
  }
}

async function handleTokenSave() {
  const token = tokenInput.value.trim();
  if (!token) {
    setStatus(EMPTY_TOKEN_WARNING, "warn");
    return;
  }
  const previousToken = savedToken;
  try {
    await storageAsync("set", { githubToken: token });
  } catch (error) {
    setStatus(formatStorageError("Token konnte nicht gespeichert werden", error), "error");
    return;
  }
  tokenInput.value = token;
  savedToken = token;
  const cacheCleared = await resetRateLimitOnTokenChange(previousToken, token);
  if (!cacheCleared) return;
  renderRateLimit();
  setStatus("Token lokal gespeichert.", "success");
}

async function handleTokenRemove() {
  try {
    await storageAsync("remove", ["githubToken", "graphqlRateLimit"]);
  } catch (error) {
    setStatus(formatStorageError("Token konnte nicht entfernt werden", error), "error");
    return;
  }
  savedToken = "";
  currentRateLimit = null;
  tokenInput.value = "";
  renderRateLimit();
  setStatus("Token entfernt.", "success");
}

async function handleLoadModeChange() {
  const mode = normalizeLoadMode(loadModeSelect.value);
  try {
    await storageAsync("set", { loadMode: mode });
  } catch (error) {
    loadModeSelect.value = savedLoadMode;
    setStatus(formatStorageError("Lademodus konnte nicht gespeichert werden", error), "error");
    return;
  }
  savedLoadMode = mode;
  loadModeSelect.value = mode;
  const message = mode === "rest"
    ? "Lademodus gespeichert: Nur REST."
    : "Lademodus gespeichert: Auto (GraphQL mit Token).";
  setStatus(message, "success");
}

function readManifestObject() {
  const runtime = chrome.runtime;
  if (!runtime || typeof runtime.getManifest !== "function") return null;
  return runtime.getManifest();
}

function readExtensionVersion() {
  const manifest = readManifestObject();
  if (!manifest || typeof manifest.version !== "string") return "";
  return manifest.version.trim();
}

function renderExtensionVersion() {
  const version = readExtensionVersion();
  if (!version) {
    versionBadge.textContent = "";
    versionBadge.removeAttribute("title");
    versionBadge.removeAttribute("aria-label");
    return;
  }
  versionBadge.textContent = `v${version}`;
  versionBadge.title = `Version ${version}`;
  versionBadge.setAttribute("aria-label", `Version ${version}`);
}

renderExtensionVersion();

invokeStorage(
  "get",
  ["githubToken", "loadMode", "graphqlRateLimit"],
  applyInitialStorage,
  handleInitialStorageError
);

if (chrome.storage && chrome.storage.onChanged && typeof chrome.storage.onChanged.addListener === "function") {
  chrome.storage.onChanged.addListener(applyLocalStorageChange);
}

tokenForm.addEventListener("submit", (event) => {
  event.preventDefault();
  handleTokenSave();
});

removeButton.addEventListener("click", handleTokenRemove);
loadModeSelect.addEventListener("change", handleLoadModeChange);

checkRateLimitButton.addEventListener("click", () => {
  if (checkingRateLimit || !savedToken) return;
  checkingRateLimit = true;
  renderRateLimit();
  setStatus("Prüfe GraphQL-Rate-Limit …", "info");
  chrome.runtime.sendMessage({ type: "CHECK_GRAPHQL_RATE_LIMIT" }, handleRateLimitResponse);
});
