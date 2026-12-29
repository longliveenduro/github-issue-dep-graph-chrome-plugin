"use strict";

const REPO_OWNER = "e2e-owner";
const REPO_NAME = "e2e-repo";
const REPO_SLUG = `${REPO_OWNER}/${REPO_NAME}`;
const REPO_PREFIX = `/repos/${REPO_SLUG}`;
const GITHUB_ORIGIN = "https://github.com";
const API_ORIGIN = "https://api.github.com";
const DETAIL_URL = `${GITHUB_ORIGIN}/${REPO_SLUG}/issues/10`;
const LIST_URL = `${GITHUB_ORIGIN}/${REPO_SLUG}/issues`;
const TEST_TOKEN = "ghp_e2e_secret_token";
const TRUNCATED_SUFFIX = " · Darstellung gekürzt (Limit erreicht)";

function nodeId(ref) {
  return typeof ref === "string" ? ref : `${REPO_SLUG}#${ref}`;
}

function edgeKey(from, to) {
  return `${nodeId(from)}->${nodeId(to)}`;
}

function makeRestIssue(number, title, summary, overrides) {
  const issue = {
    number,
    title,
    state: "open",
    html_url: `${GITHUB_ORIGIN}/${REPO_OWNER}/${REPO_NAME}/issues/${number}`,
    repository_url: `${API_ORIGIN}/repos/${REPO_OWNER}/${REPO_NAME}`,
    pull_request: null
  };
  if (summary) issue.issue_dependencies_summary = summary;
  return overrides ? Object.assign(issue, overrides) : issue;
}

function makeExternalRestIssue(owner, repo, number, title, overrides) {
  const externalMeta = {
    html_url: `${GITHUB_ORIGIN}/${owner}/${repo}/issues/${number}`,
    repository_url: `${API_ORIGIN}/repos/${owner}/${repo}`
  };
  return makeRestIssue(number, title, null, Object.assign(externalMeta, overrides));
}

function makeRestPullRequest(number, title, overrides) {
  const prMeta = { pull_request: { url: `${API_ORIGIN}/pulls/${number}` } };
  return makeRestIssue(number, title, null, Object.assign(prMeta, overrides));
}

function makeSummary(blockedBy, blocking) {
  return {
    blocked_by: blockedBy,
    total_blocked_by: blockedBy,
    blocking,
    total_blocking: blocking
  };
}

function restDepEntries(number, blockedBy, blocking) {
  return [
    [`${REPO_PREFIX}/issues/${number}/dependencies/blocked_by`, blockedBy],
    [`${REPO_PREFIX}/issues/${number}/dependencies/blocking`, blocking]
  ];
}

function makeGqlSummary(blockedBy, blocking) {
  return {
    blockedBy,
    totalBlockedBy: blockedBy,
    blocking,
    totalBlocking: blocking
  };
}

function makeGqlIssue(id, number, title, summary, overrides) {
  const issue = {
    __typename: "Issue",
    id,
    number,
    title,
    state: "OPEN",
    url: `${GITHUB_ORIGIN}/${REPO_OWNER}/${REPO_NAME}/issues/${number}`,
    repository: {
      name: REPO_NAME,
      owner: { login: REPO_OWNER }
    }
  };
  if (summary) issue.issueDependenciesSummary = summary;
  return overrides ? Object.assign(issue, overrides) : issue;
}

function makeGqlNode(number, title, blockedByCount, blockingCount, overrides) {
  const summary = blockedByCount === undefined ? null : makeGqlSummary(blockedByCount, blockingCount);
  return makeGqlIssue(`I_e2e_${number}`, number, title, summary, overrides);
}

function makeGqlPullRequest(number, title) {
  return { __typename: "PullRequest", id: `PR_${number}`, number, title };
}

function makeConnection(nodes, pageInfo) {
  return {
    pageInfo: pageInfo || { hasNextPage: false, endCursor: null },
    nodes
  };
}

function makeGqlBatchEntry(issue, blockedBy, blocking) {
  return Object.assign({}, issue, {
    blockedBy: makeConnection(blockedBy),
    blocking: makeConnection(blocking)
  });
}

function buildChainGqlNode(number, index, lastIndex, titlePrefix) {
  const prefix = titlePrefix || "Chain";
  return makeGqlNode(number, `${prefix} ${number}`, Number(index > 0), Number(index < lastIndex));
}

function optionalNeighbor(nodes, index) {
  if (index < 0) return [];
  if (index >= nodes.length) return [];
  return [nodes[index]];
}

function buildChainBatchEntry(nodes, index) {
  return makeGqlBatchEntry(nodes[index], optionalNeighbor(nodes, index - 1), optionalNeighbor(nodes, index + 1));
}

function buildGqlChainFixtures(numbers, titlePrefix) {
  const lastIndex = numbers.length - 1;
  const nodes = numbers.map((num, idx) => buildChainGqlNode(num, idx, lastIndex, titlePrefix));
  const pages = nodes.map((node) => [node]);
  const batchEntries = nodes.map((_node, idx) => buildChainBatchEntry(nodes, idx));
  return { nodes, pages, batchEntries };
}

module.exports = {
  REPO_OWNER,
  REPO_NAME,
  REPO_SLUG,
  REPO_PREFIX,
  GITHUB_ORIGIN,
  API_ORIGIN,
  DETAIL_URL,
  LIST_URL,
  TEST_TOKEN,
  TRUNCATED_SUFFIX,
  nodeId,
  edgeKey,
  makeRestIssue,
  makeExternalRestIssue,
  makeRestPullRequest,
  makeSummary,
  restDepEntries,
  makeGqlSummary,
  makeGqlIssue,
  makeGqlNode,
  makeGqlPullRequest,
  makeConnection,
  makeGqlBatchEntry,
  buildGqlChainFixtures
};
