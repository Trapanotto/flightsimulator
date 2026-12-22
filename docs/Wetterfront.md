# Die Alpenfront am Brienzersee

Wähle in den Fluggebieten unter **Szenen mit Wetter und Tageszeit** die Szene **Regenbogen**. Die Maschine beginnt 194 m über dem Brienzersee mit Blick nach Ostnordost. Um 18 Uhr steht die Sonne im Rücken. Vor dem rechten Hang ziehen Schauer über den See. Mit **M** lässt sich das Regenband auf der [Flugkarte](Regenkarte.webp) verfolgen. Blau steht für leichten Regen, Dunkelrot für den stärksten Niederschlag. Die Karte zeigt den Regen am Boden. In der Kopfzeile stehen der Wind und die Sicht am Flugzeug.

![Abendlicht und Regenbogen über dem Brienzersee](Front-Regenbogen.webp)

Für einen eigenen Flug wähle unter **Wetter & Zeit** die **Alpenfront**. Der [Regler **Front bei Flugbeginn**](Wetterwahl.webp) verschiebt die Wetterlage bis 12 km westlich oder östlich. Westwind beschleunigt die Bewegung. Wer sofort Regen möchte, setzt den Regler auf **Am Start**. Blitze lassen sich in den Einstellungen abschalten. Die sechs bisherigen Wetterlagen bleiben separat wählbar.

## Vom trockenen Ufer durch den Schauer

Die folgenden Ansichten zeigen den Brienzersee bei 16.15 Uhr, Westwind 3 m/s und einer 3 km östlich beginnenden Front. Die Testkamera bewegt sich auf Kurs 062° in 758 m Höhe. Die Bilder stammen aus dem WebGL2-Simulator in Edge. Kartendaten von swisstopo, BAFU und BFE.

| Anflug | Im Regenkern | Hinter der Front |
| --- | --- | --- |
| [![Trockenes Ufer und Schauer voraus](Front-Anflug.webp)](Front-Anflug.webp) | [![Regen während der Durchquerung](Front-Kern.webp)](Front-Kern.webp) | [![Sonnenlicht und Spiegelung hinter dem Regenband](Front-Aufklaren.webp)](Front-Aufklaren.webp) |

| Strecke | Regenstärke | Westwind | Vertikalwind | Lokale Sichtweite |
| ---: | ---: | ---: | ---: | ---: |
| 0 km | 0 % | 3,1 m/s | +0,1 m/s | 27,7 km |
| 1,96 km | 48 % | 8,9 m/s | 0,0 m/s | 1,1 km |
| 2,65 km | 100 % | 10,2 m/s | −2,4 m/s | 0,72 km |
| 3,00 km | 100 % | 12,5 m/s | −1,1 m/s | 0,72 km |
| 6,60 km | 0 % | 4,2 m/s | +1,0 m/s | 42,5 km |

Die Prozentangabe bezeichnet die Stärke im Simulationsmodell. Die lokale Sichtweite beschreibt die Dichte der Luft am Flugzeug. Ein sonnenbeschienener Hang kann am Rand eines schmalen Schauers auch aus grösserer Entfernung sichtbar bleiben. Der Renderer summiert die Abschwächung entlang jeder Blickrichtung bis zum nächsten Hindernis oder zur Wolke.

![Regenvorhang am Hang und Nebel im Tal](Front-Wolkenwand.webp)

## Wenn die Kamera stehen bleibt

Für das zweite Bildpaar blieb die Kamera auf 760 m mit Kurs 255°. Die Front begann 3 km westlich. Nach 303 Sekunden erreicht der Regen den Beobachter. Die simulierte Zeit bleibt beim Pausieren stehen.

| Zu Beginn | Nach 303 Sekunden |
| --- | --- |
| [![Blick nach Westen vor dem Eintreffen des Regens](Front-Vorher.webp)](Front-Vorher.webp) | [![Blick vom selben Standort im Schauer](Front-Nachher.webp)](Front-Nachher.webp) |

## Wie die Effekte zusammenhängen

