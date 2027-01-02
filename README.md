# GitHub Issue Dependency Graph

Version 1.5.0: Ergänzt im Erweiterungs-Popup einen **Lademodus-Schalter** (`Auto (GraphQL mit Token)` / `Nur REST`, gespeichert in `chrome.storage.local`) sowie eine kompakte **GraphQL-Rate-Limit-Anzeige** (`remaining / limit`, Reset-Zeitpunkt, letzte Query-Kosten und Aktualisierungsstand). Die Rate-Limit-Daten werden bei jeder GraphQL-Abfrage passiv erfasst (inkl. `X-RateLimit-*`-Header-Fallback) und lassen sich über **Jetzt prüfen** ohne Punkteverbrauch aktualisieren. Bei manuell aktiviertem REST-Modus zeigt der Panel-Status `Modus: REST (manuell)`.

Version 1.4.0: Ergänzt interaktive Navigation und Fokus für große Issue-Graphen: Zoom-Steuerung (`−`, `100%`, `+`, **Einpassen** sowie `Strg`/`Cmd` + Mausrad), Drag-Panning im Viewport, transitives Pfad-Highlighting für eingehende (`blocked_by`) und ausgehende (`blocking`) Ketten bei Hover und Tastatur-Fokus sowie automatische Übernahme des GitHub-Themes (`html[data-color-mode]` mit Fallback auf `prefers-color-scheme`).

Version 1.3.0: Bei hinterlegtem GitHub-Token lädt die Erweiterung Abhängigkeiten sowohl auf Issue-Detailseiten als auch auf Repository-Issue-Übersichten automatisch im schnelleren **GraphQL-Batch-Lademodus** (mit höheren Limits im Listenmodus) und fällt bei GraphQL-Fehlern oder fehlendem Token sauber auf den bestehenden REST-Modus zurück. Der aktive Lademodus wird transparent im Panel-Status angezeigt (`Modus: GraphQL-Batch` bzw. `Modus: REST-Fallback`).

Chrome-Erweiterung für GitHub.com. Auf Issue-Detailseiten und Issue-Übersichtsseiten in einem Repository blendet sie unten rechts die Schaltfläche **Abhängigkeiten** ein. Die Erkennung läuft auch bei GitHubs dynamischer Navigation (SPA/Turbo) und nach einem verzögerten DOM-Aufbau; der Button wird erneut eingesetzt, falls GitHub den Einfügepunkt beim Rendern ersetzt. Beim Öffnen wird ein Graph aus beiden offiziellen GitHub-Abhängigkeitsrichtungen geladen (`blocked_by` und `blocking`).

## Installation unter Ubuntu / Chrome

1. Release-ZIP von GitHub Releases herunterladen und entpacken (oder selbst mit `npm run package` bauen und `dist/unpacked/` verwenden) — alternativ das Repository klonen.
2. In Chrome `chrome://extensions` öffnen.
3. **Entwicklermodus** aktivieren.
4. **Entpackte Erweiterung laden** auswählen.
5. Den Erweiterungsordner auswählen.
6. Eine GitHub-Issue-Seite oder Issue-Übersicht öffnen oder neu laden.

## Aktualisierung

1. Den bisherigen Erweiterungsordner aktualisieren.
2. `chrome://extensions` öffnen und bei **GitHub Issue Dependency Graph** auf das Aktualisieren-Symbol klicken.
3. Die GitHub-Seite neu laden.

## Verwendung

### Issue-Detailseite (`https://github.com/OWNER/REPO/issues/NUMMER`)

- Unten rechts **Abhängigkeiten** anklicken.
- Oberhalb des aktuellen Issues stehen die Issues, die es blockieren (`blocked_by`).
- Unterhalb des aktuellen Issues stehen die Issues, die von ihm blockiert werden (`blocking`).
- Die Pfeile zeigen stets vom blockierenden zum blockierten Issue.

### Issue-Übersicht (`https://github.com/OWNER/REPO/issues`)

