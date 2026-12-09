# GitHub Issue Dependency Graph

Version 1.1.3: Das Erweiterungssymbol ist jetzt eine weiße Octocat-inspirierte Silhouette auf kräftig blauem, abgerundetem Hintergrund. Dadurch bleibt es auch in dunklen Chrome-/Ubuntu-Themes gut sichtbar.

Chrome-Erweiterung für GitHub.com. Auf einer Issue-Seite in einem Repository blendet sie unten rechts die Schaltfläche **Abhängigkeiten** ein. Die Erkennung läuft auch bei GitHubs dynamischer Navigation und nach einem verzögerten DOM-Aufbau; der Button wird erneut eingesetzt, falls GitHub den Einfügepunkt beim Rendern ersetzt. Beim Öffnen wird ein Graph aus beiden offiziellen GitHub-Abhängigkeitsrichtungen geladen: Issues, von denen das aktuelle Issue blockiert wird (`blocked_by`), und Issues, die durch das aktuelle Issue blockiert werden (`blocking`).

## Installation unter Ubuntu / Chrome

1. ZIP-Datei entpacken.
2. In Chrome `chrome://extensions` öffnen.
3. **Entwicklermodus** aktivieren.
4. **Entpackte Erweiterung laden** auswählen.
5. Den entpackten Ordner `github-issue-dependency-graph` auswählen.
6. Eine GitHub-Issue-Seite öffnen oder neu laden.

## Aktualisierung

1. Den bisherigen Erweiterungsordner durch den Ordner aus diesem ZIP ersetzen.
2. `chrome://extensions` öffnen und bei **GitHub Issue Dependency Graph** auf das Aktualisieren-Symbol klicken.
3. Die GitHub-Seite neu laden.

## Ältere Installationshinweise

### Aktualisierung von Version 1.0

1. Den bisherigen Erweiterungsordner durch den Ordner aus diesem ZIP ersetzen.
2. `chrome://extensions` öffnen und bei **GitHub Issue Dependency Graph** auf das Aktualisieren-Symbol klicken.
3. Die GitHub-Issue-Seite neu laden.

## Verwendung

- Auf einer Issue-Seite (`https://github.com/OWNER/REPO/issues/NUMMER`) unten rechts **Abhängigkeiten** anklicken.
- Oberhalb des aktuellen Issues stehen die Issues, die es blockieren (`blocked_by`).
- Unterhalb des aktuellen Issues stehen die Issues, die von ihm blockiert werden (`blocking`).
- Die Pfeile zeigen stets vom blockierenden zum blockierten Issue.
- Auf einen Knoten klicken, um das betreffende GitHub-Issue zu öffnen.
- Mit **Neu laden** die Daten erneut von GitHub abrufen.

## Authentifizierung

Öffentliche Repositories können ohne Token gelesen werden. Für private Repositories in der Erweiterung auf das Chrome-Erweiterungssymbol klicken und einen Fine-grained Personal Access Token speichern. Der Token benötigt für das betreffende Repository die Berechtigung **Issues: Read-only**.

Der Token wird in `chrome.storage.local` gespeichert und vom Extension-Service-Worker ausschließlich als Bearer-Token an `https://api.github.com` gesendet. Die Erweiterung sendet keine Daten an einen eigenen Server.

## Umfang und Grenzen

- Unterstützt GitHub.com, nicht GitHub-Enterprise-Installationen mit eigener Domain.
- Verfolgt `blocked_by` und `blocking` rekursiv auf beiden Seiten bis maximal 4 Ebenen.
- Begrenzt die Darstellung auf 50 Issues.
- Liest Abhängigkeiten, verändert aber keine Issues oder Beziehungen.
- GitHub kann API-Aufrufe ohne Authentifizierung rate-limiten.
