# Gebäudenachladen beim Stadtanflug

## Anflug in Version 0.8

Die Engine blendet eintreffende Detailkacheln von hinten nach vorn ein. Ein [kontrollierter Bildvergleich](Altstadt.md) untersucht, ob die neue Reihenfolge sichtbare Sprünge reduziert. Hier geht es um die Ladeentfernung und um den zeitlichen Abstand der angezeigten Bilder.

Am 12. Dezember 2026 flog die Testkamera je 16 Sekunden mit 105 m/s vom Zürichsee Richtung Stadt. Die zwei [Messungen](Stadtanflug-08.json) liefen nacheinander in Edge ohne sichtbares Fenster, mit bestehendem Browserprofil und einer RTX 3080. Für die erste Messung in PowerShell `$env:FLYOVER='1'` setzen und `npm.cmd run night-test` ausführen. Für die zweite Messung zusätzlich `$env:QHD='1'` setzen. Beim Schwenk um 180° zu Beginn beider Läufe blieben jeweils 210 von 210 Kacheln geladen.

| Grafik und Bildgrösse | Neue Gebäudekacheln | Nächste beim Eintreffen | Median | 95. Perzentil | Längster Abstand |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hoch, 1’190 × 724 | 160 | 1’061 m | 7,7 ms | 9,1 ms | 14,5 ms |
| Ultra, 2’560 × 1’440 | 209 | 1’227 m | 8,4 ms | 13,1 ms | 18,7 ms |

Gemessen wird die horizontale Entfernung zur Kachelmitte bei der ersten Registrierung im Renderer. Die Bildzeiten sind Abstände zwischen zwei Browserbildern. Ein vorhandener Cache kann das Ergebnis verbessern. Die Strecke deckt weder einen kompletten Flug noch den ungünstigsten Fall mit Regen, Cockpit und Nachtbeleuchtung ab.

## Frühere Messungen

**Trapanotto Flight Simulator 0.5, 12. Dezember 2026.** Die wichtigste Verbesserung ist die dritte Ebene zwischen Luftbild und detailreichem Haus. Bei langsamer Verbindung ist schon eine dreidimensionale Stadt vorhanden, während die aufwendigeren Dächer und Fassaden eintreffen.

![Zürich über dem See](Zuerich-Fernsicht.webp)

## Was noch auffällt

Auf den sechs Flügen ohne Drosselung und den drei Wiederholungsflügen mit Drosselung kam kein neues Detailpaket erst innerhalb von 450 m an. Bei gedrosseltem Netz und leerem Cache waren es 15 in Zürich, 27 in Bern und 2 in Samedan. In allen 44 Fällen hatte die vereinfachte Gebietskachel an der Mitte der Detailkachel bereits mindestens 95 Prozent Einblendung erreicht. Seit dem Eingang des vereinfachten Modells waren dort mindestens 10,6 s in Zürich, 4,8 s in Bern und 2,1 s in Samedan vergangen.

In allen zwölf Tests blieben die 2’060 bereits vollständig eingeblendeten Detailkacheln beim kurzen Schwenk erhalten. Die schnellsten und langsamsten Bilder lagen teils weit auseinander. Beim ersten Anflug auf Samedan erreichte ein Bild 180,5 ms. Einzelne Hänger sind weiterhin möglich. Die Tests sind Funktionsprüfungen mit parallel laufenden Browsern. Für eine isolierte Leistungsmessung bei 1440p braucht es einen eigenen Lauf.

## Messwerte

| Ort | Netz | Cache | Erste Geometrie | Spät | Gebiet bereit | Erhalten | Median ms | P95 ms | Max. ms | MB | Cachetreffer |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Zürich | normal | leer | 3,0 s | 0 | 0 | 230/230 | 7,0 | 14,0 | 55,7 | 69,7 | 0/1402 |
| Zürich | normal | gefüllt | 0,8 s | 0 | 0 | 230/230 | 6,9 | 7,1 | 55,6 | 0,8 | 1396/1435 |
| Bern | normal | leer | 2,6 s | 0 | 0 | 236/236 | 6,9 | 13,8 | 27,8 | 44,9 | 0/1442 |
| Bern | normal | gefüllt | 0,8 s | 0 | 0 | 238/238 | 6,9 | 13,8 | 27,8 | 1,4 | 1450/1523 |
| Samedan | normal | leer | 2,2 s | 0 | 0 | 63/63 | 6,9 | 7,1 | 180,5 | 45,7 | 0/1152 |
| Samedan | normal | gefüllt | 0,7 s | 0 | 0 | 63/63 | 6,9 | 7,0 | 138,8 | 0,0 | 1152/1152 |
| Zürich | gedrosselt | leer | 2,6 s | 15 | 15 | 172/172 | 6,9 | 7,0 | 62,4 | 58,4 | 0/1105 |
| Zürich | gedrosselt | gefüllt | 1,2 s | 0 | 0 | 230/230 | 6,9 | 7,1 | 14,0 | 8,8 | 1107/1394 |
| Bern | gedrosselt | leer | 2,7 s | 27 | 27 | 234/234 | 6,9 | 7,1 | 48,5 | 38,3 | 0/1197 |
| Bern | gedrosselt | gefüllt | 1,4 s | 0 | 0 | 236/236 | 7,0 | 13,9 | 21,0 | 4,3 | 1195/1385 |
| Samedan | gedrosselt | leer | 2,6 s | 2 | 2 | 64/64 | 7,6 | 8,4 | 121,9 | 39,7 | 0/1013 |
| Samedan | gedrosselt | gefüllt | 1,0 s | 0 | 0 | 64/64 | 7,6 | 8,2 | 171,5 | 3,7 | 1023/1134 |