- Unten rechts **Abhängigkeiten** anklicken.
- Der aktuelle URL-Filter (`?q=...`) wird automatisch übernommen; ohne Filter werden standardmäßig offene Issues geladen.
- Zusammenhängende Abhängigkeitsketten werden als getrennte Komponenten topologisch von oben nach unten angeordnet.
- Nachbar-Issues außerhalb des aktuellen Filters (z. B. geschlossene Blocker oder Cross-Repo-Issues) erscheinen als gestrichelte **Kontext**- bzw. **Extern**-Knoten, damit keine Kanten fehlen.
- Isolierte Issues ohne Abhängigkeiten sind standardmäßig ausgeblendet und können über **Isolierte anzeigen (N)** unterhalb des Graphen eingeblendet werden (ohne zusätzliche API-Aufrufe).
- Mit **Neu laden** werden die Daten erneut von GitHub abgerufen (umgeht den Kurzzeit-Cache und aktualisiert ihn).
- Ein Klick auf einen Knoten öffnet das betreffende GitHub-Issue.

### Interaktive Navigation & Fokus

- **Zoom:** Über die Schaltflächen `−`, `100%`, `+` und **Einpassen** (Fit-to-View, max. 100 % bei kleinen Graphen) oder per `Strg`/`Cmd` + Mausrad (normales Mausrad scrollt weiterhin den Viewport).
- **Drag-Panning:** Mit gedrückter linker Maustaste im Viewport ziehen, um große Graphen zu verschieben; kurze Klicks auf Issue-Karten öffnen weiterhin das Issue (Schwellenwert 5 px).
- **Pfad-Highlighting:** Beim Überfahren mit der Maus oder per Tastatur-Fokus werden alle transitiven Blocker-Vorfahren (`blocked_by`, orange) und alle transitiven blockierten Nachfolger (`blocking`, grün) inklusive Kanten und Pfeilen hervorgehoben; unbeteiligte Elemente werden abgedimmt. Mit `Escape` wird der Tastatur-Fokus-Highlight aufgehoben.
- **Dark-/Light-Theme:** Übernimmt automatisch GitHubs `html[data-color-mode]` (`dark`/`light`/`auto`) mit Live-Aktualisierung und Fallback auf die System-Einstellung (`prefers-color-scheme`).

## Authentifizierung

Öffentliche Repositories können ohne Token über die REST-API gelesen werden. Mit einem hinterlegten Token wird im Standardmodus **Auto (GraphQL mit Token)** sowohl auf öffentlichen als auch auf privaten Repositories automatisch der **GraphQL-Batch-Lademodus** (`https://api.github.com/graphql`) verwendet; bei GraphQL-Fehlern (außer ungültigem Token / HTTP 401) erfolgt ein automatischer Fallback auf REST. Im Erweiterungs-Popup lässt sich bei Bedarf **Nur REST** wählen (z. B. zum Debuggen oder bei eingeschränkten Token-Rechten); das Panel kennzeichnet dies als `Modus: REST (manuell)`. Für private Repositories in der Erweiterung auf das Chrome-Erweiterungssymbol klicken und einen Fine-grained Personal Access Token speichern. Der Token benötigt für das betreffende Repository die Berechtigung **Issues: Read-only** (und bei GraphQL standardmäßig **Metadata: Read-only**).

Das Popup zeigt oben rechts die aktuelle Plugin-Version aus `chrome.runtime.getManifest().version` (z. B. `v0.2.0` im Release-Paket bzw. `v0.0.1` im lokalen Dev-Stand) sowie den zuletzt bekannten **GraphQL-Rate-Limit**-Stand (`remaining / limit`, lokaler Reset-Zeitpunkt, aggregierte Query-Kosten und Stand). Die Anzeige aktualisiert sich passiv bei jeder GraphQL-Graph-Abfrage (inkl. HTTP-Header-Fallback bei Fehlern) und über die Schaltfläche **Jetzt prüfen** mittels einer 0-Punkte-`rateLimit`-Abfrage über den Service Worker.

Der Token, die Lademodus-Auswahl (`loadMode`) und der letzte Rate-Limit-Stand (`graphqlRateLimit`) werden in `chrome.storage.local` gespeichert. Der Token wird vom Extension-Service-Worker ausschließlich als Bearer-Token an `https://api.github.com` gesendet. Die Erweiterung sendet keine Daten an einen eigenen Server.

