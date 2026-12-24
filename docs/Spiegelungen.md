# Wetter und Spiegelungen auf Schweizer Seen

Auf dem Brienzersee zeigen sich die tiefen Wolken jetzt auch unterhalb der Uferlinie. Zum Sonnenaufgang verliert der hintere Teil des Sees im Talnebel an Kontrast. Am nahen Ufer reichen die Spiegelbilder der Hänge und Häuser bis ins Flachwasser. Für die Platzrunde empfehle ich **Hoch**. Diese Stufe zeigt beide Wolkenschichten und die Nebelwirkung. Ultra zeichnet die Reflexion feiner, braucht aber in der Zürcher Nacht deutlich mehr Zeit.

## Vier Ansichten aus dem Simulator

Die Aufnahmen stammen direkt aus Edge bei gleicher Kamera, Uhrzeit, Wettervorgabe und Qualitätsstufe je Bildpaar. Ein Klick öffnet die jeweilige Aufnahme in Originalgrösse. Die linke Spalte zeigt den Stand vor dem Umbau der Spiegelungen im Entwicklungszweig. Daten von swisstopo, BAFU und BFE.

| Vorher                                                                        | Jetzt                                                                                   |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [![Brienzersee unter Wolken, vorher](See-Wolken-06.webp)](See-Wolken-06.webp) | [![Tiefes Wolkenband vor den Bergen, Hoch](See-Wolken-07.webp)](See-Wolken-07.webp)     |
| [![Morgenlicht, vorher](See-Morgen-06.webp)](See-Morgen-06.webp)              | [![Morgennebel über dem Brienzersee, Hoch](See-Morgen-07.webp)](See-Morgen-07.webp)     |
| [![Flachwasser, vorher](See-Ufer-06.webp)](See-Ufer-06.webp)                  | [![Ufer und Häuser am Brienzersee, Hoch](See-Ufer-07.webp)](See-Ufer-07.webp)           |
| [![Zürich bei Nacht, vorher](See-Nacht-06.webp)](See-Nacht-06.webp)           | [![Fenster und Wolken über dem Zürichsee, Ultra](See-Nacht-07.webp)](See-Nacht-07.webp) |

## Was die Szene berechnet

- Hauptkamera und Spiegelkamera verwenden dieselben Programme für Hauptwolken und tiefe Schicht. Jede Kamera hat einen eigenen Bildspeicher für die zeitliche Glättung. Die Spiegelung beginnt am Wasserpegel. Bei Talnebel zählt der Lichtweg vom Betrachter zum Wasser und vom Wasser bis zum sichtbaren Hang oder zur Wolke.
- Wind, kurze Kreuzwellen und Regen verändern die Wasseroberfläche. Aus der Nähe sieht man kleine Ringe im Regen. Feine Wellen verschwinden bei flachem Blick, sobald sie nur noch einen Bruchteil eines Pixels belegen. Eine Abdeckungsmaske dämpft den Lichtreflex hinter Bergen und dichten Wolken.
- Wellen unterhalb der Bildauflösung streuen das Spiegelbild entlang der Blickrichtung. Sieben Abtastungen pro Pixel ersetzen die früheren Zacken an Wolkenrändern durch weiche Übergänge.
- Ein Hintergrundprozess schätzt aus den Seeumrissen die Entfernung zum Ufer bis 21 m. Er bezieht einen Rand ausserhalb jeder Kachel ein. Die laufenden Wellen modulieren die Farbe im Flachwasser und den hellen Saum. Ein synthetischer Test mit geradem Ufer, einem Meter pro Pixel und 48 Messungen ergab für die Abstandsberechnung im Median 0,60 ms bei 256 und 1,98 ms bei 512 Pixeln Kantenlänge. Diese Arbeit fällt beim Erzeugen der Kachel an.
- Die Spiegelkamera nutzt auf Hoch 33 % und auf Ultra 48 % der Bildschirmbreite und -höhe. Ihr Wolkenbild benötigt jeweils 86 % dieser Abmessungen. Bei ruhender Kamera wird das Bild nach rund 118 ms aufgefrischt. Grössere Bewegungen, Rollen, Wetterwechsel oder Blitze lösen frühere Aktualisierungen aus.

## Messung in Edge

Alle Angaben sind Millisekunden. Die GPU-Spalten umfassen die 3D-Szene vom Himmelsdurchlauf bis einschliesslich Wasseraufbereitung. Die letzte Spalte zeigt den Abstand der Browserbilder. Beim 95. Perzentil liegen rund 95 % der Messungen unterhalb des angegebenen Werts. Die Paare vergleichen jeweils dieselbe Qualitätsstufe.

