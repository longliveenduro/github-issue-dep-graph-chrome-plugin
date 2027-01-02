const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DEFAULT_TTL_MS,
  DEFAULT_MAX_ENTRIES,
  tokenFingerprint,
  buildCacheKey,
  createGraphCache
} = require("../lib/graph-cache.js");

test("exposes 120s default TTL and max entry limit", () => {
  assert.equal(DEFAULT_TTL_MS, 120000);
  assert.equal(DEFAULT_MAX_ENTRIES, 50);
});

test("tokenFingerprint anonymizes tokens deterministically without leaking raw secret", () => {
  assert.equal(tokenFingerprint(""), "anon");
  assert.equal(tokenFingerprint("   \t\n "), "anon");
  assert.equal(tokenFingerprint(null), "anon");
  assert.equal(tokenFingerprint(undefined), "anon");
  assert.equal(tokenFingerprint(42), "anon");

  const secret = "ghp_super_secret_token_12345";
  const fpA = tokenFingerprint(secret);
  const fpTrimmed = tokenFingerprint(`  ${secret}  `);
  const fpB = tokenFingerprint("ghp_different_token_12345");
  assert.equal(fpA, fpTrimmed);
  assert.notEqual(fpA, fpB);
  assert.match(fpA, /^tok:28:[0-9a-f]{8}$/);
  assert.equal(fpA.includes(secret), false);
});

test("buildCacheKey includes repo, mode, target, token fingerprint, and loadMode safely", () => {
  const issueMsg = { type: "LOAD_DEPENDENCY_GRAPH", repo: { owner: "octocat", name: "hello", number: "42" } };
  const listMsg = { type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "octocat", name: "hello", query: "  label:bug  " } };

  const keyIssueAuto = buildCacheKey(issueMsg, { token: "tokA", loadMode: "auto" });
  const keyIssueRest = buildCacheKey(issueMsg, { token: "tokA", loadMode: "rest" });
  const keyIssueAnon = buildCacheKey(issueMsg, { token: "", loadMode: "auto" });
  const keyIssueOtherTok = buildCacheKey(issueMsg, { token: "tokB", loadMode: "auto" });
  const keyIssueOtherNum = buildCacheKey(
    { type: "LOAD_DEPENDENCY_GRAPH", repo: { owner: "octocat", name: "hello", number: 43 } },
    { token: "tokA", loadMode: "auto" }
  );
  const keyListBug = buildCacheKey(listMsg, { token: "tokA", loadMode: "auto" });
  const keyListEmpty = buildCacheKey(
    { type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "octocat", name: "hello" } },
    { token: "tokA", loadMode: "auto" }
  );
  const keyListOtherRepo = buildCacheKey(
    { type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "octocat", name: "world", query: "label:bug" } },
    { token: "tokA", loadMode: "auto" }
  );

  const uniqueKeys = new Set([
    keyIssueAuto,
    keyIssueRest,
    keyIssueAnon,
    keyIssueOtherTok,
    keyIssueOtherNum,
    keyListBug,
    keyListEmpty,
    keyListOtherRepo
  ]);
  assert.equal(uniqueKeys.size, 8);
  assert.equal(keyIssueAuto.includes("tokA"), false);

  // Unknown loadMode normalizes to auto; numeric/string issue numbers match.
  assert.equal(buildCacheKey(issueMsg, { token: "tokA", loadMode: "weird" }), keyIssueAuto);
  assert.equal(
    buildCacheKey(
      { type: "LOAD_DEPENDENCY_GRAPH", repo: { owner: "octocat", name: "hello", number: 42 } },
      { token: "tokA" }
    ),
    keyIssueAuto
  );
  assert.equal(
    buildCacheKey(
      { type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "octocat", name: "hello", query: "label:bug" } },
      { token: "tokA" }
    ),
    keyListBug
  );

  // Special delimiter characters do not collide.
  const k1 = buildCacheKey({ type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "a", name: "b:c", query: "d" } });
  const k2 = buildCacheKey({ type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "a:b", name: "c", query: "d" } });
  assert.notEqual(k1, k2);
});

