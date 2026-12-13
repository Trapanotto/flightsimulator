# Trapanotto Flight Simulator – Felswände, Waldboden und Bergdörfer

Diese Aufnahmen zeigen den WebGL2-Renderer bei unveränderter Kamera. Die drei Szenen bestehen aus lokal erzeugten Testflächen, einer Baumgruppe und einem vereinfachten Haus. So bleiben die Unterschiede in Geometrie, Material und Schneelage ohne geladene Luftbilder erkennbar.

| Stand `b48a1f3` | Neue Darstellung | Nach Schneefall |
| --- | --- | --- |
| ![Vorherige Hangkante](gebirgswelt/wall-vorher.jpg) | ![Vorspringende Felsabsätze auf der linken Kante](gebirgswelt/wall.jpg) | ![Schnee auf Simsen und flachen Hängen](gebirgswelt/wall-schnee.jpg) |
| ![Vorheriger Wald](gebirgswelt/forest-vorher.jpg) | ![Wurzeln, Farne und Moos](gebirgswelt/forest.jpg) | ![Verschneite Äste und Waldboden](gebirgswelt/forest-schnee.jpg) |
| ![Vorheriges Giebelhaus](gebirgswelt/house-vorher.jpg) | ![Balkon, Bepflanzung, Giebelblenden und Kamin](gebirgswelt/house.jpg) | ![Schnee auf Dach und Balkon](gebirgswelt/house-schnee.jpg) |

## Was sich im Flug verändert

**Felswände.** Der Geländedecoder unterteilt lange Dreieckskanten an steilen Flanken. Benachbarte Dreiecke teilen sich die neuen Punkte. Im Testhang entstehen so **14’655 statt 1’120 Dreiecke**. Das Profil der Wand verändert sich mit dem Blickwinkel. An Kachelrändern geht die Zusatzform auf null zurück. In den flachen Wald- und Hausszenen bleiben es 1’120 Dreiecke. Die zusätzlichen Vorsprünge dienen der Darstellung. Höhenabfragen und Bodenkontakt verwenden weiterhin das ursprüngliche Geländemodell.

**Schnee.** Bei Livewetter nutzen wir die bereits gelieferte Temperatur und die Höhe des Wettermodells. Bei manuellen Vorgaben bestimmen Wetterlage, Wolkenhöhe und Tageszeit die Schneegrenze. Neigung, Wind und Sonneneinstrahlung verändern die Ablagerung auf kleineren Flächen. Ein Wetterwechsel setzt den Zustand schrittweise um. Die Darstellung beschleunigt Ansammlung und Schmelze, um den Übergang während eines Flugs sichtbar zu machen. Die rechte Spalte zeigt eine simulierte Wetterbeobachtung mit −2,1 °C auf 1’430 Metern nach 128 Sekunden. Die Modellwerte sind keine gemessenen Schneehöhen.

**Waldboden.** In dunklen Grünflächen wachsen windbewegte Farne zwischen Moos und Laub. Baumstämme haben auslaufende Wurzeln und Rillen in der Rinde. Bei zunehmendem Schnee verschwinden die niedrigen Pflanzen zuerst. Pflanzenart und Standort sind prozedural geschätzt.

**Bergdörfer.** Ein geeigneter Wandabschnitt im Gebäudenetz trägt Balkonplatte, Handläufe, Stützen und Pflanzkästen. Giebeldreiecke bestimmen die Richtung der Dachblenden. Holzmaserung, Türen, Lüftungsgitter und Kaminziegel ergänzen den Nahbereich. Die Details sind gestalterische Ergänzungen. Sie dokumentieren keine tatsächliche Fassade an einer bestimmten Adresse.

**Übergänge und Kosten.** Eine feinere Kachel bleibt bei geringfügigen Kursänderungen länger aktiv. Zwischen den Schaltschwellen liegen 13 Prozent. Neu geladene Felsformen bilden sich über 630 Millisekunden aus, Bodenpflanzen über 730 Millisekunden. Pro Kachel sind je nach Auflösungsstufe höchstens 1’344 bis 9’600 zusätzliche Geländepunkte und 30 Balkone vorgesehen. Bei Überschreiten des Geometriebudgets bleibt das ursprüngliche Gelände verfügbar.

## Prüfung

```sh
node --test --test-concurrency=2 tests/mountain.test.js tests/live-weather.test.js tests/landscape.test.js tests/ground-cover.test.js tests/city.test.js tests/reflections.test.js tests/obstacles.test.js
node tests/mountain-render.js --profile
node tests/landscape-render.js --profile
```

37 gezielte Node-Tests bestanden. Die sechs neuen und neun bisherigen WebGL2-Ansichten liefen ohne WebGL-Fehler. Der neue Browsertest prüft auch den Tiefenpass für Balkongeländer sowie die Helligkeitsänderung am Waldboden. Alle externen Anfragen bleiben im Testprofil gesperrt.

| Szene | Ohne Neuschnee | Mit Neuschnee |
| --- | ---: | ---: |
| Felswand | 1,2 ms | 2,0 ms |
| Wald | 4,0 ms | 1,3 ms |
| Haus | 0,7 ms | 1,2 ms |

Die Tabelle enthält je einen lokalen Median aus sieben Wiederholungen bei 1’184 × 666 Pixeln in Edge. Die Messung umfasst das Zeichnen der jeweiligen Testszene und das synchrone Auslesen einer Bildzeile. Die Berechnung der Wolken und Schattenkarten erfolgt vor der Zeitmessung. Der einmalige Aufbau des Felsnetzes beanspruchte im selben Durchlauf 3,5 bis 4,0 ms. Die Zeiten hängen von der Systemlast ab. Die vollständige Bildrate im Flug und die Bildwirkung über laufend gestreamten Schweizer Kacheln bleiben separat zu prüfen.