| Szene             | Qualität | GPU-Median vorher | GPU-Median jetzt | Differenz |      GPU p95 | Bildabstand p95 |
| ----------------- | -------- | ----------------: | ---------------: | --------: | -----------: | --------------: |
| Wenig Wind        | Hoch     |              4,88 |             4,34 |     -0,54 |  7,01 → 6,19 |     8,20 → 8,10 |
| Tiefe Wolkendecke | Hoch     |              4,38 |             4,50 |     +0,12 |  6,14 → 6,78 |     8,50 → 8,10 |
| Morgennebel       | Hoch     |              4,27 |             5,01 |     +0,74 |  6,22 → 6,55 |     8,10 → 8,50 |
| Ufer              | Hoch     |              3,75 |             3,66 |     -0,09 |  6,23 → 6,54 |     8,30 → 8,10 |
| Starker Wind      | Hoch     |              4,05 |             3,98 |     -0,07 |  5,59 → 6,05 |     8,40 → 8,50 |
| Regen             | Hoch     |              4,42 |             4,61 |     +0,19 |  6,84 → 6,31 |     8,20 → 8,50 |
| Tiefe Wolkendecke | Ultra    |              5,35 |             7,35 |     +2,00 | 8,54 → 10,42 |     8,30 → 8,20 |
| Wenig Wind        | Leistung |              3,27 |             3,05 |     -0,22 |  4,85 → 4,53 |     8,20 → 8,50 |
| Zürich am Abend   | Hoch     |              5,27 |             6,03 |     +0,76 |  7,08 → 8,70 |     8,10 → 8,50 |
| Zürich bei Nacht  | Ultra    |              6,68 |             8,76 |     +2,08 | 9,97 → 14,44 |    8,60 → 16,00 |

Die Zeit für den Uferblick blieb im Median ähnlich. Über Zürich stieg die GPU-Zeit nachts um 2,08 ms. Ein [zweiter Lauf nur mit Ultra](See-Messwerte-Ultra.json) ergab 8,02 ms im Median unter der tiefen Wolkendecke und 9,71 ms in Zürich bei Nacht. Die Messung erfasst auch Gebäude und Gelände. Schwankungen durch das Nachladen von Kacheln, parallele Arbeiten und die GPU-Auslastung sind möglich. Die Unterschiede lassen sich daher nur für die Gesamtszene beziffern.

[Messwerte vorher](See-Messwerte-06.json) und [Messwerte jetzt](See-Messwerte-07.json) enthalten die Kamerawerte und Stichprobengrössen. Der Test lief mit Edge, ANGLE Direct3D 11 und einer RTX 3080 bei 1408 × 792 Pixeln. Nach dem Laden lief die Szene 3,8 Sekunden, jede Ansicht zusätzlich 1,28 Sekunden. Das Bild entstand bei 27 Sekunden Szenenzeit. Danach schwenkte die Kamera 1,82 Sekunden um etwa zehn Grad hin und zurück. Die Zeitmessung nutzt `EXT_disjoint_timer_query_webgl2`. Der kurze Schwenk ohne Ortswechsel bildet keinen Flug mit laufendem Geländestreaming ab.

Böen rauen den See in Flecken auf. In den glatten Bahnen dazwischen bleibt das Spiegelbild des Ufers deutlicher.

## Nachprüfen

```powershell
node --test tests/reflections.test.js tests/weather.test.js tests/atmosphere.test.js
node tests/reflections.js
```

Der Browsertest startet Vite auf Port 4520 und ein temporäres Edge-Profil. JPEGs und das Messprotokoll landen unter `.playwright/water-current-*.jpg` und `.playwright/water-current.json`. Für die Karten werden die Geodienste benötigt. Ohne GPU-Timer bleiben die GPU-Werte leer.

## Grenzen

Die zusätzliche Kamera berechnet eine Ebene für den grössten sichtbaren See. Weitere Pegel greifen auf Bildschirmdaten und eine vereinfachte Himmelsfarbe zurück. Die Stufe Leistung spart die zweite Kamera ein. Bäume spiegeln sich in vereinfachter Form und auf kürzere Distanz. Bewegte Fahrzeuge und Schiffe erscheinen im separaten Spiegelbild nur eingeschränkt oder fehlen. Die Uferfärbung schätzt die Tiefe aus der Entfernung zum Land. Die Genauigkeit hängt vom Seeumriss und der Auflösung des Geländes ab. Im Tiefflug können Geländeübergänge am entfernten Ufer und einzelne helle Wellen sichtbar bleiben.
