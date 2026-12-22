# Trapanotto Flight Simulator im Praxistest

13. Dezember 2026 · WebGL2 · Schwerpunkt Gaming-PC mit Tastatur und Maus

> **Stand 0.11 (Dezember 2026):** Diese Praxisanalyse stammt ursprünglich aus dem Stand vor dem Karriere-Update. Inzwischen wurden zusätzlich Domänenstruktur (`src/engine/`, `world/`, `flight/`, `aircraft/`, `audio/`, `ui/`), ESLint/Prettier/`checkJs`/CI-Smoketest, `UploadBudget` + Streaming-Benchmark, AgX/Multi-Mip-Bloom/YCoCg-TAA/Kontakt-AO/3. Schattenkaskade/`RGBA16F`-Seespiegelung, entkoppelte 3-Rad-Bodenkräfte, POH-Abgleich sowie Hybrid-Engine-Loops und Cockpit-Callouts umgesetzt. [Aktueller Entwicklungsplan](../ENTWICKLUNGSPLAN.md) · [Karriere](Karriere.md) · [Cockpit-Steuerung](Cockpit-Steuerung.md)

**Am stärksten ist der Simulator beim Alpenflug im Abendlicht und in einer vollständigen TBM-Platzrunde.** In geringer Höhe, beim Wechsel des Flugzeugtyps und nach einem freien Anflug fällt das Erlebnis deutlich ab. Für den angestrebten AAA-Eindruck zählt, ob die Qualität vom ersten Klick bis zum Abstellen der Maschine hält. Das gelingt bisher nur in einzelnen Kombinationen.

