# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed

- Consolidated shared Playwright E2E helpers, fixture builders, assertions, and lifecycle setup across all four suites (`extension`, `error-paths`, `interactions`, `search-pagination`) into `tests/e2e/helpers/` by adding `e2e-fixtures.js` and `e2e-assertions.js` and extending `extension-harness.js` (`createE2eSuite`, `openPanelAndWaitStatus`, `saveTokenInPopup`, `openAuthenticatedPanel`, `cardLocator`, `edgeLocator`, `navigateSpa`, `setColorMode`, `closePages`) while keeping `mock-github-routes.js` exports backward-compatible; tightened ESLint limits to `3/1/1` for `tests/e2e/helpers/**/*.js`, `3/1/2` for `tests/e2e/**/*.js`, and `2/1/2` for `tests/e2e/*.e2e.test.js` (#49).
- Derive the packaged extension version from the Git release tag (bare `X.Y.Z` default, optional `vX.Y.Z`) via `npm run package -- --tag <tag>` / `--version <version>` and `.github/workflows/release.yml` (triggers on `[0-9]*` and `v[0-9]*`, validates `dist/unpacked/manifest.json` and the ZIP's `manifest.json`), reset repo dev version to `0.0.1` across `manifest.json`/`package.json`/`package-lock.json`, switch `npm run release:prepare` to bare tags using the highest reachable release tag as bump base (checking both `X.Y.Z` and `vX.Y.Z` for local collisions), display the manifest version badge in the popup header (`#extension-version`), and tighten ESLint rules for `popup.js` (`5/1/1`) and `scripts/**/*.js` (`5/2/1`) (#39).

### Added

- Short-term in-memory service-worker graph cache (`lib/graph-cache.js`, 120s TTL, LRU max 50 entries, cache keys over mode/repo/target/hashed token fingerprint/loadMode, invalidation on `githubToken` storage change, caching of `fallbackUsed: true` results, bypass/refresh on **Neu laden** via `forceRefresh`), compact `· aus Cache` status suffix with cache-age tooltip in `content.js`, and race-safe live progress updates per loading phase (`issues`, `issues_loaded`, `batches`, `detail_root`, `detail_batches`, `fallback`) pushed from `background.js` via `chrome.tabs.sendMessage` with `requestId`/`pageKey` guards; added unit, DOM, service-worker, and Playwright E2E coverage (`tests/graph-cache.test.js`, `tests/e2e/cache-progress.e2e.test.js`), updated `tests/package.test.js` allowlist (`lib/graph-cache.js`), and tightened ESLint limits to `4/1/1` for `background.js` and `lib/graph-cache.js` and `5/2/2` for `lib/github-api.js`, `lib/github-graphql.js`, and `lib/graph-builder.js` (#12).
- Expanded `tests/e2e/search-pagination.e2e.test.js` with four deterministic Headless Chromium tests covering automatic `SearchIssuesPage` → REST `/search/issues` fallback (with error tooltip, rate-limit sync, and reload recovery), HTTP `422` search errors (pure REST non-cache recovery and post-GraphQL-fallback propagation), extended search syntax (`OR` parenthesization and trailing `sort:updated-desc` normalization in REST `q` and GraphQL `searchQuery`), and `is:closed` list-route (`state=closed` / `states: ["CLOSED"]`) vs. `is:open is:closed` search-route handling across SPA navigation; centralized `assertErrorStatus` and `ERROR_COLOR_RGB` in `tests/e2e/helpers/e2e-assertions.js` and reused it in `tests/e2e/error-paths.e2e.test.js` (production code unchanged; ESLint limits remain `3/1/1`, `3/1/2`, `2/1/2`) (#55).
- Playwright E2E suite `tests/e2e/search-pagination.e2e.test.js` covering URL search filters (`?q=is%3Aopen+label%3Abug` in header `#meta` and REST/GraphQL Search API routes, PR filtering, and SPA filter transition), multi-page `Link`/`pageInfo` pagination without lost cross-page edges (REST search, GraphQL search, and REST default list), and truncation status (`· Darstellung gekürzt (Limit erreicht)`) via REST `maxPages=2`/`total_count` and GraphQL `maxPages=5`/`issueCount`; additive pagination/search/batch helpers and GraphQL `variables` recording in `tests/e2e/helpers/mock-github-routes.js` (`makeGqlIssue`, `makeGqlSummary`, `makeConnection`, `makeGraphqlSuccessResponse`, `setRestPages`, `setRestSearchPages`, `setGraphqlOperation`, `setGraphqlRepoIssuePages`, `setGraphqlSearchPages`, `setGraphqlBatchNodes`); and tightened ESLint complexity limits to `4/1/1` for `tests/e2e/helpers/**/*.js` and `4/1/2` for `tests/e2e/**/*.js` (simplifying `formatTraceLine` in `tests/e2e/helpers/e2e-artifacts.js` and `waitForCondition` in `tests/e2e/helpers/extension-harness.js`) (#45).
- Expanded `tests/e2e/interactions.e2e.test.js` with three deterministic Headless Chromium tests covering plain wheel scroll vs. `Ctrl`/`Meta`+wheel zoom with cursor-anchored `scrollLeft`/`scrollTop` verification (`computeAnchoredScroll`), 3-cycle highlighting (`hl-both` on cards and cycle edge with `marker-end="url(#gh-dep-arrow-both)"` and `--hl-both`), and live dark-theme highlight colors (`--hl-active`, `--hl-in`, `--hl-out`, `--hl-both` under `html[data-color-mode="dark"]`); tightened ESLint complexity for `tests/e2e/*.e2e.test.js` from `4/1/2` to `3/1/2` (splitting one compound `&&` assertion in `tests/e2e/extension.e2e.test.js`) (#48).
- Failure-only Playwright traces (`-trace.zip`, retain-on-failure by default, opt-out via `E2E_TRACE=0` or `{ trace: false }`, explicit `E2E_TRACE: "1"` in `.github/workflows/ci.yml`) and compact size-capped Shadow DOM snapshots (`-shadow-dom.html` without `<style>`, plus structured summary fields and file references in `-diagnostics.json`/`.log`) in `tests/e2e/helpers/extension-harness.js` and `tests/e2e/helpers/e2e-artifacts.js`; expanded failure-artifact assertions in `tests/e2e/error-paths.e2e.test.js` and forbidden-path guards in `tests/package.test.js`; and tightened ESLint `max-depth: 1` for `tests/e2e/**/*.js` (`5/1/2`) and `tests/e2e/helpers/**/*.js` (`5/1/1`) (#44).
- Playwright E2E interaction test suite (`tests/e2e/interactions.e2e.test.js`) covering transitive hover/focus/`Escape` path highlighting with computed styles and SVG arrow markers, real drag-panning (> 5 px click suppression vs. active short click navigation), viewport Fit-to-View scaling (capped at `100%` for small graphs), and dashed `Kontext`/`Extern` neighbor cards; additive mock-router and harness helpers (`makeRestIssue`, `makeExternalRestIssue`, `makeSummary`, `setRestFixtures`, `addHtmlPath`, `waitForComputedStyle`, `readViewportMetrics`, `readCanvasMetrics`, `readCardDetails`, `readEdgeStyle`); and tightened ESLint rules for `tests/e2e/*.e2e.test.js` (`4/1/2`) (#28).
- Parametrized E2E mock router (`tests/e2e/helpers/mock-github-routes.js`), error-path & fallback Playwright E2E suite (`tests/e2e/error-paths.e2e.test.js`) covering `GraphQL -> REST` fallback with tooltip recovery, HTTP `401`/`403` rate-limit exhaustion, manual REST mode persistence, and popup error flows, automatic failure-only screenshot/diagnostics artifact capture (`tests/e2e/helpers/e2e-artifacts.js`), failure-only CI artifact upload (`e2e-failure-artifacts-node20` in `.github/workflows/ci.yml`), `test-results/` ignore/packaging guards, and tightened ESLint rules for `tests/e2e/**/*.js` (`5/2/2`) and `tests/e2e/helpers/**/*.js` (`5/2/1`) (#27).
- Zero-dependency filtered LCOV coverage gate (`scripts/check-coverage.js` and `scripts/lib/coverage-checker.js`) wired into `npm run test:coverage` and `.github/workflows/ci.yml`: excludes `tests/**`, reports runtime modules and `scripts/**/*.js` separately in console and `$GITHUB_STEP_SUMMARY`, enforces strict per-group and per-file Line/Branch/Funcs thresholds, uploads filtered `coverage/lcov.info` as a CI artifact, and tightens ESLint `complexity` to `max: 5` for `scripts/**/*.js` (#34).
- Expanded branch-coverage edge-case tests across `tests/package.test.js`, `tests/release-prepare.test.js`, `tests/content.test.js`, `tests/popup.test.js`, `tests/graph-builder.test.js`, `tests/graph-layout.test.js`, `tests/graph-interaction.test.js`, and `tests/github-graphql.test.js`, lifting every `scripts/` module above 90% branch coverage and every runtime module above 94% branch coverage without modifying production code (#33).
- Dedicated unit test suite `tests/github-api.test.js` (with `appendCapped` exported from `lib/github-api.js`), zero-dependency `npm run test:coverage` script using Node 20 `--experimental-test-coverage`, absolute VM harness filenames so `background.js`, `content.js`, and `popup.js` appear in coverage reports, and CI coverage summary output in `.github/workflows/ci.yml` (#18).
- Zero-dependency release preparation script (`npm run release:prepare`) with Chrome MV3 version bumping, `CHANGELOG.md` management, atomic updates with rollback, and dry-run support (#24).
- Deterministic Chrome extension packaging script (`npm run package`), MV3 manifest validator (`npm run validate:manifest`), and tag-based GitHub Release workflow (#6).
- Headless Chromium Playwright E2E smoke test suite (`npm run test:e2e`) and dedicated CI job (#9).

## [1.5.1] - 2026-12-25

### Fixed

- Popup form submission on `Enter` without reloading, semantic status rendering (`data-kind`, `role="alert"`), resilient `chrome.storage.local` error handling with state rollback, and trimmed token input synchronization (#17).

## [1.5.0] - 2026-12-25

### Added

- Auto/REST load mode selector persisted in `chrome.storage.local`, passive and on-demand GraphQL rate-limit display with 0-cost check button, and `Modus: REST (manuell)` status indicator (#11).

## [1.4.0] - 2026-12-25

### Added

- Zoom, drag-panning, fit-to-view, transitive upstream/downstream path highlighting with keyboard focus/`Escape` support, and live GitHub dark/light theme sync (#5).
- Automated unit, DOM, and service-worker test suites for `popup.js` and `background.js` (#8).

## [1.3.0] - 2026-12-25

### Added

- GraphQL batch loading mode when a GitHub token is configured, with automatic REST fallback and transparent panel mode status (#4).

## [1.2.0] - 2026-12-25

### Added

- Dependency graph on repository issues list pages (`/OWNER/REPO/issues`) with URL filter adoption, dashed context/external neighbor nodes, and isolated-issues toggle (#1).
- Modular `lib/` helpers, ESLint complexity enforcement, unit tests, and jsdom DOM/UI tests for `content.js` and SPA navigation (#1, #3).

## [1.1.3] - 2026-12-09

### Fixed

- Improved GitHub SPA/Turbo navigation handling and resilient button re-injection.
