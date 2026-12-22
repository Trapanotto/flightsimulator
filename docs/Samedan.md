# Samedan · Platzrunde ab Stand S5

Im Flugmenü **Platzrunde ab Stand S5** auswählen. Die TBM steht mit kaltem Motor im Oberengadin. Nach rund 18 km führt der Weg vom östlichen Rollweg über die Piste zurück zum Vorfeld.

Die Strecke, Rollwege und Haltepunkte sind für Trapanotto Flight Simulator entworfen und dienen ausschliesslich dem Spiel. Für einen ersten Versuch eignen sich Tageslicht, Windstille und die stabilisierte Steuerung.

## Von S5 auf die Piste

1. **K** zeigt die Checkliste. Batterie, Kraftstoff und Motor mit **1**, **2**, **3** einschalten. Den Hochlauf abwarten und der Checkliste bis zum Lösen der Parkbremse mit **8** folgen.
2. **M** zeigt die Rollkarte. Die durchgezogene magentafarbene Linie führt zum gelben Halt bei **P**. Die gestrichelte Fortsetzung zeigt den nächsten Abschnitt. Mit **J** lassen sich die Hinweise ausblenden.
3. Von Hand mit **W** und **S** die Leistung regeln, mit **A** und **D** lenken und mit **B** bremsen. Alternativ **Z** für die Rollhilfe drücken und die Bedienelemente loslassen. Am Halt **P** ein zweites Mal **Z** drücken. Die Maschine richtet sich nach links auf Piste 03 aus und hält an.

## Sechs Flugabschnitte im Tal

Die Rollhilfe endet vor dem Startlauf. Ab hier steuerst du die TBM. Mit **W** beschleunigen und mit **Pfeil ab** die Nase anheben. Mit **Pfeil links** und **Pfeil rechts** steuern. Die magentafarbenen Rauten im Cockpit markieren Kurs und Höhe. **K** zeigt den Zustand von Fahrwerk, Klappen und Licht.

| Abschnitt       | Orientierung im Spiel                                                                                                                                |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 · Abflug      | Auf der Pistenachse steigen. Das Spiel kündigt die erste Kurve vor dem Wegpunkt an.                                                                  |
| 2 · Querabflug  | Nach links über den offenen Talboden drehen und weiter steigen.                                                                                      |
| 3 · Gegenanflug | Westlich der Piste Richtung Südwesten zurückfliegen. Die Zielhöhe sinkt im letzten Teil von etwa 7’316 ft auf 6’890 ft.                              |
| 4 · Queranflug  | Über der breiteren Talstelle nach links drehen. Die Landecheckliste erscheint.                                                                       |
| 5 · Endanflug   | Zunächst leicht links der verlängerten Achse bleiben. Der Kurs führt am Höhenrücken vorbei.                                                          |
| 6 · Aufsetzen   | Die Anzeige wechselt auf den seitlichen Abstand zur Mittellinie. Auf die 03 ausrichten, kurz über der Piste abfangen und nach dem Aufsetzen bremsen. |

Die Kurven sind enger als in Zürich. Im Testflug lagen die Geschwindigkeiten vor der zweiten Wende bei ungefähr 117 kt und im Anflug bei 93 kt. Bei höherem Tempo zieht die TBM grössere Bögen. Du bleibst für die Flugbahn verantwortlich. Die Anzeige gibt Zielwerte vor, auch wenn du dich abseits der geplanten Route befindest.

## Zurück zum Einweiser

- Mit **S** die Leistung reduzieren und mit **B** auf unter 22 kt abbremsen. Klappen und Landescheinwerfer gemäss **K** zurückstellen.
- Die Route führt nach rechts über **S3** zum parallelen Rollweg. Wer länger ausrollt, erhält einen Weg über **S4**. **Z** schaltet die Rollhilfe für die Rückkehr ein.
- Bei **S2** vor der Piste anhalten. Mit [Flugverkehr](Platzverkehr.md) landet eine CJ4 von links. Die [Rollkarte](S2-Rollkarte.webp) zeigt ihre Position. Mit **Z** kannst du die Weiterfahrt in Richtung **P** vormerken. Die Rollhilfe wartet auf die grüne Freigabe. Manuelles Steuern, Bremsen und Leistungseingaben lösen die Rollhilfe.
- Die gekreuzten Leuchtstäbe des Einweisers markieren den Halt. Parkbremse setzen und die Abschaltcheckliste abschliessen. Die Auswertung erscheint nach dem Abstellen. Über **Zum Rundgang** lässt sich das Vorfeld erkunden.

