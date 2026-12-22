# Die Zürcher Altstadt aus der Luft

## Vom Fluss bis an die Fenster in 0.10

Beim Flug über der Limmat auf die Häuser an der Münsterbrücke achten. Die Quartiere in Zürich, Bern, Luzern, Genf, Basel, Lausanne, Sion und St. Gallen haben eigene Zonen für Altstadtfassaden. Bern hat zusätzlich eine Palette aus Sandsteintönen. Diese räumlichen Grenzen sind für das Spiel gezeichnet. Über die tatsächliche Nutzung eines Gebäudes sagen sie nichts aus. Die gemessene äussere Geometrie stammt weiterhin aus den Daten des Bundes.

| Blick vom Fluss | Bisherige Materialwahl | Neue Fassade |
| --- | --- | --- |
| Nachmittag | [![Bisherige Bürofenster](Limmat-Fassade-alt.webp)](Limmat-Fassade-alt.webp) | [![Fensterläden mit Beschlägen, gegliederter Putz und Gesimse](Limmat-Fassade.webp)](Limmat-Fassade.webp) |
| Abend | [![Frühere Lichtflächen](Limmat-Licht-alt.webp)](Limmat-Licht-alt.webp) | [![Räume und unterschiedlich helle Lampen](Limmat-Licht.webp)](Limmat-Licht.webp) |

Der Blick durch ein Fenster trifft je nach Winkel die Seitenwand, die Rückwand, den Fussboden oder die Decke eines vereinfachten Raums. Tische, Pendelleuchten und Bildschirme liegen davor. Vorhänge und Sprossen bleiben am Fenster. Der Effekt blendet zwischen 95 und 265 m Entfernung aus. Hinter diesen Fenstern liegen keine begehbaren Wohnungen. Bei Nacht leuchten die [einzelnen Zimmer](Limmat-Fenster.webp) unterschiedlich stark.

An den beiden Ufern stehen Laternen und Bänke. Passanten folgen vier geneigten Abschnitten. Die Steinbegrenzung und der Bodenbelag greifen die Höhe der Ufermauer auf. Eine [Ansicht auf dem Kai](Limmat-Kai.webp) und [Laternen am Abend](Limmat-Laternen.webp) zeigen auch die Grenzen. Die Anschlüsse an einzelne Hauswände und die Beleuchtung des Bodens bleiben vereinfacht.

![Fussgänger an der Münsterbrücke und am Ufer](Limmat-Promenade.webp)

### Verspätete Gebäude im Test

Während neue Häuser in Kameranähe sichtbar werden, aktualisiert die Engine den nahen Schatten und den Spiegelinhalt häufiger. Ein nahes Haus erhält bis zu 2,15 Sekunden zum Einblenden. Am äusseren Rand bleiben es 1,38 Sekunden. Pro Bild steigt der Einblendwert in der Nähe um höchstens 4,1 Prozentpunkte. Die einzelnen Fassaden werden weiterhin zeitlich versetzt sichtbar.

Für die folgende Messung nutzte Edge einen festen Blick aus 495 m Höhe bei 1’480 × 900 Pixeln und Grafikstufe Hoch. Der Test verzögerte die Zustellung bereits dekodierter Gebäudepakete um 95 bis 535 Millisekunden. Quelle war der örtliche Testcache mit Schweizer Gebäude- und Geländedaten. Die Luftbilder und ein Teil der Stadtdaten waren darin nicht mehr verfügbar. Darum fehlen in den Aufnahmen Strassen und Quartiere. Zwischen den Läufen variierten die Zahl der empfangenen Pakete und der Zeitpunkt der Zustellung.

