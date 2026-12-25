# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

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