[Menü ansehen](Hauptmenue.webp) · [Messung](#performance-im-browser) · [Entwicklungsplan](#empfohlene-reihenfolge)

| [Interlaken im Abendlicht](Trapanotto-Alpenflug.webp) | [Tiefflug über Zürich](Limmat-Flug.webp) |
| --- | --- |
| ![Blick auf die Gipfel und das Tal](Trapanotto-Alpenflug.webp) | ![Dächer und Fassaden entlang der Limmat](Limmat-Flug.webp) |

Die beiden Bilder sind frühere Aufnahmen aus dem Spiel mit Schweizer Geodaten. Die aktuelle Menüillustration dient als gestalterische Referenz. Sie ist kein Bild aus dem Flug.

## Was beim Spielen auffällt

| Bereich | Was trägt | Wo der nächste Schritt am meisten bringt |
| --- | --- | --- |
| Landschaft und Licht | Im [Alpenpanorama](Trapanotto-Alpenflug.webp) geben die gestaffelten Bergketten, Lichtkanten und der Dunst ein gutes Gefühl für Distanz. | In den steilen Hängen wirken die Luftbilder stellenweise gedehnt. Die Bäume am Talboden ergeben aus der Ferne ein punktartiges Muster. Fels und Schnee nach Hangneigung ergänzen und die Baumkronen in der Entfernung zu einer geschlossenen Waldfläche zusammenführen. |
| Wolken und Wasser | Die Wolkentürme vermitteln beim Durchflug räumliche Tiefe. Die [Alpenfront](Wetterfront.md) verändert die Sicht entlang der Strecke. Seen spiegeln auf Hoch und Ultra Teile der Szene. | Die Wolkenunterseiten wirken im Gegenlicht stellenweise ähnlich rund und weich. Bei einem Kameraschwenk den Bildverlauf auf Streifen, Nachzieher und Sprünge an der Uferkante prüfen. Zuerst die zeitliche Stabilität verbessern, danach zusätzliche Details zuschalten. |
| Städte und Flugplätze | [Zürcher Altstadt](Altstadt.md), beleuchtete Fenster, Verkehr und die Vorfelder in Zürich und Samedan geben der Welt einen lokalen Charakter. | Aus geringer Höhe fallen wiederholte Dachfarben und Übergänge von Häusern zum Boden auf. Die neun Flugplätze haben je eine definierte Bahn. Für Zürich und Samedan Rollwege, Bodenmarkierungen und Platzverkehr auch ausserhalb der geführten Abläufe konsistent machen. |
| Modelle und Interaktion | Neun Flugzeuge mit erkennbaren Silhouetten. Die TBM 960, Cessna 172 und Citation CJ4 haben eigene Systeme und Instrumente. Die TBM und die Cessna zeigen den Einstieg über Treppe oder Tür. | Bei sechs Mustern bleibt mehr Bedienung im gemeinsamen System. Im Menü pro Flugzeug kenntlich machen, welche Funktionen verfügbar sind. Als nächstes einen Typ vom Rundgang bis zum Herunterfahren vervollständigen. |
| Fluggefühl | Im manuellen Modus reagieren die acht Flächenflugzeuge auf Kräfte und Drehmomente um drei Achsen. Die Physik läuft mit 120 Schritten pro Sekunde. | [Flughelfer](Flugdynamik.md) wechseln teilweise das Bewegungsmodell. Beim H125 ist die Vorwärtsgeschwindigkeit auf mindestens null begrenzt. Seitwärts- und Rückwärtsflug sowie Schweben brauchen eine eigene Bewegung in der Horizontalebene. |
| Bedienung | Die drei Auswahlen stehen direkt nebeneinander. F1 durchsucht die Steuerung, M öffnet die Karte und F8 erklärt den Ladezustand. | Aus der Fülle der Tasten die nächste sinnvolle Aktion hervorheben. Bei einem Kaltstart den passenden Schalter im Cockpit markieren. Belegung, Mausempfindlichkeit, Invertierung und später Achsen für Joystick und Schubregler konfigurierbar machen. |
| Spielspass | Vier Routenvorschläge, eigene Flugpläne mit bis zu 24 Zwischenpunkten, Platzrunden, Kunstflug, Fallschirmsprung und freie Erkundung bieten Abwechslung. | Im freien Flug folgt auf das Aufsetzen kaum Rückmeldung. Das lokale Flugbuch speichert bis zu 40 abgeschlossene Planflüge. Ein kurzer, wiederholbarer Anflug mit persönlichem Vergleich schafft einen Grund für den nächsten Versuch. |
| Klang | Die Engine erzeugt Antrieb, Umgebungsgeräusche und einzelne Ereignisse wie Bodenkontakt und Schalterbetätigung. | Innen und aussen je einen identischen Start, Lastwechsel und Schubabbau pro Typ aufnehmen. Mit Kopfhörer und Lautsprechern auf hörbare Schleifen, zu laute Windgeräusche und verständliche Warnungen prüfen. Die Klangqualität ist hier nur anhand der Implementierung beurteilt. |
| Zuverlässigkeit | Vorladen im Menü, lokaler Cache und eine [Prüfung der Geländedaten im Zielanflug](Geodaten.md) sind vorhanden. | Ein leerer Cache und ein verweigerter Datenzugriff können schon den ersten Flug verhindern. Direkt in der Ortswahl verfügbare Gebiete anzeigen und eine separat gekennzeichnete, lokal spielbare Trainingsszene anbieten. Bei einer Sperre bleiben weitere Abrufe gestoppt. |

### Eine Übung, die den freien Flug aufwerten würde

**Samedan, Piste 03, drei Versuche.** Den vorhandenen Landeanflug 3,4 km vor der Schwelle nutzen. Beim ersten Versuch führt eine kurze Einblendung durch die Übung. Nach dem Ausrollen erscheinen Aufsetzpunkt, seitlicher Abstand zur Mittellinie und Sinkrate mit genau einem Verbesserungshinweis. Durchstarten bleibt jederzeit möglich.

Über **Anflug wiederholen** beginnt der nächste Versuch mit derselben Beladung, demselben Wind und derselben Sicht. Der Vergleich mit dem vorherigen Versuch zeigt unmittelbar, was die Korrektur bewirkt hat. Erst danach kommt eine Variante mit Seitenwind oder Dämmerung. Freiflug und Flugbuch bleiben unabhängig davon nutzbar.

[Flight](../src/flight/flight.js) erfasst Position und Vertikalgeschwindigkeit beim Aufsetzen. [Voyage](../src/flight/voyage.js) berechnet bereits die Position relativ zur Piste und die Sinkrate. Für die Übung fehlen vor allem der wiederherstellbare Startzustand, die Rückmeldung und der lokale Vergleich. Diese Übung ist ein Vorschlag.

## Performance im Browser

Zwei Durchläufe in Edge ohne sichtbares Browserfenster auf einer GeForce RTX 3080 über ANGLE und Direct3D 11. Die Fenstergrösse betrug 1366 × 768 bei 125 % Skalierung. Hoch und Ultra renderten mit 1708 × 960 Pixeln, Leistung mit 1440 × 810. Alle Szenen nutzten die Citation CJ4. In Zürich stand der Jet auf der Piste. An der Jungfrau begann jeder Messabschnitt mit einem neuen Flug.

[Testszenario](../tests/menu-performance.js) mit `node tests/menu-performance.js --profile` starten. Nach einer Sekunde Vorlauf erfasst es je zehn Sekunden Simulationszeit. Die Angaben vor und nach dem Schrägstrich gehören zum ersten und zweiten Durchlauf. P95 bedeutet, dass 95 % der Bildabstände höchstens so lang waren. Bei 60 Bildern pro Sekunde stehen rund 16,7 ms pro Bild zur Verfügung.

| Szene | Stufe | Bilder/s | P95 in ms | P99 in ms | Anzahl über 33,4 ms | Maximum in ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Zürich · aussen | Hoch | 133 / 144 | 11,90 / 7,70 | 20,10 / 8,30 | 0 / 0 | 23,40 / 9,40 |
| Zürich · aussen | Leistung | 144 / 142 | 7,80 / 7,80 | 8,40 / 8,40 | 0 / 2 | 10,20 / 94,80 |
| Zürich · aussen | Ultra | 117 / 144 | 13,90 / 8,10 | 25,00 / 8,70 | 6 / 0 | 173,10 / 10,20 |
| Zürich · Cockpit | Hoch | 144 / 139 | 8,30 / 9,20 | 9,50 / 16,80 | 0 / 0 | 14,00 / 27,80 |
| Jungfrau · Wolkentürme | Hoch | 144 / 141 | 7,80 / 9,00 | 8,30 / 11,30 | 0 / 0 | 10,60 / 17,30 |
| Jungfrau · Wolkentürme | Ultra | 82 / 76 | 18,00 / 17,70 | 24,90 / 19,50 | 5 / 0 | 215,90 / 28,50 |
| Jungfrau · klar | Ultra | 144 / 144 | 7,90 / 7,90 | 8,40 / 8,30 | 0 / 0 | 9,80 / 10,20 |

**Für den Wolkenflug ist Hoch die bessere Voreinstellung.** Bei Wolkentürmen lagen beide Ultra-Läufe über dem angestrebten P95 von 16,7 ms, im klaren Vergleichsflug bei gleicher Auflösung jeweils bei 7,9 ms. Hoch erreichte mit den Türmen 141 bis 144 Bilder pro Sekunde. Die einzelne Pause von rund 216 ms wiederholte sich im zweiten Ultra-Lauf nicht. Auch in anderen Szenen gab es einzelne lange Bildabstände. Deren Ursache ist offen.

Als Nächstes die Rechenzeit für die Wolken separat messen und die gleichen Kamerafahrten mit festem Wetter wiederholen. Falls der Wolkenpass den Ausschlag gibt, zunächst seine interne Auflösung in kleinen Stufen anpassen und die Instrumente scharf lassen. Auf mögliche Schlieren bei Rollen und schnellen Schwenks achten.

**Startzeiten.** Die Flugauswahl war nach 1,63 und 1,49 Sekunden bedienbar. Die Startumgebung meldete nach 11,83 und 5,42 Sekunden Bereitschaft. Die Streuung ist erheblich. Für die nächste Messung den Weg bis zur ersten steuerbaren Sekunde in Skriptstart, Shader-Kompilierung, Kacheldekodierung und erste Darstellung aufteilen. Dafür die veröffentlichte Version mit leerem und gefülltem Cache getrennt prüfen.

**Grenzen der Messung.** Lokaler Vite-Entwicklungsserver, vereinfachtes Höhenprofil und Testtexturen. Die echten Luftbilder, eine dicht bebaute Stadt und das Live-Netz fehlen. Livewetter wurde mit einer Testantwort geprüft. Nach einer früheren Zugriffsverweigerung wurden keine neuen Anfragen an den Geodienst für diese Tests gestartet. Die Messung zählt Browser-Bildaufrufe. Rund 144 Bilder pro Sekunde entsprechen hier einer beobachteten Obergrenze. Über die reine GPU-Zeit oder die Auslastungsreserve bei 4K sagen diese Zahlen wenig aus.

### v0.11 Vergleichsmessung (RTX 3080, Offline-Testgelände)

Nach der Einführung des GPU-Upload-Budgets (`src/engine/upload-budget.js`), versetzter Schattenkaskaden und gecachter Anisotropie (bis 16×) zeigt der Vergleich gegen die Baseline (`24dfd60`) deutlich schnellere Ladezeiten und ruhigeres Frame-Pacing:

| Messung | Baseline (`24dfd60`) | Stand 0.11 |
| --- | ---: | ---: |
| Menü bedienbar | 2’410 ms | **1’770 ms** (−27 %) |
| Startgebiet bereit | 9’237 ms | **6’567 ms** (−29 %) |
| Jungfrau · Wolkentürme (Ultra) | 92 fps · P95 13,20 ms · P99 14,40 ms | **97 fps · P95 12,00 ms · P99 13,30 ms** |
| Streaming-Bench · Hoch (105 m/s) | — | **144 fps · Median 6,9 ms · P99 8,1 ms** (0 > 16,7 ms) |
| Streaming-Bench · Ultra (105 m/s) | — | **96 fps · Median 10,3 ms · P99 13,3 ms** (0 > 33,4 ms) |

## Was mit dieser Version erledigt ist

- [Startort, Flugzeug und Wetter & Zeit](Hauptmenue.webp) sind auf dem Desktop parallel bedienbar. Auf schmalen Geräten folgt eine gemeinsame Scrollansicht. Die Startleiste bleibt sichtbar. Sieben Wetterbilder stammen aus der eigenen Engine, Livewetter hat ein eigenes Feld.
- Änderungen an der Startposition behalten einen aktiven Flugplan. Ein bewusst gewählter anderer Ort oder eine Szene wechselt mit Hinweis zum Freiflug.
- Bei 125 % Skalierung verglich die [Instrumentenanzeige](../src/ui/hud.js) eine ganzzahlige Pufferbreite mit einem Bruchwert. Im Test führte das bei unveränderter Fenstergrösse zu 120 neuen Breitenzuweisungen in 120 Bildern. Nach der Korrektur waren es null. Aus dieser Korrektur allein lässt sich kein bestimmter Gewinn an Bildern pro Sekunde ableiten.

## Empfohlene Reihenfolge

| Priorität | Lieferung | Woran der Fortschritt erkennbar wäre |
| --- | --- | --- |
| 1 | Verlässlicher Start und gleichmässige Bildzeiten | Mit leerem Cache, unterbrochener Verbindung und gesperrtem Dienst jeweils eine klare Handlungsmöglichkeit. Ein lokaler Trainingsflug bleibt erreichbar. Auf dem Test-PC bei Hoch als Ziel höchstens 16,7 ms für 95 % der Bildabstände, auch im Wolkenflug und im tiefen Stadtanflug. |
| 2 | Kurze Anflugübung und bessere Einführung | Neue Spieler finden den ersten Anflug ohne Anleitung. Nach der Landung können sie die Abweichung benennen und innerhalb von fünf Sekunden mit geladenem Gelände erneut beginnen. |
| 3 | Eine durchgängig ausgearbeitete Strecke | Zürich E5 bis Samedan S5 mit der TBM am Tag, bei Regen und bei Nacht dokumentieren. An denselben Kamerapunkten jeweils kurze Videos vergleichen. Besonders auf flackernde Markierungen, plötzlich erscheinende Gebäude, Wolken, Schatten und Spiegelungen achten. |
| 4 | Grössere Tiefe je Flugzeug | Die Cessna 172 als zweites vollständiges Beispiel für Vorfeld, Cockpit und Flug ausbauen. Den H125 separat auf kontrolliertes Schweben, Versetzen und Rückwärtsflug prüfen. Für alle Muster einen Funktionsvergleich und Hörproben pflegen. |
| 5 | Langzeitmotivation und Zugänglichkeit | Persönliche Bestwerte, fortsetzbare Reisen, kurze Aufgaben, frei belegbare Tasten und lesbare Instrumente bei verschiedenen Skalierungen mit echten Spielern testen. |

Die Reihenfolge ist eine Empfehlung aus den Tests und der Codeprüfung. Für die Bewertung des Spielspasses fehlen Beobachtungen unabhängiger Spieler. Ein sinnvoller nächster Test umfasst fünf Personen, die ohne Hilfe ein Flugzeug wählen, anfliegen, ihren ersten Versuch einschätzen und freiwillig entscheiden, ob sie erneut starten.