| Messgrösse | [Feste Einblenddauer und bisherige Aktualisierung](Altstadt-Referenz.json) | [Angepasste Einblenddauer und Aktualisierung](Altstadt-Verlauf.json) |
| --- | ---: | ---: |
| Geprüfte nahe Pakete | 83 | 85 |
| Bilder während der Übergänge | 884 | 930 |
| Grösster Einblendschritt je Bild | 1,62 Prozentpunkte | 1,04 Prozentpunkte |
| Grösste Änderung zwischen zwei Schattenaktualisierungen | 27,85 Prozentpunkte | 8,64 Prozentpunkte |
| Grösste Änderung zwischen zwei Spiegelaktualisierungen | 13,61 Prozentpunkte | 7,08 Prozentpunkte |
| Median des Bildabstands | 7,8 ms | 7,7 ms |
| 95. Perzentil des Bildabstands | 8,7 ms | 8,8 ms |

Die Werte messen die Deckkraft der Gebäudepakete zu den jeweiligen Aktualisierungszeitpunkten. Sie können weder die Helligkeitsänderung eines einzelnen Pixels noch die Leistung auf anderen Rechnern belegen. Die Bildzeit umfasst das gesamte Bild. Die Spalten in `frames` enthalten Zeit, Bildabstand, Paketanzahl, aktive Übergänge, drei Änderungen der Deckkraft in Zehntausendsteln und zwei Aktualisierungsmerkmale für Schatten und Spiegelung.

Der Test `tests/quarters.js` setzt das zuvor befüllte Testprofil sowie `$env:CACHE_ONLY='1'` voraus. Die Variante `--before` setzt die Einblendzeit und Aktualisierungsintervalle des Vergleichslaufs zurück. Alle Netzwerkverbindungen ausser zum lokalen Testserver sind gesperrt.

## Frühere Aufnahmen mit vollständigerem Kartenmaterial

Im Menü **Fluggebiet → Limmat · Altstadt & Turmuhren** wählen, die Startposition «In der Luft» beibehalten und starten. Die [Aussenansicht im normalen Flug](Limmat-Flug.webp) mit **C** zweimal wechseln und mit **H** die Anzeigen ausblenden. Auf **Hoch** und **Ultra** sind die Spiegelungen der Türme von der Blickrichtung abhängig. Für eine zweite Runde in der Pause die Tageszeit ändern.

| Vor dem Umbau | Version 0.7 |
| --- | --- |
| [![Blick auf die Limmat vor dem Umbau](Limmat-Vorher.webp)](Limmat-Vorher.webp) | [![Münsterbrücke, Fraumünster, St. Peter und Grossmünster](Limmat.webp)](Limmat.webp) |

Die beiden Aufnahmen stammen aus der Anwendung mit gestreamten Geodaten. Die Kameraposition und Blickrichtung sind festgelegt. Wolken, Verkehr, Beladung des Zwischenspeichers und Zeitpunkt der Aufnahme können abweichen.

## Unterwegs auf der Quaibrücke

![Zwei Trams auf der Quaibrücke mit Blick zur Münsterbrücke](Tram.webp)

Auf der [Fahrbahn](Gleise.webp) verkehren zwei dreiteilige Trams. Die Neigung der Wagen folgt den Höhen unter den beiden Drehgestellen. Über den Gleisen verlaufen Fahrdraht, Tragseil und Hänger. Auf den [Gehwegen beider Brücken](Brueckenweg.webp) laufen Fussgänger in beide Richtungen. Bei [Dunkelheit](Tram-Nacht.webp) nimmt ihre Zahl ab. Die zehn [Stege](Stege.webp) und ihre Boote sind an die Wasserhöhe gebunden. Die Boote bewegen sich leicht in den Wellen.

Der Schalter **Strassenverkehr** steuert auch die Trams. **Schiffsverkehr** blendet die Boote aus, die Stege bleiben stehen. Die Streckenenden, Liniennummern, Haltestellenschilder und Liegeplätze sind für den Überflug angenähert. Die Trams folgen keinem Fahrplan. An den Übergängen zum Luftbild können Schienen und Stege noch abrupt enden. Bewegte Figuren und Fahrzeuge sind von der Hindernisprüfung ausgenommen.

[Übersicht aus dem Flug](Limmat-08.webp) · [Unter der Münsterbrücke](Bruecke-08.webp)

## Vier Kirchtürme