## Umfang und Grenzen

- Unterstützt GitHub.com, nicht GitHub-Enterprise-Installationen mit eigener Domain.
- Issue-Detailseite: verfolgt `blocked_by` und `blocking` rekursiv auf beiden Seiten bis maximal 4 Ebenen und 50 Issues (mit Token via BFS-Frontier-Batching über `nodes(ids: [...])`, maximal 20 Batch-/Seiten-Requests).
- Issue-Übersicht (REST ohne Token / Fallback): lädt bis zu 2 Seiten (maximal 200 Issues), nutzt `issue_dependencies_summary`, um unnötige API-Aufrufe zu vermeiden, und begrenzt Abhängigkeitsabfragen auf 40 Requests bzw. den Graphen auf 100 Knoten.
- Issue-Übersicht (GraphQL-Batch mit Token): lädt bis zu 5 Seiten (maximal 500 Issues), bündelt Abhängigkeitsabfragen in Batches zu je 25 Issues (maximal 20 Batch-/Seiten-Requests) und begrenzt den Graphen auf 200 Knoten.
- Transparenter Status-Hinweis im Panel bei aktivem GraphQL-Batch-Modus (`Modus: GraphQL-Batch`), bei automatischem Fallback (`Modus: REST-Fallback (GraphQL fehlgeschlagen)`, Fehlerdetail als Tooltip), bei manueller REST-Auswahl (`Modus: REST (manuell)`) sowie bei Cache-Treffern (`· aus Cache` mit Cache-Alter als Tooltip).
- Kurzzeit-Cache im Service Worker (`lib/graph-cache.js`): In-Memory-Cache mit **120 Sekunden TTL** (LRU-Grenze 50 Einträge). Cache-Keys umfassen Modus, Repository, Issue-Nummer bzw. Suchfilter, anonymisierten Token-Fingerprint (kein Klartext-Token) und Lademodus (`auto` / `rest`). Erfolgreiche GraphQL→REST-Fallback-Ergebnisse werden regulär gecacht; **Neu laden** erzwingt einen frischen Abruf und aktualisiert den Cache. Token-Änderungen in `chrome.storage.local` leeren den Cache automatisch.
- Live-Fortschrittsstatus während großer Abfragen: `lib/github-api.js`, `lib/github-graphql.js` und `lib/graph-builder.js` melden Seiten-, Batch- und Fallback-Phasen (`issues`, `issues_loaded`, `batches`, `detail_root`, `detail_batches`, `fallback`); der Service Worker sendet sie per `chrome.tabs.sendMessage` mit `requestId` und `pageKey` an den anfragenden Tab, sodass veraltete Updates nach Filterwechseln oder abgeschlossenen Anfragen im Panel verworfen werden.
- Liest Abhängigkeiten, verändert aber keine Issues oder Beziehungen.
- GitHub kann API-Aufrufe ohne Authentifizierung rate-limiten.

## Entwicklung & Tests

```bash
npm install
npm run check
npm run test:coverage
```

`npm run check` führt zuerst ESLint (inkl. zyklomatischer Komplexitätsgrenze `max: 6`, `max-depth: 2` und `max-nested-callbacks: 2`; verschärft auf `5/2/2` für `lib/github-api.js`, `lib/github-graphql.js` und `lib/graph-builder.js`, `4/1/1` für `background.js` und `lib/graph-cache.js`, `5/2/1` unter `scripts/**/*.js`, `3/1/1` unter `tests/e2e/helpers/**/*.js`, `3/1/2` unter `tests/e2e/**/*.js`, `2/1/2` unter `tests/e2e/*.e2e.test.js` sowie `5/1/1` in `popup.js`), anschließend die Manifest-Validierung (`npm run validate:manifest`) und danach die Tests (`node --test tests/*.test.js` – Unit-Tests für `lib/` inkl. `tests/github-api.test.js`, `tests/graph-cache.test.js`, GraphQL-Query-Bau, `rateLimit`-Tracking, Mapping, Pagination, Fortschritts-Callbacks, Fallback, Zoom/Pan und Pfad-Highlighting, Service-Worker-Tests für `background.js`, Packaging-/Manifest-Tests in `tests/package.test.js`, Release-Vorbereitungs-Tests in `tests/release-prepare.test.js`, Coverage-Gate-Tests in `tests/coverage-checker.test.js` sowie `jsdom`-basierte DOM-/UI-Tests für `content.js`, `popup.js` und SPA-Navigation) aus.

