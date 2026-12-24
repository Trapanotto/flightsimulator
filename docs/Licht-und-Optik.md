# Gegenlicht, Schnee und Wolkenschatten

Für einen ersten Eindruck im Menü **Jungfrau** wählen und mit **Leicht bewölkt** in den Abend fliegen. Mit der Aussenkamera die Sonne knapp über dem Gebirgskamm ins Bild nehmen und dann in Richtung der Schattenseite schwenken. Die Belichtung reagiert auf helle Flächen schneller als auf den Wechsel ins dunklere Tal.

## Bildvergleich

Beide Spalten zeigen den WebGL2-Renderer mit denselben Kameras und Wettervorgaben in 1280 × 720 Pixeln auf **Ultra**. Das Gebirge ist ein künstliches Testmodell mit vereinfachtem Material. Seine grossen Dreiecke sind besonders links am Grat sichtbar. Alle Aufnahmen stammen direkt aus dem Browser.

| Stand `b48a1f3`                                             | Mit neuer Lichtberechnung und Schneedecke                                            |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| ![Gegenlicht vor der Änderung](optik/sun-vorher.jpg)        | ![Sonnenscheibe und helle Wolkenränder im Abendlicht](optik/sun.jpg)                 |
| ![Überstrahlter Schnee am Grat](optik/ridge-vorher.jpg)     | ![Warme Lichtflächen und Schatten im Schnee](optik/ridge.jpg)                        |
| ![Schneefeld am Mittag](optik/moving-vorher.jpg)            | ![Blick auf die Struktur der Schneefläche während des Vorbeiflugs](optik/moving.jpg) |
| ![Wolkentürme am späten Nachmittag](optik/tower-vorher.jpg) | ![Weichere Übergänge im Schatten der Wolkentürme](optik/tower.jpg)                   |

## Grafikstufen

- **Hoch** berechnet Schatten aus der Dichte der sichtbaren Wolkenschicht. Die Tiefenkarte des Geländes begrenzt den Weg des Lichts durch die Luft. Nebel, Feuchtigkeit und die Position der Sonne beeinflussen die Lichtstrahlen. Die Beleuchtung innerhalb der Wolken nähert mehrfache Streuung an.
- **Ultra** erhöht die Auflösung der Wolkenschatten von 320 auf 512 Pixel je Seite. Die Streuung in der Luft nutzt bis zu 20 statt 12 Proben pro Strahl. In der Nähe von Boden, Bäumen und Gebäuden kommen kurze Kontaktschatten in Sonnenrichtung hinzu.
- **Leistung** lässt die zusätzliche Bildverarbeitung aus und gibt den Speicher für die zeitliche Kantenglättung frei.

Ab **Hoch** sammelt der Renderer bis zu acht unterschiedliche Teilpixelpositionen und projiziert das vorherige Bild anhand der Kamerabewegung zurück. Änderungen von Blickwinkel, Tiefe und Helligkeit begrenzen, wie viel vom alten Bild erhalten bleibt. Die Wasseroberfläche hat einen eigenen Spiegelungspfad. Das Flugzeug und seine Instrumente werden separat gezeichnet, damit Zeiger und kleine Beschriftungen beim Schwenken scharf bleiben.

Wenn der Browser es unterstützt, halten 16-Bit-Gleitkommapuffer helle Wolkensäume und Reflexe bis zur Belichtung fest. Die GPU misst die mittlere logarithmische Helligkeit und komprimiert Lichtspitzen für die normale Bildschirmausgabe. Auf Geräten ohne diese Erweiterung verwendet der Renderer 8-Bit-Puffer. Die hellsten Stellen können damit weniger Zeichnung haben. Die Ausgabe erfolgt in SDR.

## Licht, Materialien und Bildaufbau

Ab **Hoch** liefert ein berechnetes HDR-Umgebungsbild das indirekte Licht. Es folgt Sonnenstand, Bewölkung und Gelände und beleuchtet Flugzeuge, Cockpits, Gebäude, Fahrzeuge und Vegetation. Es ist keine fotografierte HDRI-Datei. Lack, Metall, Leder, Beton und Glas verwenden dasselbe GGX-Modell mit Normalen- und Rauheitskarten. Die Karten entstehen beim Start auf der GPU und müssen nicht heruntergeladen werden.

