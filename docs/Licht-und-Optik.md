# Gegenlicht, Schnee und Wolkenschatten

Für einen ersten Eindruck im Menü **Jungfrau** wählen und mit **Leicht bewölkt** in den Abend fliegen. Mit der Aussenkamera die Sonne knapp über dem Gebirgskamm ins Bild nehmen und dann in Richtung der Schattenseite schwenken. Die Belichtung reagiert auf helle Flächen schneller als auf den Wechsel ins dunklere Tal.

## Bildvergleich

Beide Spalten zeigen den WebGL2-Renderer mit denselben Kameras und Wettervorgaben in 1280 × 720 Pixeln auf **Ultra**. Das Gebirge ist ein künstliches Testmodell mit vereinfachtem Material. Seine grossen Dreiecke sind besonders links am Grat sichtbar. Alle Aufnahmen stammen direkt aus dem Browser.

| Stand `b48a1f3` | Mit neuer Lichtberechnung und Schneedecke |
| --- | --- |
| ![Gegenlicht vor der Änderung](optik/sun-vorher.jpg) | ![Sonnenscheibe und helle Wolkenränder im Abendlicht](optik/sun.jpg) |
| ![Überstrahlter Schnee am Grat](optik/ridge-vorher.jpg) | ![Warme Lichtflächen und Schatten im Schnee](optik/ridge.jpg) |
| ![Schneefeld am Mittag](optik/moving-vorher.jpg) | ![Blick auf die Struktur der Schneefläche während des Vorbeiflugs](optik/moving.jpg) |
| ![Wolkentürme am späten Nachmittag](optik/tower-vorher.jpg) | ![Weichere Übergänge im Schatten der Wolkentürme](optik/tower.jpg) |

## Grafikstufen

- **Hoch** berechnet Schatten aus der Dichte der sichtbaren Wolkenschicht. Die Tiefenkarte des Geländes begrenzt den Weg des Lichts durch die Luft. Nebel, Feuchtigkeit und die Position der Sonne beeinflussen die Lichtstrahlen. Die Beleuchtung innerhalb der Wolken nähert mehrfache Streuung an.
- **Ultra** erhöht die Auflösung der Wolkenschatten von 320 auf 512 Pixel je Seite. Die Streuung in der Luft nutzt bis zu 20 statt 12 Proben pro Strahl. In der Nähe von Boden, Bäumen und Gebäuden kommen kurze Kontaktschatten in Sonnenrichtung hinzu.
- **Leistung** lässt die zusätzliche Bildverarbeitung aus und gibt den Speicher für die zeitliche Kantenglättung frei.

Ab **Hoch** sammelt der Renderer bis zu acht unterschiedliche Teilpixelpositionen und projiziert das vorherige Bild anhand der Kamerabewegung zurück. Änderungen von Blickwinkel, Tiefe und Helligkeit begrenzen, wie viel vom alten Bild erhalten bleibt. Die Wasseroberfläche hat einen eigenen Spiegelungspfad. Das Flugzeug und seine Instrumente werden separat gezeichnet, damit Zeiger und kleine Beschriftungen beim Schwenken scharf bleiben.

Wenn der Browser es unterstützt, halten 16-Bit-Gleitkommapuffer helle Wolkensäume und Reflexe bis zur Belichtung fest. Die GPU misst die mittlere logarithmische Helligkeit und komprimiert Lichtspitzen für die normale Bildschirmausgabe. Auf Geräten ohne diese Erweiterung verwendet der Renderer 8-Bit-Puffer. Die hellsten Stellen können damit weniger Zeichnung haben. Die Ausgabe erfolgt in SDR.

## Messung im Cockpit

Lokaler Kurztest in Microsoft Edge ohne sichtbares Fenster, **Ultra**, 1600 × 900 Pixel, 13 Uhr, Flughelfer an, Ton und HUD aus. Pro Flugzeug 2,1 Sekunden Warmlauf und anschliessend 4,6 Sekunden Messzeit. Die Bildrate ist der Mittelwert der Browserframes des gesamten Spiels. Das Testgelände aus `tests/route-fixture.js` verwendet ein vereinfachtes Höhenprofil ohne echte Luftbilder.

| Cockpit und Wetter | Vorher in FPS | Neu in FPS | Neue mediane Bildzeit |
| --- | ---: | ---: | ---: |
| A320 bei klarem Himmel | 144,1 | 133,4 | 6,9 ms |
| ASK 21 B bei leichter Bewölkung | 144,0 | 143,6 | 6,9 ms |
| H125 im Regen | 135,9 | 93,8 | 10,6 ms |
| Cessna 172 unter Wolkentürmen | 144,1 | 99,6 | 9,5 ms |

Die aufwendigen Wetterlagen kosten hier rund 31 Prozent Bildrate. Bei Rucklern empfiehlt sich zuerst **Hoch**. Die Messung auf einem einzelnen PC erlaubt keine Vorhersage für 4K, nachladende Kacheln oder dicht bebaute Stadtgebiete. Beim Tiefflug bleiben Übergänge in der Vegetation und an Kachelgrenzen gesondert zu prüfen.

## Prüfung wiederholen

Nach `npm.cmd ci` mit installiertem Edge führt `npm.cmd run detail-test` die lokalen Browserprüfungen für Gebirge, Bildverarbeitung, Bordnavigation und Verkehr aus. Nur für die zehn Grafikszenen dienen `node tests/camera-render.js --profile` und `node tests/camera-render.js --profile --ldr`. Der zweite Aufruf erzwingt den 8-Bit-Modus. Beide prüfen unter anderem den Wechsel zwischen Grafikstufen, die Spiegelungsebene, den Bildkontrast, die Wiederaufnahme der zeitlichen Filterung und WebGL-Fehler. Die aktuellen Aufnahmen liegen in `.playwright/optics-*.jpg`. Die obige FPS-Messung war ein separater Vergleichslauf.