`npm run test:coverage` führt die Test-Suite über Node 20s eingebautes `--experimental-test-coverage` (`--test-reporter=lcov`) mit dem Zero-Dependency-Skript `scripts/check-coverage.js` aus (inkl. der VM-geladenen Laufzeitdateien `background.js`, `content.js` und `popup.js`), schließt `tests/**` aus den Prozentwerten und der erzeugten Datei `coverage/lcov.info` aus und weist **Laufzeitmodule** (`background.js`, `content.js`, `popup.js`, `lib/*.js`) und **Tooling-Skripte** (`scripts/**/*.js`) getrennt in der Konsole sowie in `$GITHUB_STEP_SUMMARY` aus. Unterschreiten eines konfigurierten Mindest-Schwellenwerts führt zu Exit-Code `1` (Standard: Laufzeit Summe 98 / 95 / 98 %, Datei 97 / 93 / 98 %; Tooling-Skripte Summe 97 / 92 / 98 %, Datei 95 / 88 / 95 % jeweils für Line / Branch / Funcs). Unterstützte CLI-Optionen: `--input <lcov>`, `--lcov-out <file>` / `--no-lcov-out`, `--summary-out <file>`, `--config <json>`, `--min <key>=<pct>` und `--no-gate`. In `.github/workflows/ci.yml` läuft `npm run test:coverage` im Job `check` als CI-Gate und lädt die gefilterte `coverage/lcov.info` als Artefakt `coverage-lcov-node20` hoch (auch bei einem Gate-Fehler).

### E2E-Smoke-Tests (Playwright / Headless Chromium)

```bash
npx playwright install chromium
npm run test:e2e
```