- Die Wetterkarte, der Flug und die Grafik verwenden dasselbe räumliche Feld. Die Grafik liest Wolkenanteil, Regen, Nebel und Bodennässe aus dem aktuellen Kartenausschnitt. Eine geschwungene Hauptfront und nachlaufende Schauer bewegen sich gemeinsam. In der Luft darüber nehmen Regentropfen und Böen mit zunehmender Höhe ab.
- Auf Hoch und Ultra fallen die nahen Tropfen in einem dreidimensionalen Bereich um die Kamera. Geschwindigkeit und Blickrichtung bestimmen ihre sichtbare Länge und Richtung. Der Tiefentest verdeckt Tropfen hinter Gelände oder Flugzeug. Auf Leistung bleibt der einfachere Regeneffekt aktiv.
- Auf dem See ändern sich Wellen und kleine Regenringe mit dem Wetter an der jeweiligen Wasserposition. Das andere Ufer kann bereits im Sonnenschein liegen. Die Spiegelkamera berücksichtigt den Weg durch die Regenfront auf beiden Seiten der Reflexion.
- Blitze treffen nur ausreichend starke Regenzellen. Der Donner folgt mit einer von der Entfernung abhängigen Verzögerung. Der Regenbogen braucht Sonnenlicht hinter dem Betrachter und Niederschlag entlang des sichtbaren Strahls. Berge können ihn abschatten.

## Was sich auf längeren Flügen ändert

Die Alpenfront wiederholte sich früher nach 36 km. Jetzt variieren Abstand, Ausrichtung, Krümmung und Stärke der Schauer entlang der Route. Die Grafikkarte berechnet einen 144 km breiten Ausschnitt des Feldes. Wenn sich das Flugzeug dem Rand des nutzbaren Bereichs nähert, verschiebt sich der Ausschnitt in Schritten von 12 km. Die Eckpunkte bleiben auf einem gemeinsamen Raster. Die Regenkarte verwendet dieselbe Funktion wie die Flugphysik.

### Licht, Bewegung und regionaler Nebel

Oben in den Wolken bleibt das letzte direkte Licht länger sichtbar. Zum Horizont hin geht das Abendrot in einen kühleren Himmel über. Die Richtung der untergegangenen Sonne bleibt für das Restlicht massgebend, auch wenn der Mond schon den Boden beleuchtet. Bei Kamerabewegungen verschiebt die Engine die Bilder der Wolkenschichten entsprechend ihrer jeweiligen Windrichtung. Bei starken Bewegungen und an wechselnden Wolkenrändern gewichtet sie das aktuelle Bild höher.

Der Nebel orientiert sich an **31 Pegeln von Schweizer Seen und 9 Flugplatzhöhen**. Zwischen diesen Bezugspunkten schätzt der Simulator das regionale Talniveau. Dadurch liegt beim Flug vom Brienzersee ins Engadin die morgendliche Inversion im Test bei Samedan auf rund 2 092 m. Vorher blieb sie dort auf 880 m unter dem Talboden. Der Wert beschreibt die mittlere Obergrenze vor lokaler Verwirbelung. Die Methode kann enge Seitentäler und Stauseen nur grob abbilden.

| Ansicht | 0.8 | 0.9 |
| --- | --- | --- |
| Oberengadin um 7.09 Uhr | [![Trockener Talboden über der alten Nebelgrenze](Wolken-Engadin-v8.webp)](Wolken-Engadin-v8.webp) | [![Morgennebel über dem Talboden](Wolken-Engadin-v9.webp)](Wolken-Engadin-v9.webp) |
| Berner Alpen am Nachmittag | [![Wolken bisher](Wolken-Tag-v8.webp)](Wolken-Tag-v8.webp) | [![Wolkentürme mit stärker sichtbaren Schatten](Wolken-Tag-v9.webp)](Wolken-Tag-v9.webp) |
| Abendlicht um 19.15 Uhr | [![Früheres Abendlicht](Wolken-Abend-v8.webp)](Wolken-Abend-v8.webp) | [![Abendlicht an der Wolkenbasis](Wolken-Abend-v9.webp)](Wolken-Abend-v9.webp) |
| Nach Sonnenuntergang um 20.30 Uhr | [![Dämmerung bisher](Wolken-Daemmerung-v8.webp)](Wolken-Daemmerung-v8.webp) | [![Restlicht am westlichen Horizont](Wolken-Daemmerung-v9.webp)](Wolken-Daemmerung-v9.webp) |

Die Bildpaare stammen aus demselben automatisierten Edge-Test mit festem Bezugspunkt am Brienzersee. Für den Vergleich im Engadin setzt der Test die Kamera direkt ans Ziel. Die Aufnahmen dokumentieren einzelne Standorte. Die Abdeckung zwischen den Standorten prüft ein separater numerischer Test über 430 km.

### Prüfung der Übergänge

