const tokenInput = document.getElementById("token");
const loadModeSelect = document.getElementById("load-mode");
const checkRateLimitButton = document.getElementById("check-rate-limit");
const rateLimitValue = document.getElementById("rate-limit-value");
const rateLimitMeta = document.getElementById("rate-limit-meta");
const status = document.getElementById("status");

let savedToken = "";
let currentRateLimit = null;
let checkingRateLimit = false;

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
    tokenInput.value = data.githubToken;
    savedToken = data.githubToken.trim();
  }
  loadModeSelect.value = normalizeLoadMode(data.loadMode);
  currentRateLimit = isValidRateLimit(data.graphqlRateLimit) ? data.graphqlRateLimit : null;
  renderRateLimit();
}

function fallbackRateLimitError(response) {
  return (response && response.error) || "Rate-Limit konnte nicht abgerufen werden.";
}

function rateLimitErrorMessage(response) {
  if (chrome.runtime.lastError) {
    return `Erweiterungsfehler: ${chrome.runtime.lastError.message}`;
  }
  if (!response || !response.ok) return fallbackRateLimitError(response);
  return isValidRateLimit(response.rateLimit) ? "" : "Rate-Limit konnte nicht abgerufen werden.";
}

function handleRateLimitResponse(response) {
  checkingRateLimit = false;
  const errorMessage = rateLimitErrorMessage(response);
  if (errorMessage) {
    status.textContent = errorMessage;
    renderRateLimit();
    return;
  }
  currentRateLimit = response.rateLimit;
  renderRateLimit();
  status.textContent = "GraphQL-Rate-Limit aktualisiert.";
}

function applyLocalStorageChange(changes, areaName) {
  if (areaName !== "local" || !changes) return;
  if (changes.loadMode) {
    loadModeSelect.value = normalizeLoadMode(changes.loadMode.newValue);
  }
  if (changes.graphqlRateLimit) {
    const nextLimit = changes.graphqlRateLimit.newValue;
    currentRateLimit = isValidRateLimit(nextLimit) ? nextLimit : null;
    renderRateLimit();
  }
}

chrome.storage.local.get(["githubToken", "loadMode", "graphqlRateLimit"], applyInitialStorage);

if (chrome.storage && chrome.storage.onChanged && typeof chrome.storage.onChanged.addListener === "function") {
  chrome.storage.onChanged.addListener(applyLocalStorageChange);
}

document.getElementById("save").addEventListener("click", async () => {
  const token = tokenInput.value.trim();
  if (!token) {
    status.textContent = "Bitte einen Token eintragen oder auf Entfernen klicken.";
    return;
  }
  await chrome.storage.local.set({ githubToken: token });
  if (savedToken && savedToken !== token) {
    await chrome.storage.local.remove("graphqlRateLimit");
    currentRateLimit = null;
  }
  savedToken = token;
  renderRateLimit();
  status.textContent = "Token lokal gespeichert.";
});

document.getElementById("remove").addEventListener("click", async () => {
  await chrome.storage.local.remove(["githubToken", "graphqlRateLimit"]);
  savedToken = "";
  currentRateLimit = null;
  tokenInput.value = "";
  renderRateLimit();
  status.textContent = "Token entfernt.";
});

loadModeSelect.addEventListener("change", async () => {
  const mode = normalizeLoadMode(loadModeSelect.value);
  loadModeSelect.value = mode;
  await chrome.storage.local.set({ loadMode: mode });
  status.textContent = mode === "rest"
    ? "Lademodus gespeichert: Nur REST."
    : "Lademodus gespeichert: Auto (GraphQL mit Token).";
});

checkRateLimitButton.addEventListener("click", () => {
  if (checkingRateLimit || !savedToken) return;
  checkingRateLimit = true;
  renderRateLimit();
  status.textContent = "Prüfe GraphQL-Rate-Limit …";
  chrome.runtime.sendMessage({ type: "CHECK_GRAPHQL_RATE_LIMIT" }, handleRateLimitResponse);
});