`npm run test:e2e` erzeugt zunächst über `npm run package` das bereinigte Extension-Verzeichnis `dist/unpacked/` und führt anschließend `tests/e2e/extension.e2e.test.js` (Hauptpfade), `tests/e2e/error-paths.e2e.test.js` (GraphQL-→-REST-Fallback mit Tooltip, HTTP `401`/`403`, manueller REST-Modus, Popup-Fehlerpfade und Failure-Artefakt-Harness), `tests/e2e/interactions.e2e.test.js` (transitives Pfad-Highlighting per Hover/Fokus/`Escape` inkl. `getComputedStyle`, `Strg`/`Cmd`+Mausrad-Zoom mit Cursor-Anker vs. normalem Mausrad-Scroll, 3er-Zyklus-Highlighting `hl-both` inkl. `#gh-dep-arrow-both`, Dark-Theme-Highlight-Farben nach Live-Umschalten auf `data-color-mode="dark"`, reales Drag-Panning mit Klick-Schutz, Fit-to-View sowie gestrichelte Kontext-/Extern-Knoten), `tests/e2e/search-pagination.e2e.test.js` (URL-Suchfilter `?q=...` in Header-Meta & Search-API-Routen für REST & GraphQL inkl. SPA-Filterwechsel, PR-Filterung, mehrseitige `Link`-/`pageInfo`-Pagination ohne Kantenverlust, Limit-Kürzung `· Darstellung gekürzt (Limit erreicht)` via REST `maxPages=2`/`total_count` und GraphQL `maxPages=5`/`issueCount`, GraphQL-`SearchIssuesPage`-Fallback mit Fehler-Tooltip, HTTP-`422`-Suchfehler inkl. Non-Cache-Recovery sowie erweiterte Suchsyntax mit `OR`-Klammerung, `sort:updated-desc`-Positionierung und `is:closed` vs. `is:open is:closed`) sowie `tests/e2e/cache-progress.e2e.test.js` (120-s-Kurzzeit-Cache-Treffer inkl. `· aus Cache` & Tooltip, Force-Reload über **Neu laden**, Cache-Key-Isolation zwischen `auto`/`rest` und Token-Wechsel sowie Live-Batch-Fortschritt und Race-Condition-Schutz bei SPA-Filterwechseln) in Headless Chromium aus. Gemeinsame Konstanten, Fixture-Builder, Assertions, Suite-Lifecycle und Failure-Diagnose sind unter `tests/e2e/helpers/` gebündelt (`e2e-fixtures.js`, `e2e-assertions.js`, `extension-harness.js`, `mock-github-routes.js`, `e2e-artifacts.js`). Der Mock-Router (`tests/e2e/helpers/mock-github-routes.js`) unterstützt parametrisierbare Fehler-/Status-Overrides, benutzerdefinierte REST-Fixtures, mehrseitige REST-/Search-/GraphQL-Fixtures inkl. `Link`-/`pageInfo`-Cursorn und Batch-Knoten (`setRestPages`, `setRestSearchPages`, `setGraphqlOperation`, `setGraphqlRepoIssuePages`, `setGraphqlSearchPages`, `setGraphqlBatchNodes`), zusätzliche HTML-Zielpfade sowie GraphQL-`variables`-Aufzeichnung und blockiert unerwartete Requests ohne Live-Zugriffe. Bei einem Testfehlschlag sichert `tests/e2e/helpers/e2e-artifacts.js` automatisch Full-Page-Screenshots (`.png`), Playwright-Traces (`-trace.zip`, standardmäßig retain-on-failure, per `E2E_TRACE=0` abschaltbar, lokal inspizierbar via `npx playwright show-trace <datei>.zip`), kompakte Shadow-DOM-Snapshots (`-shadow-dom.html` ohne `<style>`, größenbegrenzt auf 65 536 Zeichen) sowie Diagnose-Dateien (`-diagnostics.json`/`.log` inkl. Dateiverweisen und Panel-Kurzdaten) unter `E2E_ARTIFACT_DIR` (Standard: `test-results/e2e/`; bei Erfolg werden keine Dateien angelegt). In `.github/workflows/ci.yml` läuft die Suite im CI-Job `e2e` mit explizitem `E2E_TRACE: "1"` und lädt `test-results/e2e` ausschließlich bei Fehlschlag als Artefakt `e2e-failure-artifacts-node20` hoch.

## Paketierung & Release

```bash
npm run validate:manifest
npm run package -- [--tag <tag> | --version <version>] [--root <dir>] [--out-dir <dir>] [--no-unpacked]
npm run release:prepare -- <patch|minor|major|X.Y.Z> [--dry-run] [--allow-dirty] [--date YYYY-MM-DD]
```

- Im Repository liegt eine feste Dev-Version (`0.0.1`) in `manifest.json`, `package.json` und `package-lock.json`. Die Release-Version stammt aus dem Git-Tag — Standard ist das Format ohne `v` (z. B. `0.2.0`), optional wird auch `v0.2.0` akzeptiert (in `manifest.json` steht stets die reine Chrome-MV3-Version ohne `v`).
- `npm run validate:manifest` prüft `manifest.json` vor dem Packen (MV3-Pflichtfelder, Chrome-Versionsformat, Parität zu `package.json` und optional `--tag <[v]X.Y.Z>`, Existenz aller referenzierten Dateien inkl. `importScripts(...)` in `background.js` und `<script src>` in `popup.html`, Raster-Icons ohne `.svg`, Pfadsicherheit sowie Allowlist-Abdeckung).
- `npm run package` erzeugt reproduzierbar und ohne zusätzliche npm-Abhängigkeiten:
  - `dist/github-issue-dep-graph-chrome-plugin-v<version>.zip` (mit `manifest.json` direkt im ZIP-Root)
  - `dist/github-issue-dep-graph-chrome-plugin-v<version>.zip.sha256`
  - `dist/unpacked/` (bereinigter Staging-Ordner zum direkten Laden in Chrome oder für E2E-Tests; mit `--no-unpacked` deaktivierbar)
  - Mit `--tag <tag>` (z. B. `0.2.0` oder `v0.2.0`) bzw. `--version <version>` wird die Versionsnummer ausschließlich in das gebaute `manifest.json` (ZIP & `dist/unpacked/`) injiziert, ohne das Repository zu verändern.
