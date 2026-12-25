const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseGitHubPage,
  classifyListQuery,
  buildSearchQuery,
  formatFilterLabel
} = require("../lib/url-parser.js");

test("parseGitHubPage parses issue detail URLs", () => {
  assert.deepEqual(parseGitHubPage("/octocat/hello-world/issues/42", ""), {
    mode: "issue",
    owner: "octocat",
    name: "hello-world",
    number: "42",
    key: "issue:octocat/hello-world#42"
  });
  assert.deepEqual(parseGitHubPage("/octocat/hello-world/issues/7/", "?tab=1"), {
    mode: "issue",
    owner: "octocat",
    name: "hello-world",
    number: "7",
    key: "issue:octocat/hello-world#7"
  });
});

test("parseGitHubPage parses issues list URLs and ignores page parameter", () => {
  assert.deepEqual(parseGitHubPage("/octocat/hello-world/issues", ""), {
    mode: "list",
    owner: "octocat",
    name: "hello-world",
    query: "",
    key: "list:octocat/hello-world?q="
  });
  assert.deepEqual(
    parseGitHubPage("/octocat/hello-world/issues/", "?q=is%3Aopen+label%3Abug&page=2"),
    {
      mode: "list",
      owner: "octocat",
      name: "hello-world",
      query: "is:open label:bug",
      key: "list:octocat/hello-world?q=is:open label:bug"
    }
  );
});

test("parseGitHubPage rejects unsupported and reserved GitHub paths", () => {
  assert.equal(parseGitHubPage("/octocat/hello-world/issues/new", ""), null);
  assert.equal(parseGitHubPage("/orgs/my-org/issues", ""), null);
  assert.equal(parseGitHubPage("/users/octocat/issues", ""), null);
  assert.equal(parseGitHubPage("/octocat/hello-world/pulls", ""), null);
  assert.equal(parseGitHubPage("/issues", ""), null);
  assert.equal(parseGitHubPage(null, ""), null);
});

test("classifyListQuery routes simple queries to REST and complex queries to Search", () => {
  assert.deepEqual(classifyListQuery(""), { strategy: "rest", state: "open" });
  assert.deepEqual(classifyListQuery("is:issue is:open"), { strategy: "rest", state: "open" });
  assert.deepEqual(classifyListQuery("type:issue state:closed"), { strategy: "rest", state: "closed" });
  assert.deepEqual(classifyListQuery("is:issue"), { strategy: "rest", state: "all" });
  assert.deepEqual(classifyListQuery("is:open is:closed"), { strategy: "search" });
  assert.deepEqual(classifyListQuery("is:open label:bug"), { strategy: "search" });
  assert.deepEqual(classifyListQuery("is:blocked"), { strategy: "search" });
});

test("buildSearchQuery scopes repo, adds is:issue, wraps OR, and preserves sort", () => {
  assert.equal(
    buildSearchQuery("octo", "repo", "label:bug OR label:feat sort:updated-desc"),
    "repo:octo/repo is:issue (label:bug OR label:feat) sort:updated-desc"
  );
  assert.equal(
    buildSearchQuery("octo", "repo", "repo:other/repo is:issue state:open"),
    "repo:other/repo is:issue state:open"
  );
  assert.equal(
    buildSearchQuery("octo", "repo", "type:issue state:closed sort:created-asc"),
    "repo:octo/repo type:issue state:closed sort:created-asc"
  );
  assert.equal(
    buildSearchQuery("octo", "repo", ""),
    "repo:octo/repo is:issue"
  );
});

test("formatFilterLabel formats empty and non-empty filters", () => {
  assert.equal(formatFilterLabel(""), "Standardfilter: Offene Issues");
  assert.equal(formatFilterLabel("   "), "Standardfilter: Offene Issues");
  assert.equal(formatFilterLabel("label:bug"), "Filter: label:bug");
});
