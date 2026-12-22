# Regen auf der Cockpitscheibe · 0.10

Wähle im Hangar einen **Airbus A320-200**, eine **Beechcraft King Air 360** oder einen **Airbus H125**. Starte auf der Piste, wechsle mit **C** zum Pilotensitz und wähle Regen oder Gewitter. Bei der Alpenfront hängt der Niederschlag vom Standort ab.

**F9** schaltet von Automatik über Aus, Intervall, Langsam und Schnell zurück zur Automatik. Auf Tastaturen mit Medienbelegung kann **Fn + F9** nötig sein.

| Stellung | Verhalten im Spiel |
| --- | --- |
| Automatik | Wählt je nach Regenstärke eine Pause, einen Intervallbetrieb oder einen der beiden Dauerläufe. |
| Aus | Beendet den aktuellen Wischzyklus und parkt das Blatt am unteren Rand. |
| Intervall | Nach einem Hin- und Rücklauf wartet der Wischer rund 2,7 Sekunden. |
| Langsam | Ein Hin- und Rücklauf dauert rund 1,7 Sekunden. |
| Schnell | Ein Hin- und Rücklauf dauert rund 1,2 Sekunden. |

Der Wischer benötigt den eingeschalteten Hauptschalter. Fällt der Strom aus, bleibt er stehen. Die Tropfen sammeln sich weiter. Ein neuer Flug startet in Automatik. Auch die sechs anderen Muster zeigen Regen auf Glas. Sie haben im Spiel keinen Wischer.

## Vom ersten Tropfen bis zum Rücklauf

Alle Bilder stammen aus dem isolierten WebGL2-Test mit vereinfachtem Gelände, neutralen Testtexturen und simuliertem Wetter. Der Test zeichnet das Cockpit, die Piste, die Beleuchtung und die Effekte mit der Spiel-Engine. Er gibt die Sicht und die Bewegung für den Vergleich vor.

| Vor dem Wischen | Beim ersten Hub |
| --- | --- |
| ![A320 mit Regentropfen, Wischer ausgeschaltet](Scheibe-Regen.webp) | ![Wischblatt und teilweise gesäuberte Scheibe](Scheibe-Hub.webp) |
| **Am Wendepunkt** | **Nach dem Rücklauf** |
| ![Wasser bleibt ausserhalb des Wischbereichs stehen](Scheibe-Frei.webp) | ![Wischblatt wieder geparkt, neue Tropfen sammeln sich](Scheibe-Nachlauf.webp) |

Beim A320 sank die Zahl der grösseren Tropfen im mittleren Frontbereich vom ersten bis zum dritten Bild von 934 auf 505. Nach dem Rücklauf lagen trotz anhaltendem Regen erst 540 Tropfen im Messbereich. Darin enthalten sind die Randbereiche neben dem Wischbogen. Die Zählung erfasst die einzeln simulierten Tropfen. Der feine Sprühfilm wird zusätzlich per Shader erzeugt.

## Fahrtwind und Licht

![TBM 960 mit nach oben auslaufenden Tropfen im Testanflug](Scheibe-Fahrtwind.webp)

Bei der stehenden Maschine lief das Wasser im Mittel mit rund 2 cm/s nach unten. Im vorgegebenen Testanflug mit 123 m/s bewegten sich die grösseren Tropfen im Mittel mit rund 11 cm/s nach oben. Diese spezielle Geschwindigkeit dient dem Grafiktest. Diese gemessenen Werte beschreiben das Modell im Spiel.

Bei Nacht streut der Wasserfilm helle Lichtpunkte der Piste. Im Lichtkegel vor dem Flugzeug werden die fallenden Tropfen sichtbar. Die folgenden Aufnahmen zeigen denselben Zeitpunkt und denselben Wischerwinkel.

| Landescheinwerfer ein | Landescheinwerfer aus |
| --- | --- |
| ![A320 im Regen mit beleuchteten Tropfen](Scheibe-Nacht.webp) | ![Gleiche Perspektive ohne Landescheinwerfer](Scheibe-Ohne-Licht.webp) |