- Ins Paket gelangen ausschließlich Laufzeitdateien über eine strikte Allowlist: `manifest.json`, `background.js`, `content.js`, `popup.html`, `popup.js`, `lib/*.js` und `icons/*.png`. Entwicklungs-/Test-Dateien (`node_modules/`, `tests/`, `scripts/`, `.github/`, `package.json`, `package-lock.json`, `eslint.config.mjs`, `README.md`, `CHANGELOG.md`, `dist/`, `coverage/`, `test-results/`) sowie die Quelldatei `icons/icon.svg` bleiben ausgeschlossen.
- `npm run release:prepare -- <patch|minor|major|X.Y.Z>` bereitet ein Release rein lokal und ohne zusätzliche npm-Abhängigkeiten vor (ohne Commits, Tags oder Remote-Pushes auszuführen):
  - Ermittelt die Basisversion als Maximum aus `manifest.json` und dem höchsten erreichbaren Release-Tag (akzeptiert sowohl `0.2.0` als auch `v0.1.0`), sodass `patch`/`minor`/`major` auch bei Dev-Version `0.0.1` korrekt hochzählen.
  - Prüft vorab Chrome-MV3-Versionsformat, sauberen Git-Working-Tree (optional mit `--allow-dirty`) sowie nicht bereits lokal existierende Tags (`X.Y.Z` und `vX.Y.Z`).
  - Aktualisiert `manifest.json`, `package.json` und (falls vorhanden) `package-lock.json` konsistent und atomar.
  - Übernimmt einen nicht-leeren `## [Unreleased]`-Abschnitt in `CHANGELOG.md` als `## [X.Y.Z] - YYYY-MM-DD` oder gruppiert andernfalls die Commits seit dem höchsten erreichbaren Release-Tag (Conventional Commits -> `Added`/`Changed`/`Fixed`, Fallback auf Platzhalter).
  - Führt `scripts/validate-manifest.js --tag X.Y.Z`, `npm run check` und `npm run package` aus und setzt alle geänderten/neu angelegten Dateien bei einem Fehler automatisch zurück.
  - Unterstützt `--dry-run` für eine vollständige Vorschau ohne Schreibzugriffe, `--allow-dirty` bei lokalen uncommitteten Änderungen sowie `--date YYYY-MM-DD` zum Setzen des Release-Datums.
- **Release-Ablauf:**
  1. **Direkt per Git-Tag (kein Version-Bump-Commit nötig):** Einen Release-Tag im Format `X.Y.Z` (z. B. `0.3.0`; optional `v0.3.0`) setzen und pushen. Der Workflow `.github/workflows/release.yml` triggert auf `[0-9]*` und `v[0-9]*`, führt `npm run check` aus, injiziert die Tag-Version per `npm run package -- --tag "$TAG_NAME"` ins gebaute ZIP und `dist/unpacked/`, validiert das gepackte `manifest.json` (`scripts/validate-manifest.js --root dist/unpacked --tag "$TAG_NAME"` und ZIP-Inhalt), prüft ZIP (`unzip -t`) und SHA-256 (`sha256sum -c`) und veröffentlicht ein GitHub Release mit ZIP und `.sha256`.
  2. **Optional mit lokaler Vorbereitung:** `npm run release:prepare -- <patch|minor|major|X.Y.Z> --dry-run` zur Vorschau und anschließend ohne `--dry-run` ausführen, `CHANGELOG.md` prüfen, optional `npm run test:e2e` ausführen und die ausgegebenen Befehle (`git add`, `git commit`, `git tag X.Y.Z`, `git push`) ausführen.
  3. Über `workflow_dispatch` lässt sich der Release-Workflow zudem manuell als Dry-Run (`create_release: false`, lädt ZIP + `.sha256` als Workflow-Artefakt hoch) oder zum nachträglichen Veröffentlichen bzw. Nachliefern von Assets für ein bestehendes Release-Tag (z. B. `tag: 0.2.0`, `create_release: true`) starten.