![Endanflug auf die Piste 03](S5-Anflug.webp)

[Talflug](S5-Tal.webp) · [Pistenquerung im Regen](S5-Karte.webp) · [Nachtanflug](S5-Nacht.webp) · [Zurück am Stand](S5-Stand.webp)

## Reproduzierbare Prüfungen

Ab Version 0.8 mit Flugverkehr und Rollhilfe. Die Flugzeit umfasst nur die Zeit in der Luft. Mit Kaltstart, Rollen und Warten vor der Pistenquerung dauerte der Tagesflug 11 min 19 s.

| Durchlauf mit CJ4 | Strecke | Flugzeit | Aufsetzen | Abstand zu S5 |
| --- | ---: | ---: | ---: | ---: |
| [Tag](samedan-day-08.json) | 18,127 km | 4 min 57 s | 292 ft/min | 0,73 m |
| [Regen](samedan-rain-08.json) | 18,143 km | 4 min 57 s | 206 ft/min | 0,72 m |
| [Nacht](samedan-night-08.json) | 18,127 km | 4 min 57 s | 278 ft/min | 0,73 m |

### Vergleichswerte aus Version 0.7

| Durchlauf mit Rollhilfe | Strecke | Flugzeit | Aufsetzen | Abstand zu S5 |
| --- | ---: | ---: | ---: | ---: |
| [Tag](samedan-day.json) | 18,129 km | 4 min 57 s | 299 ft/min | 0,74 m |
| [Regen](samedan-rain.json) | 18,136 km | 4 min 57 s | 351 ft/min | 0,72 m |
| [Nacht](samedan-night.json) | 18,128 km | 4 min 57 s | 281 ft/min | 0,74 m |

`node --test tests/samedan.test.js` prüft zwei vollständige Runden, die Halte bei P und S2, eine lange Landung mit Wechsel auf S4 und die eindeutige Führung an der zweifach befahrenen Pistenkreuzung. Für die Geländeprüfung in PowerShell vor dem Test `$env:LIVE='1'` setzen. Sie lädt die überflogenen Kacheln des swisstopo Terrain Service in Zoomstufe 13 und tastet sie alle 0,2 Simulationssekunden ab.

`node tests/samedan.js` öffnet einen eigenen Vite-Testserver auf Port 4530 und ein separates Edge-Profil. Der Test steuert ab dem Flugmenü beide Rundgänge, Kaltstart, Rollhilfe, die sechs Flugabschnitte, Landung, Rückkehr und Abschalten. Ein Testpilot gibt über die regulären Steuerachsen Kommandos. Im Spiel steht er nicht zur Verfügung. Die Physik läuft in beiden Prüfungen mit 120 Schritten pro Simulationssekunde.

Im Tagesdurchlauf mit gestreamtem Gelände erreichte die TBM in Edge nach 18,13 km wieder S5. Die Flugzeit betrug 4 min 57 s. Der kleinste gemessene Abstand zwischen Flugzeugbezugspunkt und Boden in den Abschnitten 2 bis 5 betrug rund 128 m. Beim separaten Geländetest mit fester Zoomstufe waren es 121 m. Diese Werte gelten für die geflogene Spur des Testpiloten bei Windstille.

Die Browserprüfung benötigt Netzzugriff für die gestreamten Geodaten. Die Aufnahmen liegen unter `.playwright/s5-*.jpg`, die Messwerte unter `.playwright/samedan-*.json`. Mit `$env:NIGHT='1'` lässt sich die Prüfung bei Dunkelheit ausführen, mit `$env:WET='1'` bei Regen.