Weitere Ansichten zeigen den [H125 in der Alpenfront](Scheibe-H125.webp), die [King Air in der Dämmerung](Scheibe-KingAir.webp), die [Cessna 172](Scheibe-Skyhawk.webp) und die [seitliche Sicht nach einer Kopfbewegung](Scheibe-Seite.webp).

## Umsetzung und Grenzen

- [Tropfen und Wischer](../src/glass-water.js) behalten ihre Position auf der geneigten Scheibe. Fluglage, Westwind, Geschwindigkeit, Grösse und Haftzeit beeinflussen den Ablauf. Nahe Tropfen können sich innerhalb einer Rasterzelle vereinigen. Bis zu 5 120 grössere Tropfen werden einzeln verfolgt.
- [Die Glasdarstellung](../src/windshield.js) liest das bereits gerenderte Bild für Lichtbrechung und Glanz. Sie zeichnet den feinen Film, die grösseren Tropfen und den Wischer vor dem Instrumentenbrett. Die Ausrichtung folgt dem Sitz und der Kopfbewegung. Die letzten Wischkontakte werden in 192 Winkelabschnitten gespeichert. So verblasst die Wischspur von selbst.
- [Räumlicher Regen](../src/weather-rain.js) nutzt auf Hoch und Ultra die Tiefe der Landschaft, die Bewegung der Kamera, Windböen und das Landelicht. Auf der niedrigsten Stufe bleiben vereinfachte Regenstriche vor der Maschine erhalten. Der Regen auf der Scheibe läuft auf allen drei Stufen.
- Die Cockpitansicht verwendet drei angenäherte Scheibenprofile und ein Wischblatt auf der Pilotenseite. In der Aussenansicht und beim Rundgang wird das Blatt nicht dargestellt. Lichtbrechung und Streuung greifen nur auf sichtbare Bildinhalte zu. Es gibt keine Vereisung, keinen Flüssigkeitssolver und keine exakte Nachbildung der typenspezifischen Wischeranlagen.

## Prüfung

```powershell
node --test tests/windshield.test.js
node tests/windshield.js --profile
```

Der [Browser-Test](../tests/windshield.js) startet ausschliesslich mit `--profile`. Der Testserver auf `127.0.0.1:4663` bindet [lokale Testdaten](../tests/route-fixture.js) in den Weltzugriff ein. Ein temporäres Edge-Profil sperrt ausgehende Verbindungen über Proxy, DNS-Regeln und eine auf den Testserver begrenzte Browserroute. Im Testlauf gab es keine externe Browseranfrage und keinen WebGL-Fehler.

Die [zehn Modultests](../tests/windshield.test.js) prüfen unter anderem die Stromversorgung, den Wischweg, den verbleibenden Wasserfilm, das Zusammenfliessen und die Ablaufrichtung. Im Browser wurden alle neun Muster und drei Qualitätsstufen über verschiedene Szenen geprüft. [Messdaten und Zustände der Vergleichsbilder](Scheibe-Messungen.json) liegen als JSON vor.

| Aufwand für Regen und Scheibe im TBM-Testanflug | Median | 95. Perzentil |
| --- | ---: | ---: |
| CPU einschließlich WebGL-Aufrufen | 0,40 ms | 0,70 ms |
| GPU über `EXT_disjoint_timer_query_webgl2` | 0,098 ms | 0,108 ms |

Für diese Einzelmessung liefen 84 Bilder in Edge mit 1 600 × 900 Pixeln auf Hoch. Erfasst wurde `sky.overlay` mit räumlichem Regen und nasser Scheibe im TBM-Cockpit. Das Flugzeug hat im Spiel keinen Wischer. Die Zeiten beziehen sich auf diesen Durchlauf und enthalten weder die Berechnung der Wolken noch den übrigen Bildaufbau.
