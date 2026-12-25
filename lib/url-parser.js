((globalScope) => {
  const RESERVED_OWNERS = new Set([
    "orgs", "users", "settings", "notifications", "marketplace", "sponsors",
    "topics", "collections", "explore", "features", "enterprise", "login",
    "signup", "apps", "search", "issues", "pulls"
  ]);

  const OPEN_TOKENS = new Set(["is:open", "state:open"]);
  const CLOSED_TOKENS = new Set(["is:closed", "state:closed"]);
  const SIMPLE_QUERY_TOKENS = new Set([
    "is:issue", "type:issue", ...OPEN_TOKENS, ...CLOSED_TOKENS
  ]);

  function isReservedOwner(owner) {
    return RESERVED_OWNERS.has(owner.toLowerCase());
  }

  function extractQueryParam(search) {
    const params = new URLSearchParams(search || "");
    const raw = params.get("q");
    return raw ? raw.trim() : "";
  }

  function parseGitHubPage(pathname, search) {
    if (typeof pathname !== "string") return null;

    const detailMatch = pathname.match(/^\/([^/]+)\/([^/]+)\/issues\/(\d+)\/?$/);
    if (detailMatch && !isReservedOwner(detailMatch[1])) {
      const owner = detailMatch[1];
      const name = detailMatch[2];
      const number = detailMatch[3];
      return {
        mode: "issue",
        owner,
        name,
        number,
        key: `issue:${owner}/${name}#${number}`
      };
    }

    const listMatch = pathname.match(/^\/([^/]+)\/([^/]+)\/issues\/?$/);
    if (listMatch && !isReservedOwner(listMatch[1])) {
      const owner = listMatch[1];
      const name = listMatch[2];
      const query = extractQueryParam(search);
      return {
        mode: "list",
        owner,
        name,
        query,
        key: `list:${owner}/${name}?q=${query}`
      };
    }

    return null;
  }

  function tokenizeQuery(rawQuery) {
    const trimmed = typeof rawQuery === "string" ? rawQuery.trim() : "";
    if (!trimmed) return [];
    return trimmed.split(/\s+/).filter(Boolean);
  }

  function stateFlagsFromTokens(tokens) {
    let hasOpen = false;
    let hasClosed = false;
    for (const token of tokens) {
      const lower = token.toLowerCase();
      if (!SIMPLE_QUERY_TOKENS.has(lower)) return { simple: false };
      hasOpen = hasOpen || OPEN_TOKENS.has(lower);
      hasClosed = hasClosed || CLOSED_TOKENS.has(lower);
    }
    return { simple: true, hasOpen, hasClosed };
  }

  function classifySimpleFlags(flags) {
    if (flags.hasOpen && flags.hasClosed) return { strategy: "search" };
    if (flags.hasOpen) return { strategy: "rest", state: "open" };
    if (flags.hasClosed) return { strategy: "rest", state: "closed" };
    return { strategy: "rest", state: "all" };
  }

  function classifyListQuery(rawQuery) {
    const tokens = tokenizeQuery(rawQuery);
    if (tokens.length === 0) return { strategy: "rest", state: "open" };

    const flags = stateFlagsFromTokens(tokens);
    if (!flags.simple) return { strategy: "search" };
    return classifySimpleFlags(flags);
  }

  function splitSortTokens(rawQuery) {
    const tokens = tokenizeQuery(rawQuery);
    const coreTokens = [];
    const sortTokens = [];
    for (const token of tokens) {
      if (/^sort:\S+$/i.test(token)) {
        sortTokens.push(token);
      } else {
        coreTokens.push(token);
      }
    }
    return {
      core: coreTokens.join(" "),
      sort: sortTokens.join(" ")
    };
  }

  function buildSearchQuery(owner, name, rawQuery) {
    const { core, sort } = splitSortTokens(rawQuery);
    const prefixes = [];
    if (!/(?:^|\s)repo:/i.test(core)) {
      prefixes.push(`repo:${owner}/${name}`);
    }
    if (!/(?:^|\s)(?:is|type):(?:issue|pr)\b/i.test(core)) {
      prefixes.push("is:issue");
    }

    const parts = [...prefixes];
    if (core) {
      parts.push(/\bOR\b/.test(core) ? `(${core})` : core);
    }
    if (sort) parts.push(sort);
    return parts.join(" ");
  }

  function formatFilterLabel(query) {
    const trimmed = typeof query === "string" ? query.trim() : "";
    return trimmed ? `Filter: ${trimmed}` : "Standardfilter: Offene Issues";
  }

  const api = {
    parseGitHubPage,
    classifyListQuery,
    buildSearchQuery,
    formatFilterLabel
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    globalScope.GhDepGraphUrl = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
