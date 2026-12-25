# GitHub Issue Dependency Graph

Version 1.5.0: Ergänzt im Erweiterungs-Popup einen **Lademodus-Schalter** (`Auto (GraphQL mit Token)` / `Nur REST`, gespeichert in `chrome.storage.local`) sowie eine kompakte **GraphQL-Rate-Limit-Anzeige** (`remaining / limit`, Reset-Zeitpunkt, letzte Query-Kosten und Aktualisierungsstand). Die Rate-Limit-Daten werden bei jeder GraphQL-Abfrage passiv erfasst (inkl. `X-RateLimit-*`-Header-Fallback) und lassen sich über **Jetzt prüfen** ohne Punkteverbrauch aktualisieren. Bei manuell aktiviertem REST-Modus zeigt der Panel-Status `Modus: REST (manuell)`.

Version 1.4.0: Ergänzt interaktive Navigation und Fokus für große Issue-Graphen: Zoom-Steuerung (`−`, `100%`, `+`, **Einpassen** sowie `Strg`/`Cmd` + Mausrad), Drag-Panning im Viewport, transitives Pfad-Highlighting für eingehende (`blocked_by`) und ausgehende (`blocking`) Ketten bei Hover und Tastatur-Fokus sowie automatische Übernahme des GitHub-Themes (`html[data-color-mode]` mit Fallback auf `prefers-color-scheme`).

Version 1.3.0: Bei hinterlegtem GitHub-Token lädt die Erweiterung Abhängigkeiten sowohl auf Issue-Detailseiten als auch auf Repository-Issue-Übersichten automatisch im schnelleren **GraphQL-Batch-Lademodus** (mit höheren Limits im Listenmodus) und fällt bei GraphQL-Fehlern oder fehlendem Token sauber auf den bestehenden REST-Modus zurück. Der aktive Lademodus wird transparent im Panel-Status angezeigt (`Modus: GraphQL-Batch` bzw. `Modus: REST-Fallback`).

Chrome-Erweiterung für GitHub.com. Auf Issue-Detailseiten und Issue-Übersichtsseiten in einem Repository blendet sie unten rechts die Schaltfläche **Abhängigkeiten** ein. Die Erkennung läuft auch bei GitHubs dynamischer Navigation (SPA/Turbo) und nach einem verzögerten DOM-Aufbau; der Button wird erneut eingesetzt, falls GitHub den Einfügepunkt beim Rendern ersetzt. Beim Öffnen wird ein Graph aus beiden offiziellen GitHub-Abhängigkeitsrichtungen geladen (`blocked_by` und `blocking`).

## Installation unter Ubuntu / Chrome

1. ZIP-Datei entpacken oder Repository klonen.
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
- Mit **Neu laden** werden die Daten erneut von GitHub abgerufen.
- Ein Klick auf einen Knoten öffnet das betreffende GitHub-Issue.

### Interaktive Navigation & Fokus

- **Zoom:** Über die Schaltflächen `−`, `100%`, `+` und **Einpassen** (Fit-to-View, max. 100 % bei kleinen Graphen) oder per `Strg`/`Cmd` + Mausrad (normales Mausrad scrollt weiterhin den Viewport).
- **Drag-Panning:** Mit gedrückter linker Maustaste im Viewport ziehen, um große Graphen zu verschieben; kurze Klicks auf Issue-Karten öffnen weiterhin das Issue (Schwellenwert 5 px).
- **Pfad-Highlighting:** Beim Überfahren mit der Maus oder per Tastatur-Fokus werden alle transitiven Blocker-Vorfahren (`blocked_by`, orange) und alle transitiven blockierten Nachfolger (`blocking`, grün) inklusive Kanten und Pfeilen hervorgehoben; unbeteiligte Elemente werden abgedimmt. Mit `Escape` wird der Tastatur-Fokus-Highlight aufgehoben.
- **Dark-/Light-Theme:** Übernimmt automatisch GitHubs `html[data-color-mode]` (`dark`/`light`/`auto`) mit Live-Aktualisierung und Fallback auf die System-Einstellung (`prefers-color-scheme`).

## Authentifizierung