Nach der Szene folgen Kontaktschatten, zeitliche Kantenglättung mit Bewegungsvektoren, Bewegungsunschärfe, ein schwacher Lichthof und die filmische Tonwertkurve. Bewegte Flugzeuge und Fahrzeuge haben eigene Bewegungsvektoren. Laufende Propeller erscheinen als gleichmässige Scheibe. Ihre Deckkraft entspricht der Fläche der Blätter auf dem jeweiligen Radius.

**Bewegungsunschärfe** lässt sich in den Einstellungen abschalten und ist bei reduzierter Bewegung im Betriebssystem von Anfang an aus. **Auflösung anpassen** senkt die Auflösung auf bis zu 55 Prozent pro Seite, wenn die Bildrate unter etwa 38 Bilder pro Sekunde fällt. Bringt das keinen Gewinn, bleibt die Auflösung hoch. Bleibt das Bild trotzdem über mehrere Sekunden zu langsam, wechselt der Simulator eine Grafikstufe tiefer und meldet das im Bild. Wer die Stufe danach selbst wieder erhöht, behält sie bis zum Neuladen. Die Funktion ist auf allen Geräten von Anfang an eingeschaltet.

GPU-Zeit in Edge ohne sichtbares Fenster, TBM 960 über Samedan, Fenster 2560 × 1440. Alt und neu liefen unter derselben Fremdlast abwechselnd. Die absoluten Werte liegen deshalb höher als auf einem freien PC.

| Stufe            |   Vorher, Median |      Neu, Median | Vorher, 90. Perzentil | Neu, 90. Perzentil |
| ---------------- | ---------------: | ---------------: | --------------------: | -----------------: |
| Leistung         |           1,6 ms |           1,3 ms |                2,3 ms |             2,0 ms |
| Hoch, zwei Läufe | 11,9 und 14,6 ms | 14,9 und 15,5 ms |      14,4 und 17,5 ms |   20,0 und 17,9 ms |
| Ultra            |          14,9 ms |          12,3 ms |               17,6 ms |            14,8 ms |

Ein früherer Lauf mit weniger Fremdlast ergab auf **Hoch** 4,9 ms vorher und 5,4 ms neu.

Der Hauptrotor des H125 erscheint im Flug als durchsichtige Scheibe mit farbigen Ringen an den Blattspitzen. Bäume werfen einen Schatten in der Form ihrer Krone, auch kleine Gebäude zeichnen sich am Boden ab. Laubbäume bestehen aus acht ungleich langen Ästen mit eigenen Blattbüscheln.

## Abend, Nacht und Regen

Häuser, Wald und Gelände erhalten am Abend dasselbe Licht. Liegt ein Tal im Schatten, werden auch seine Fassaden blau. Wolken leuchten nur auf der Seite der tiefen Sonne warm, ihr Inneres mischt sich mit dem Blau des Himmels. Die Pistenoberfläche bleibt grau.

In Siedlungen beleuchten Strassenlampen graue Flächen des Luftbilds, die unteren Stockwerke und die Brücken. Die Lampen stehen in einem unregelmässigen Raster von etwa 27 Metern und nicht an vermessenen Standorten. Parkplätze und helle Plätze werden wie Strassen behandelt. Der Landescheinwerfer hellt den Belag auf, statt ihn mit Weiss zu überdecken.

Bei Regen sammelt sich das Wasser in flachen Mulden der Piste. Der Schatten des Flugzeugs wird unter geschlossener Wolkendecke sehr schwach. In den Pfützen spiegelt sich auf **Hoch** und **Ultra** auch das eigene Flugzeug. Das Spiegelbild wird mit der Höhe des Bauteils unschärfer und schwächer. Auf dem Vorfeld und in der Cockpitansicht fehlt es, andere Flugzeuge spiegeln sich nicht.

Winklige Häuser in der Ferne tragen ein Walmdach. Der Pistenbelag zeigt aus der Nähe Körnung, vergossene Risse und ausgebesserte Rechtecke. Das Gras neben der Piste übernimmt die Farbe des Luftbilds und wächst nur, wo dort Wiese zu sehen ist.

