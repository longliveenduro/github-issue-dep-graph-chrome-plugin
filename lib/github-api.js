((globalScope) => {
  const API_ROOT = "https://api.github.com";
  const API_VERSION = "2026-03-10";

  const ERROR_MESSAGES = {
    401: "GitHub hat den Token abgelehnt. Bitte den Token in den Erweiterungsoptionen prüfen.",
    404: "Issue oder Repository nicht gefunden. Bei privaten Repositories bitte einen passenden Token hinterlegen.",
    410: "GitHub stellt diesen Abhängigkeits-Endpunkt für diese Ressource nicht bereit (410).",
    422: "Die Suchanfrage konnte von der GitHub-API nicht verarbeitet werden (422). Bitte den Filter prüfen."
  };

  function headersFor(token) {
    const headers = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": API_VERSION
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  }

  function mapApiError(status, remaining) {
    if (status === 403) {
      return remaining === "0"
        ? "GitHub-API-Limit erreicht. Bitte später erneut versuchen oder einen Token hinterlegen."
        : "Zugriff verweigert. Für private Repositories benötigt der Token mindestens Issues: Read-only.";
    }
    return ERROR_MESSAGES[status] || `GitHub-API-Fehler (${status}).`;
  }

  async function apiGet(url, token, fetchImpl) {
    const doFetch = fetchImpl || fetch;
    const response = await doFetch(url, { method: "GET", headers: headersFor(token) });
    if (!response.ok) {
      const remaining = response.headers.get("X-RateLimit-Remaining");
      throw new Error(mapApiError(response.status, remaining));
    }
    return response;
  }

  async function getJson(url, token, fetchImpl) {
    const response = await apiGet(url, token, fetchImpl);
    return response.json();
  }

  function parseNextLink(linkHeader) {
    const link = linkHeader || "";
    const match = link.match(/<([^>]+)>;\s*rel="next"/);
    return match ? match[1] : null;
  }

  function appendCapped(target, items, maxItems) {
    let hitCap = false;
    for (const item of items) {
      if (target.length >= maxItems) {
        hitCap = true;
        break;
      }
      target.push(item);
    }
    return hitCap;
  }

  function readPageOptions(options, defaultPages, defaultItems) {
    const opts = options || {};
    return {
      fetchImpl: opts.fetchImpl,
      onPage: opts.onPage,
      maxPages: opts.maxPages || defaultPages,
      maxItems: opts.maxItems || defaultItems
    };
  }

  function reportPageProgress(onPage, page, maxPages, loadedCount) {
    if (typeof onPage === "function") {
      onPage({ page, maxPages, loadedCount });
    }
  }

  function extractArrayPage(page, filterIssues) {
    if (!Array.isArray(page)) return [];
    return filterIssues ? page.filter((item) => !item.pull_request) : page;
  }

  async function collectArrayPages(startUrl, token, opts, filterIssues) {
    const items = [];
    let nextUrl = startUrl;
    let pages = 0;
    let truncated = false;

    while (nextUrl && pages < opts.maxPages) {
      const response = await apiGet(nextUrl, token, opts.fetchImpl);
      pages += 1;
      const pageItems = extractArrayPage(await response.json(), filterIssues);
      const hitCap = appendCapped(items, pageItems, opts.maxItems);
      reportPageProgress(opts.onPage, pages, opts.maxPages, items.length);
      if (hitCap) {
        truncated = true;
        break;
      }
      nextUrl = parseNextLink(response.headers.get("Link"));
    }

    if (nextUrl) truncated = true;
    return { items, truncated };
  }

  async function getAllPages(url, token, options) {
    const opts = readPageOptions(options, 10, 1000);
    return collectArrayPages(url, token, opts, false);
  }

  async function fetchRepoIssues(owner, name, state, token, options) {
    const opts = readPageOptions(options, 2, 200);
    const encodedOwner = encodeURIComponent(owner);
    const encodedRepo = encodeURIComponent(name);
    const encodedState = encodeURIComponent(state || "open");
    const url = `${API_ROOT}/repos/${encodedOwner}/${encodedRepo}/issues?state=${encodedState}&per_page=100`;
    const result = await collectArrayPages(url, token, opts, true);
    return { issues: result.items, truncated: result.truncated };
  }

  function hasMoreSearchCount(data, seenCount) {
    return Boolean(data && typeof data.total_count === "number" && data.total_count > seenCount);
  }

  function isSearchTruncated(data, seenCount, maxItems, nextUrl) {
    if (data && data.incomplete_results) return true;
    if (nextUrl) return true;
    return hasMoreSearchCount(data, seenCount) || seenCount > maxItems;
  }

  function searchItemsFrom(data) {
    return data && Array.isArray(data.items) ? data.items : [];
  }

  async function fetchSearchIssues(searchQuery, token, options) {
    const opts = readPageOptions(options, 2, 200);
    const encoded = encodeURIComponent(searchQuery);
    let nextUrl = `${API_ROOT}/search/issues?q=${encoded}&advanced_search=true&per_page=100`;
    let pages = 0;
    let seenRaw = 0;
    let truncated = false;
    let lastData = null;
    const issues = [];

    while (nextUrl && pages < opts.maxPages) {
      const response = await apiGet(nextUrl, token, opts.fetchImpl);
      pages += 1;
      lastData = await response.json();
      const rawItems = searchItemsFrom(lastData);
      seenRaw += rawItems.length;
      const hitCap = appendCapped(issues, rawItems.filter((item) => !item.pull_request), opts.maxItems);
      reportPageProgress(opts.onPage, pages, opts.maxPages, issues.length);
      nextUrl = parseNextLink(response.headers.get("Link"));
      if (hitCap) {
        truncated = true;
        break;
      }
    }

    if (isSearchTruncated(lastData, seenRaw, opts.maxItems, nextUrl)) {
      truncated = true;
    }
    return { issues, truncated };
  }

  function dependenciesUrl(node, direction) {
    if (direction !== "blocked_by" && direction !== "blocking") {
      throw new Error("Ungültige Abhängigkeitsrichtung.");
    }
    const owner = encodeURIComponent(node.owner);
    const repo = encodeURIComponent(node.repo);
    return `${API_ROOT}/repos/${owner}/${repo}/issues/${node.number}/dependencies/${direction}?per_page=100`;
  }

  async function fetchDependencies(node, direction, token, fetchImpl) {
    const url = dependenciesUrl(node, direction);
    const result = await getAllPages(url, token, { fetchImpl, maxPages: 10, maxItems: 1000 });
    return result.items;
  }

  const api = {
    API_ROOT,
    API_VERSION,
    headersFor,
    mapApiError,
    apiGet,
    getJson,
    getAllPages,
    parseNextLink,
    appendCapped,
    fetchRepoIssues,
    fetchSearchIssues,
    dependenciesUrl,
    fetchDependencies
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    globalScope.GhDepGraphApi = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
