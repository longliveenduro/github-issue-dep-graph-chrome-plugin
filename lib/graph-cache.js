((globalScope) => {
  const DEFAULT_TTL_MS = 120 * 1000;
  const DEFAULT_MAX_ENTRIES = 50;
  const FNV_OFFSET = 2166136261;
  const FNV_PRIME = 16777619;

  function defaultNow() {
    return Date.now();
  }

  function hashString(input) {
    let hash = FNV_OFFSET;
    for (let i = 0; i < input.length; i += 1) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, FNV_PRIME);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function tokenFingerprint(token) {
    const trimmed = typeof token === "string" ? token.trim() : "";
    if (!trimmed) return "anon";
    return `tok:${trimmed.length}:${hashString(trimmed)}`;
  }

  function trimText(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  const MESSAGE_MODES = {
    LOAD_DEPENDENCY_GRAPH: "issue",
    LOAD_LIST_DEPENDENCY_GRAPH: "list"
  };

  function messageMode(message) {
    if (!message || typeof message !== "object") return "";
    return MESSAGE_MODES[message.type] || "";
  }

  function extractIssueNumber(raw) {
    return raw === undefined || raw === null ? "" : String(raw).trim();
  }

  function extractListQuery(raw) {
    if (raw !== undefined && typeof raw !== "string") return null;
    return trimText(raw);
  }

  function extractTarget(mode, repo) {
    return mode === "issue" ? extractIssueNumber(repo.number) : extractListQuery(repo.query);
  }

  function normalizeLoadMode(settings) {
    return settings && settings.loadMode === "rest" ? "rest" : "auto";
  }

  function isInvalidTarget(mode, target) {
    return target === null || (mode === "issue" && !target);
  }

  function extractRepoNames(repo) {
    if (!repo) return null;
    const owner = trimText(repo.owner);
    const name = trimText(repo.name);
    return owner && name ? { owner, name } : null;
  }

  function tokenStatusFor(settings) {
    return tokenFingerprint(settings && settings.token);
  }

  function buildCacheKey(message, settings) {
    const mode = messageMode(message);
    const names = mode ? extractRepoNames(message.repo) : null;
    if (!names) return "";
    const target = extractTarget(mode, message.repo);
    if (isInvalidTarget(mode, target)) return "";
    return JSON.stringify([mode, names.owner, names.name, target, tokenStatusFor(settings), normalizeLoadMode(settings)]);
  }

  function clonePayload(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function stripCacheMetadata(value) {
    const copy = clonePayload(value);
    delete copy.cached;
    delete copy.cachedAt;
    delete copy.cacheAgeMs;
    return copy;
  }

  function resolvePositiveNumber(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
  }

  function isExpired(entry, currentNow) {
    return currentNow >= entry.expiresAt;
  }

  function resolveClock(options) {
    return options && typeof options.now === "function" ? options.now : defaultNow;
  }

  function isCacheable(key, value) {
    return Boolean(key) && Boolean(value) && value.ok === true;
  }

  function touchEntry(entries, key, entry) {
    entries.delete(key);
    entries.set(key, entry);
  }

  function evictOldestIfNeeded(entries, key, maxEntries) {
    if (entries.has(key) || entries.size < maxEntries) return;
    const oldestKey = entries.keys().next().value;
    entries.delete(oldestKey);
  }

  function deleteIfExpired(entries, key, entry, currentNow) {
    if (isExpired(entry, currentNow)) entries.delete(key);
  }

  function pruneExpiredEntries(entries, currentNow) {
    for (const [key, entry] of entries) {
      deleteIfExpired(entries, key, entry, currentNow);
    }
  }

  function createGraphCache(options) {
    const opts = options || {};
    const ttlMs = resolvePositiveNumber(opts.ttlMs, DEFAULT_TTL_MS);
    const maxEntries = resolvePositiveNumber(opts.maxEntries, DEFAULT_MAX_ENTRIES);
    const now = resolveClock(opts);
    const entries = new Map();

    function prune() {
      pruneExpiredEntries(entries, now());
    }

    function get(key) {
      if (!key || !entries.has(key)) return null;
      const entry = entries.get(key);
      const currentNow = now();
      if (isExpired(entry, currentNow)) {
        entries.delete(key);
        return null;
      }
      touchEntry(entries, key, entry);
      return {
        value: clonePayload(entry.value),
        cachedAt: entry.createdAt,
        ageMs: Math.max(0, currentNow - entry.createdAt),
        expiresAt: entry.expiresAt
      };
    }

    function set(key, value) {
      if (!isCacheable(key, value)) return false;
      const currentNow = now();
      prune();
      evictOldestIfNeeded(entries, key, maxEntries);
      entries.set(key, {
        value: stripCacheMetadata(value),
        createdAt: currentNow,
        expiresAt: currentNow + ttlMs
      });
      return true;
    }

    return {
      get,
      set,
      delete: (key) => entries.delete(key),
      clear: () => entries.clear(),
      prune,
      size: () => entries.size
    };
  }

  const api = {
    DEFAULT_TTL_MS,
    DEFAULT_MAX_ENTRIES,
    tokenFingerprint,
    buildCacheKey,
    createGraphCache
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    globalScope.GhDepGraphCache = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