Beim [Vergleich der Wettertexturen](Wolken-Kartenpruefung.json) stimmten alle 2 359 296 geprüften Kanalwerte in den überlappenden Bereichen von neun Ausschnitten exakt überein. Weitere 266 256 Werte verglichen das GPU-Ergebnis mit der Berechnung auf der CPU. Die grösste absolute Abweichung betrug rund 0,00221 auf einer Skala von 0 bis 1. Die Prüfung umfasst Wolkenanteil, Regen, Nebel und Nässe. Sie prüft die Daten, aus denen die Wetterdarstellung entsteht. Die Färbung und Bewegung der einzelnen Wolken bleibt prozedural.

### Messung bei Kamerabewegung

Der zweite Browsertest zeichnet elf Ansichten auf. Anschliessend bewegt sich die Kamera in jeder Szene mit einer simulierten Geschwindigkeit von 124 m/s und schwenkt um einige Grad. Die GPU-Zeit umfasst den Durchlauf von Himmel, Wolken, Schatten, Spiegelkamera und Gelände. Der gemessene Bildabstand betrifft den gesamten Browser. Der Test nutzt Edge mit WebGL2 über Direct3D 11 auf einer RTX 3080, 1440 × 810 Pixel und die Stufe Hoch.

| Szene | GPU 0.8 | GPU 0.9 | Bildabstand 0.8 | Bildabstand 0.9 |
| --- | ---: | ---: | ---: | ---: |
| Regenbogen am Brienzersee | 2,32 ms | 4,77 ms | 7,6 ms | 7,9 ms |
| Berner Alpen am Nachmittag | 2,26 ms | 5,35 ms | 7,6 ms | 7,6 ms |
| Abendlicht | 2,71 ms | 5,43 ms | 7,7 ms | 7,9 ms |
| Nach Sonnenuntergang | 2,25 ms | 5,46 ms | 7,6 ms | 7,6 ms |
| Engadin am Morgen | 1,55 ms | 6,12 ms | 7,6 ms | 7,6 ms |

Alle Werte sind Mediane aus dem [ersten Vergleichslauf](Wolken-v8.json) und dem [vollständigen Lauf mit 0.9](Wolken-v9.json). Die Auslastung war unterschiedlich. Beim abschliessenden Durchlauf erreichte die gesamte GPU zeitweise 99 %. Am Brienzersee stieg das 95. Perzentil des Bildabstands von 8,1 auf 15,5 ms. Ein [weiterer Lauf unter Parallelbetrieb](Wolken-Zweitlauf.json) ergab 16,0 ms. Ein [Zwischenstand vor der letzten Änderung der zeitlichen Glättung](Wolken-Zwischenlauf.json) erreichte 8,5 ms. Die Werte reichen für eine Beurteilung der Bildqualität und Funktionsfähigkeit. Ob der neue Renderer bei gleicher Hintergrundlast ebenso schnell ist, bleibt offen.

Die Tests laufen mit lokalem Vite und einem temporären Edge-Profil. Die Prüfung der Wetterfront nutzt Port 4613, der Vergleich der Flugszenen Port 4623.

## Prüfung und Grenzen

```powershell
node --test tests/weather-front.test.js tests/weather-route.test.js tests/atmosphere.test.js tests/weather.test.js tests/reflections.test.js
node tests/weather-front.js
node tests/weather-flight.js
```

Die 21 gezielten Prüfungen bestanden. Der erste Browsertest prüfte [16 Ansichten mit 1440 × 810 Pixeln](Front-Messwerte.json), einschliesslich Rückkehr zur bisherigen Bewölkung. Ein [Durchflug mit 441 Messpunkten](Front-Durchflug.json) prüfte zusätzlich alle 15 m die Übereinstimmung der an die Grafik übergebenen Regen- und Windwerte mit dem Flugmodell. Die stärkste Änderung der Regenstärke von einem Punkt zum nächsten betrug 3,34 Prozentpunkte. Es traten keine WebGL-Fehler oder Kontextverluste auf.

Der Durchflug verwendet einen festgelegten Kamerapfad von 6,6 km bei 100 m/s. Die Zeitangaben beschreiben die Simulation. Die Messung dient der Funktionsprüfung und erlaubt keine Aussage über die Bildrate im normalen Spiel mit Cockpit und Verkehr. Die Wetterlage ist synthetisch. Die Schauer entwickeln sich entlang des Flugwegs aus einem vorgegebenen Modell. Sie bewegen sich mit dem Westwind, ihre grossräumige Struktur bleibt dabei erhalten. Die Farbzerlegung des Regenbogens und die Abschattung durch Gebirge und Wolken sind Näherungen. Auf dem Wasser können an Kachelgrenzen einzelne schmale Linien sichtbar bleiben.