Öffentliche Repositories können ohne Token über die REST-API gelesen werden. Mit einem hinterlegten Token wird im Standardmodus **Auto (GraphQL mit Token)** sowohl auf öffentlichen als auch auf privaten Repositories automatisch der **GraphQL-Batch-Lademodus** (`https://api.github.com/graphql`) verwendet; bei GraphQL-Fehlern (außer ungültigem Token / HTTP 401) erfolgt ein automatischer Fallback auf REST. Im Erweiterungs-Popup lässt sich bei Bedarf **Nur REST** wählen (z. B. zum Debuggen oder bei eingeschränkten Token-Rechten); das Panel kennzeichnet dies als `Modus: REST (manuell)`. Für private Repositories in der Erweiterung auf das Chrome-Erweiterungssymbol klicken und einen Fine-grained Personal Access Token speichern. Der Token benötigt für das betreffende Repository die Berechtigung **Issues: Read-only** (und bei GraphQL standardmäßig **Metadata: Read-only**).

Das Popup zeigt zusätzlich den zuletzt bekannten **GraphQL-Rate-Limit**-Stand (`remaining / limit`, lokaler Reset-Zeitpunkt, aggregierte Query-Kosten und Stand). Die Anzeige aktualisiert sich passiv bei jeder GraphQL-Graph-Abfrage (inkl. HTTP-Header-Fallback bei Fehlern) und über die Schaltfläche **Jetzt prüfen** mittels einer 0-Punkte-`rateLimit`-Abfrage über den Service Worker.

Der Token, die Lademodus-Auswahl (`loadMode`) und der letzte Rate-Limit-Stand (`graphqlRateLimit`) werden in `chrome.storage.local` gespeichert. Der Token wird vom Extension-Service-Worker ausschließlich als Bearer-Token an `https://api.github.com` gesendet. Die Erweiterung sendet keine Daten an einen eigenen Server.

## Umfang und Grenzen

- Unterstützt GitHub.com, nicht GitHub-Enterprise-Installationen mit eigener Domain.
- Issue-Detailseite: verfolgt `blocked_by` und `blocking` rekursiv auf beiden Seiten bis maximal 4 Ebenen und 50 Issues (mit Token via BFS-Frontier-Batching über `nodes(ids: [...])`, maximal 20 Batch-/Seiten-Requests).
- Issue-Übersicht (REST ohne Token / Fallback): lädt bis zu 2 Seiten (maximal 200 Issues), nutzt `issue_dependencies_summary`, um unnötige API-Aufrufe zu vermeiden, und begrenzt Abhängigkeitsabfragen auf 40 Requests bzw. den Graphen auf 100 Knoten.
- Issue-Übersicht (GraphQL-Batch mit Token): lädt bis zu 5 Seiten (maximal 500 Issues), bündelt Abhängigkeitsabfragen in Batches zu je 25 Issues (maximal 20 Batch-/Seiten-Requests) und begrenzt den Graphen auf 200 Knoten.
- Transparenter Status-Hinweis im Panel bei aktivem GraphQL-Batch-Modus (`Modus: GraphQL-Batch`), bei automatischem Fallback (`Modus: REST-Fallback (GraphQL fehlgeschlagen)`, Fehlerdetail als Tooltip) sowie bei manueller REST-Auswahl (`Modus: REST (manuell)`).
- Liest Abhängigkeiten, verändert aber keine Issues oder Beziehungen.
- GitHub kann API-Aufrufe ohne Authentifizierung rate-limiten.

## Entwicklung & Tests

```bash
npm install
npm run check
```

`npm run check` führt zuerst ESLint (inkl. zyklomatischer Komplexitätsgrenze `max: 6`, `max-depth: 2` und `max-nested-callbacks: 2`) und anschließend die Tests (`node --test tests/*.test.js` – Unit-Tests für `lib/` inkl. GraphQL-Query-Bau, `rateLimit`-Tracking, Mapping, Pagination, Fallback, Zoom/Pan und Pfad-Highlighting, Service-Worker-Tests für `background.js` sowie `jsdom`-basierte DOM-/UI-Tests für `content.js`, `popup.js` und SPA-Navigation) aus.