test("buildCacheKey returns empty string for unsupported or malformed messages", () => {
  assert.equal(buildCacheKey(null), "");
  assert.equal(buildCacheKey("bad"), "");
  assert.equal(buildCacheKey({ type: "CHECK_GRAPHQL_RATE_LIMIT" }), "");
  assert.equal(buildCacheKey({ type: "LOAD_DEPENDENCY_GRAPH" }), "");
  assert.equal(buildCacheKey({ type: "LOAD_DEPENDENCY_GRAPH", repo: { owner: "", name: "r", number: 1 } }), "");
  assert.equal(buildCacheKey({ type: "LOAD_DEPENDENCY_GRAPH", repo: { owner: "o", name: " ", number: 1 } }), "");
  assert.equal(buildCacheKey({ type: "LOAD_DEPENDENCY_GRAPH", repo: { owner: "o", name: "r" } }), "");
  assert.equal(buildCacheKey({ type: "LOAD_DEPENDENCY_GRAPH", repo: { owner: "o", name: "r", number: null } }), "");
  assert.equal(buildCacheKey({ type: "LOAD_DEPENDENCY_GRAPH", repo: { owner: "o", name: "r", number: "  " } }), "");
  assert.equal(buildCacheKey({ type: "LOAD_LIST_DEPENDENCY_GRAPH", repo: { owner: "o", name: "r", query: 123 } }), "");
});

test("createGraphCache supports hits, exact TTL expiry, cloning, metadata stripping, and non-ok rejection", () => {
  let nowMs = 10000;
  const cache = createGraphCache({ ttlMs: 120000, now: () => nowMs });

  assert.equal(cache.get(""), null);
  assert.equal(cache.get("missing"), null);
  assert.equal(cache.set("", { ok: true }), false);
  assert.equal(cache.set("k", null), false);
  assert.equal(cache.set("k", { ok: false, error: "fail" }), false);
  assert.equal(cache.size(), 0);

  const original = {
    ok: true,
    mode: "list",
    nodes: [{ id: "o/r#1" }],
    cached: true,
    cachedAt: "2020-01-01T00:00:00.000Z",
    cacheAgeMs: 999
  };
  assert.equal(cache.set("k1", original), true);
  assert.equal(cache.size(), 1);
  original.nodes.push({ id: "mutated" });

  nowMs += 4500;
  const hit = cache.get("k1");
  assert.ok(hit);
  assert.equal(hit.cachedAt, 10000);
  assert.equal(hit.ageMs, 4500);
  assert.equal(hit.expiresAt, 130000);
  assert.deepEqual(hit.value, { ok: true, mode: "list", nodes: [{ id: "o/r#1" }] });
  assert.equal("cached" in hit.value, false);
  assert.equal("cachedAt" in hit.value, false);
  assert.equal("cacheAgeMs" in hit.value, false);

  hit.value.nodes.push({ id: "mutated-after-get" });
  assert.equal(cache.get("k1").value.nodes.length, 1);

  // Overwriting resets TTL.
  nowMs = 120000;
  cache.set("k1", { ok: true, mode: "list", nodes: [] });
  nowMs = 239999;
  assert.ok(cache.get("k1"));
  nowMs = 240000;
  assert.equal(cache.get("k1"), null);
  assert.equal(cache.size(), 0);
});

test("createGraphCache evicts least-recently-used entries, prunes expired ones, and falls back on bad options", () => {
  let nowMs = 1000;
  const cache = createGraphCache({ ttlMs: 5000, maxEntries: 2, now: () => nowMs });

  cache.set("a", { ok: true, id: "a" });
  nowMs = 2000;
  cache.set("b", { ok: true, id: "b" });
  nowMs = 2500;
  assert.equal(cache.get("a").value.id, "a"); // refresh "a" so "b" is oldest
  cache.set("c", { ok: true, id: "c" });
  assert.equal(cache.get("b"), null);
  assert.equal(cache.get("a").value.id, "a");
  assert.equal(cache.get("c").value.id, "c");

  // Updating existing key at max capacity does not evict neighbor.
  cache.set("a", { ok: true, id: "a2" });
  assert.equal(cache.size(), 2);
  assert.equal(cache.get("c").value.id, "c");

  // prune removes expired items before checking capacity (a and c were written at 2500 -> expire at 7500).
  nowMs = 7499;
  cache.prune();
  assert.equal(cache.size(), 2);
  nowMs = 7500;
  cache.prune();
  assert.equal(cache.size(), 0);

  cache.set("x", { ok: true, id: "x" });
  assert.equal(cache.delete("x"), true);
  assert.equal(cache.delete("x"), false);
  cache.set("y", { ok: true, id: "y" });
  cache.clear();
  assert.equal(cache.size(), 0);

  // Invalid numeric options and omitted options fall back cleanly.
  const defaultCache = createGraphCache({ ttlMs: -1, maxEntries: 0 });
  assert.equal(defaultCache.set("d", { ok: true }), true);
  assert.ok(defaultCache.get("d"));
  assert.ok(createGraphCache().set("e", { ok: true }));
});