**Messmethode.** `npm.cmd run district-test` startet Microsoft Edge im Hintergrund. Pro Ort und Netzprofil entsteht ein neues temporäres Profil für zwei Flüge. Die zweite Fahrt verwendet den Cache der ersten. Die emulierte Drosselung beträgt 4,5 MB/s im Download und 52 ms Latenz. Der Testserver ändert ausschliesslich die Kamerafahrt und die Messinstrumentierung. Der WebGL2-Renderer und alle Decoder arbeiten mit den echten Daten. Die Einstellung ist Hoch bei 1366 × 768 Pixeln. Nach der ersten Geländeanzeige und 2,4 s Wartezeit folgen 16 s bei 105 m/s. Am Ende schwenkt die Kamera für 1,14 s um 180 Grad.

- **Erste Geometrie** misst die Zeit ab Szenenstart bis zum ersten Zeichenaufruf für Gebäude der mittleren Entfernung. Die Rohdaten unter `entries` enthalten pro neu erfasster Vektorkachel die Entfernung zur Mitte bei mindestens fünf Prozent Einblendung im vorderen Flugkorridor. Bereits geladene Kacheln werden beim ersten Messbild erfasst.
- **Spät** zählt erstmals registrierte Detailkacheln ab 220 ms nach Bewegungsbeginn, deren Mittelpunkt dann horizontal weniger als 450 m entfernt liegt. **Gebiet bereit** zählt davon die bereits eingeblendeten Vektorkacheln am jeweiligen Mittelpunkt. Beide Messungen betrachten die Geometrie im Speicher. Einzelne fehlende Häuser, Verdeckung, Fenster und Farbwechsel lassen sich daraus nicht bestimmen.
- **Erhalten** vergleicht unmittelbar nach dem Schwenk den Einblendungszustand und die Identität aller Detailkacheln, die davor über 99 Prozent erreicht hatten. Der Wert `abrupt` in den Rohdaten zählt Sprünge des Einblendungswerts von mehr als 0,081 in einem Bild. In dieser Serie gab es keinen solchen Sprung.
- **P95** ist das 95. Perzentil der Bildintervalle aus `requestAnimationFrame`. Die Datenmenge umfasst die im Messzeitraum abgeschlossenen Antworten der Geodienste einschliesslich Gelände und Luftbildern. Die letzte Spalte setzt Edge-Treffer im Festplattencache zu allen erfassten Geodatenantworten ins Verhältnis. Beim Szenenwechsel können noch laufende Anfragen abbrechen.

![Bern von Süden](Bern-Fernsicht.webp)

## Wie der Übergang funktioniert

Die Engine lädt [Vektorkacheln des Bundes](https://docs.geo.admin.ch/visualize-data/vector-tiles.html) und verarbeitet Grundrisse, Höhen, Innenhöfe, Waldflächen und Einzelbäume in einem Worker. Für einfache Formen entstehen auch geneigte Dächer. Die Reichweite für die grössten Baukörper beträgt je nach Profil bis zu 3,6 km, 6,1 km oder 8,3 km. Die gleichzeitige Anzahl ist begrenzt. Kleine Gebäude werden früher ausgeblendet. Die Aufbauten und Materialfarben sind Annäherungen.

Im Nahbereich übernimmt die Engine die [3D-Daten von swisstopo](https://docs.geo.admin.ch/). Eine von oben berechnete Textur verzeichnet Geländehöhe und Deckung durch detailliertere Dächer. Auf Hoch und Ultra erhalten beide Ebenen separate Tiefenpuffer. Dadurch verhindert ein fast ausgeblendetes Dach den Wechsel zum vermessenen Modell nicht mehr. Das Profil Leistung nutzt einen einfacheren gemeinsamen Tiefenpuffer. Kontur- und Farbänderungen sind insbesondere bei steilen Dächern, fehlenden Höhen und unterschiedlichen Datenständen weiterhin möglich.

![Samedan und das Engadin](Samedan-Fernsicht.webp)

[Rohdaten der zwölf Testflüge](Stadtflug-Messwerte.json) · [Vergleich mit Microsoft Flight Simulator 2024](Vergleich.md) · [Entwicklungsplan](../ENTWICKLUNGSPLAN.md)