Die Grundformen stammen aus swissBUILDINGS3D. Der Simulator erkennt die Baukörper anhand von Lage und Höhe und ersetzt dort die zufälligen Dachaufbauten und Bürofenster durch eigene Materialien. Gewölbte Öffnungen, Steinlagen, Dachflächen und Zifferblätter sind auf die Türme abgestimmt. Die Zeiger folgen der eingestellten Ortszeit im Spiel.

Für [St. Peter](St-Peter.webp) liegt dem Zifferblatt der von der [Stadt Zürich dokumentierte Durchmesser von 8,64 m](https://www.stadt-zuerich.ch/content/dam/web/de/bildung/volksschule/unterricht/gang-dur-zueri/zuerich-waechst-frueher-heute-morgen/d.4.3.-informationen-st.-petersturm-lp.pdf#page=1) zugrunde. Der Minutenzeiger reicht im Modell 4 m vom Zentrum nach aussen. Beim [Fraumünster](Fraumuenster.webp) dienten die [dunkle Uhr mit goldenen Zeichen und das grüne Dach](https://www.worldhistory.org/image/9739/fraumunsters-tower-in-zurich/) als Farbreferenz. Das [Grossmünster](Grossmuenster.webp) hat zwei getrennte Turmachsen. Die Predigerkirche hat einen dunklen Turmhelm. Ornamente, Fenster und Uhren sind eigene grafische Interpretationen. Bei künftig veränderten Gebäudekacheln muss die Zuordnung erneut geprüft werden.

## Vom Zürichsee in die Stadt

![Münsterbrücke und St. Peter](Muensterbruecke.webp)

Die Seenmaske wurde im Geländelader durch zwei von Hand nachgezeichnete Abschnitte der Limmat bis zur Rudolf-Brun-Brücke ergänzt. Sie nutzen den Wasserstand und die Spiegelkamera des Zürichsees. Die Schifffahrt behält ihre eigene Maske, damit grosse Seeschiffe der zusätzlichen Fläche fernbleiben. Die steilen Uferabschnitte erhalten Steinmauern und Poller. Der Fluss hat kein eigenes Strömungsmodell. Die Wasseroberfläche endet an der Rathausbrücke und setzt dahinter wieder ein.

Die [Quaibrücke](Quaibruecke.webp) trägt zwei Fahrtrichtungen, Schienen, Leuchten und Geländer. Die Fahrbahn folgt dem Brückenprofil. Die [Münsterbrücke bei Dämmerung](Muensterbruecke-Nacht.webp) hat vier Bögen und beleuchtete Laternen. Die Geometrie der beiden Brücken wird auch für Schatten, Reflexionen und [Hindernisse](Hindernisse.md) verwendet. Die Masse und Konstruktionen sind für das Spiel angenähert. Stellenweise bleiben Geländekanten, flache Uferabschnitte und Unschärfen des Luftbilds sichtbar. Weitere Brücken der Schweiz nutzen weiterhin überwiegend das Luftbild.

## Wie stark springen die Fassaden im Anflug?

Seit 0.8 zeichnet die Engine zuerst die bereits sichtbaren Gebäude, Personen und Bäume. Sie blendet die eintreffenden Kacheln von hinten nach vorn ein. Innerhalb einer Kachel beginnt die Verdeckung für die gesamte Geometrie gleichzeitig. Die einzelnen Fassaden behalten ihren eigenen zeitlichen Farbverlauf. Damit kann eine noch fast unsichtbare Vorderwand das Haus dahinter seltener schlagartig ausblenden.

Der [Testflug](../tests/skyline.js) führt mit einer virtuellen Geschwindigkeit von 90 m/s auf 469 m Höhe über die Zürcher Altstadt. Der Vergleich läuft in Edge auf Hoch mit 800 × 480 Pixeln. Der Browser lädt die Geodaten mit 52 ms eingestellter Latenz und höchstens 4,5 MB/s. Vor den weiteren Durchläufen schwenkt die Kamera um 180° und wieder zurück.

In jedem Durchlauf blenden 42 bereits übertragene Gebäudekacheln erneut ein. Sie beginnen gleichzeitig oder um bis zu 0,69 s versetzt. Für jede Kameraposition stellt der Test dasselbe Farb- und Tiefenbild des Geländes wieder her. Dann vergleicht er pro Verfahren zwei aufeinanderfolgende Einblendschritte aus derselben Sicht. Ein Sprung zählt bei einer Änderung um mehr als 24 von 255 Stufen in mindestens einem Farbkanal.

| Tageszeit und Start | Kamerapositionen | Höchstzahl springender Pixel je Bild vorher → jetzt | Grösste Änderung eines Farbkanals vorher → jetzt |
| --- | ---: | ---: | ---: |
| 15.12 Uhr, gleichzeitig | 56 | 2’471 → 0 | 202 → 24 |
| 21.36 Uhr, gleichzeitig | 56 | 1’322 → 18 | 250 → 26 |
| 15.12 Uhr, versetzt | 84 | 2’767 → 4 | 214 → 39 |
| 21.36 Uhr, versetzt | 84 | 1’582 → 2 | 250 → 59 |

Die [Einzelmessungen](Fassadenwechsel.json) erfassen die Stadtdarstellung vor den nachfolgenden Licht-, Reflexions- und Verkehrseffekten. Kleine Farbänderungen bleiben beabsichtigt. Beim ersten Laden über ein langsames Netz können weiterhin ganze Quartiere fehlen. Die vier Renderdurchgänge pro Kameraposition eignen sich nicht zur Messung der Bildrate.

## Vergleich der vereinfachten Dächer aus Version 0.7

Die Engine erfasst die Dachabdeckung der Detailmodelle etwa alle 90 Millisekunden. Die einfacheren Gebäude blenden jetzt zwischen der vorigen und der neuen Abdeckung über. Beide Werte belegen zusammen die schon vorhandene Textur.

Der [Vergleichstest](../tests/roof-transition.js) rendert beide Varianten im selben WebGL2-Kontext. Pro Ort werden 98 Bildpaare aus fester Sicht mit 640 × 336 Pixeln berechnet. Die geladenen Detailkacheln blenden als Belastungsprobe gleichzeitig ein. Gemessen wird ausschliesslich die Ebene der vereinfachten Gebäude. Ein Sprung zählt, sobald sich ein Farbkanal eines Pixels zwischen zwei Bildern um mehr als 15 von 255 Stufen ändert.

| Ort | Detailkacheln | Höchstzahl springender Pixel pro Bild vorher | Mit Übergang | Grösster einzelner Farbsprung vorher → jetzt |
| --- | ---: | ---: | ---: | ---: |
| Zürich, 14 Uhr, Hoch | 165 | 80’659 | 6’606 | 141 → 143 |
| Bern, 21 Uhr, Hoch | 180 | 23’054 | 2’442 | 178 → 179 |
| Samedan, 16.15 Uhr, Ultra | 87 | 54’705 | 1’198 | 177 → 180 |

Die Übergänge verteilen sich damit auf mehr Bilder. Die Zahl gleichzeitig stark wechselnder Pixel sank in dieser Messung um 89 bis 98 Prozent. Die Zahl kleiner Änderungen stieg, die stärkste Änderung eines einzelnen Pixels nahm leicht zu. An Überdeckungen können einzelne Kanten weiterhin springen. Die Messung erfasst weder Netzlatenz noch die gesamte Szene im bewegten Flug.

[Messdaten](Dachwechsel.json) · [Zwölf Anflüge mit unterschiedlichen Netzbedingungen](Stadtflug.md) · [Spiegelungen auf Seen](Spiegelungen.md)

Die Befehle `npm.cmd run landmark-test` und `npm.cmd run roof-test` erzeugen 14 Ansichten und den Bildvergleich der vereinfachten Dächer in Edge. `npm.cmd run skyline-test` misst die nahen Fassaden im Anflug. `node --test tests/limmat.test.js tests/old-town.test.js tests/quays.test.js` prüft unter anderem die Koordinaten beim Wechsel des Fluggebiets, den Verlauf der Strasse und die Durchgänge in allen neun Bögen.