Ferne Laub- und Nadelbäume zeigen einzelne Äste, Lücken im Umriss und verschieden breite Kronen.

Auf **Hoch** kostet das über Zürich rund 0,7 ms GPU-Zeit mehr (Mediane 9,4 bis 10,3 ms statt 9,1 und 9,2 ms bei 1600 × 900, unter Fremdlast). Über dem Brienzersee war kein Unterschied messbar.

## Start und Mobilgeräte

Die Anzeige im Hauptmenü nennt den Fortschritt in Prozent. Sie setzt sich aus Grafik und Startgebiet zusammen, läuft nie zurück und zeigt 100 Prozent erst, wenn beides bereit ist. Die Shader werden parallel übersetzt. Lounge und Quaianlagen folgen im Hintergrund.

Auf Telefonen und Tablets ohne Maus gilt **Leistung** als Vorgabe, ebenso auf Rechnern mit integrierter Intel- oder Radeon-Grafik und ohne Grafikbeschleunigung. **Leistung** zeichnet weniger nahe Gebäudekacheln, lässt in der Ferne kleine Häuser weg und erneuert die Fluganzeigen seltener als das Bild. Die Bildfläche ist dort auf rund 0,9 Megapixel begrenzt. Gespeicherte Einstellungen haben Vorrang. Die Bedienung beschreibt [Touch-Steuerung](Touch-Steuerung.md). Die Messungen für Mobilgeräte stammen aus einer Emulation mit vierfach gebremster CPU, nicht von einem echten Telefon. Dort sank die Zeit bis zum fertigen Startgebiet in je einem Kaltstart von 34,7 auf 14,2 Sekunden. Ein Suchraster für Geländehöhen hob die Bildrate im Flug über Interlaken von rund 20 auf 56 Bilder pro Sekunde.

## Messung im Cockpit

Lokaler Kurztest in Microsoft Edge ohne sichtbares Fenster, **Ultra**, 1600 × 900 Pixel, 13 Uhr, Flughelfer an, Ton und HUD aus. Pro Flugzeug 2,1 Sekunden Warmlauf und anschliessend 4,6 Sekunden Messzeit. Die Bildrate ist der Mittelwert der Browserframes des gesamten Spiels. Das Testgelände aus `tests/route-fixture.js` verwendet ein vereinfachtes Höhenprofil ohne echte Luftbilder.

| Cockpit und Wetter              | Vorher in FPS | Neu in FPS | Neue mediane Bildzeit |
| ------------------------------- | ------------: | ---------: | --------------------: |
| A320 bei klarem Himmel          |         144,1 |      133,4 |                6,9 ms |
| ASK 21 B bei leichter Bewölkung |         144,0 |      143,6 |                6,9 ms |
| H125 im Regen                   |         135,9 |       93,8 |               10,6 ms |
| Cessna 172 unter Wolkentürmen   |         144,1 |       99,6 |                9,5 ms |

Die aufwendigen Wetterlagen kosten hier rund 31 Prozent Bildrate. Bei Rucklern empfiehlt sich zuerst **Hoch**. Die Messung auf einem einzelnen PC erlaubt keine Vorhersage für 4K, nachladende Kacheln oder dicht bebaute Stadtgebiete. Beim Tiefflug bleiben Übergänge in der Vegetation und an Kachelgrenzen gesondert zu prüfen.

## Prüfung wiederholen

Nach `npm.cmd ci` mit installiertem Edge führt `npm.cmd run detail-test` die lokalen Browserprüfungen für Gebirge, Bildverarbeitung, Bordnavigation und Verkehr aus. Nur für die zehn Grafikszenen dienen `node tests/camera-render.js --profile` und `node tests/camera-render.js --profile --ldr`. Der zweite Aufruf erzwingt den 8-Bit-Modus. Beide prüfen unter anderem den Wechsel zwischen Grafikstufen, die Spiegelungsebene, den Bildkontrast, die Wiederaufnahme der zeitlichen Filterung und WebGL-Fehler. Die aktuellen Aufnahmen liegen in `.playwright/optics-*.jpg`. Die obige FPS-Messung war ein separater Vergleichslauf.
