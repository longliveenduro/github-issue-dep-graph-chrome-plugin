# GitHub Issue Dependency Graph

Version 1.2.0: Das Diagramm ist jetzt nicht nur auf einzelnen Issue-Detailseiten verfügbar, sondern auch direkt auf der Repository-Issue-Übersicht (`/OWNER/REPO/issues`). Dabei wird der aktive Suchfilter (`?q=...`) übernommen, Kontext-/externe Abhängigkeits-Knoten werden gestrichelt mit Badge eingebunden und isolierte Issues können im Panel ein- und ausgeblendet werden.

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

## Authentifizierung

Öffentliche Repositories können ohne Token gelesen werden. Für private Repositories in der Erweiterung auf das Chrome-Erweiterungssymbol klicken und einen Fine-grained Personal Access Token speichern. Der Token benötigt für das betreffende Repository die Berechtigung **Issues: Read-only**.

Der Token wird in `chrome.storage.local` gespeichert und vom Extension-Service-Worker ausschließlich als Bearer-Token an `https://api.github.com` gesendet. Die Erweiterung sendet keine Daten an einen eigenen Server.

## Umfang und Grenzen

- Unterstützt GitHub.com, nicht GitHub-Enterprise-Installationen mit eigener Domain.
- Issue-Detailseite: verfolgt `blocked_by` und `blocking` rekursiv auf beiden Seiten bis maximal 4 Ebenen und 50 Issues.
- Issue-Übersicht: lädt bis zu 2 Seiten (maximal 200 Issues), nutzt `issue_dependencies_summary`, um unnötige API-Aufrufe zu vermeiden, und begrenzt Abhängigkeitsabfragen auf 40 Requests bzw. den Graphen auf 100 Knoten.
- Liest Abhängigkeiten, verändert aber keine Issues oder Beziehungen.
- GitHub kann API-Aufrufe ohne Authentifizierung rate-limiten.

## Entwicklung & Tests

```bash
npm install
npm run check
```

`npm run check` führt zuerst ESLint (inkl. zyklomatischer Komplexitätsgrenze `max: 7`, `max-depth: 3` und `max-nested-callbacks: 3`) und anschließend die Tests (`node --test tests/*.test.js` – Unit-Tests für `lib/` sowie `jsdom`-basierte DOM-/UI-Tests für `content.js` und SPA-Navigation) aus.
