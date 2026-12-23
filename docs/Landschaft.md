# Trapanotto Flight Simulator – Landschaft

Die folgenden Bilder stammen direkt aus dem WebGL2-Renderer. Für jede Aufnahme bleiben Gelände, Kamera, Sonnenstand und Grundfarbe gleich. Links läuft der Stand `8cf80ce`, rechts die überarbeitete Landschaft. Das lokale Testprofil verwendet ein synthetisches Gebirgsmassiv und einfarbige Testflächen, damit die Materialwirkung sichtbar wird. Es lädt keine Luftbilder und keine externen Geodaten.

| Vorher | Nachher |
| --- | --- |
| ![Gebirge im Abendlicht](landschaft/massif-vorher.jpg) | ![Gesteinsschichten, Erosionsrinnen und Schneefelder](landschaft/massif-nachher.jpg) |
| ![Schneehang](landschaft/ice-vorher.jpg) | ![Farbige Firnspalten mit beleuchteten Kanten](landschaft/ice-nachher.jpg) |
| ![Wiese aus Augenhöhe](landschaft/alpine-vorher.jpg) | ![Grasbüschel und Blüten mit Kontaktschatten](landschaft/alpine-nachher.jpg) |
| ![Ufer auf einer ebenen Testfläche](landschaft/lake-vorher.jpg) | ![Kies, nasser Ufersaum und durchscheinender Seegrund](landschaft/lake-nachher.jpg) |
| ![Baumbestand auf 1740 Metern](landschaft/timber-vorher.jpg) | ![Verschiedene Kronenformen, Lärchen und Unterwuchs](landschaft/timber-nachher.jpg) |

## Was sich im Flug verändert

- **Gebirge** – Breite Erosionsrinnen und Gesteinsschichten strukturieren die Hänge aus der Entfernung. Im Tiefflug kommen kleinere Bruchflächen hinzu. Der Shader blendet sie abhängig von der Bodenfläche eines Pixels aus. Eisrisse folgen der Neigung und setzen nur auf hoch gelegenen, schneebedeckten Flächen ein.
- **Wald und Wiesen** – Die Höhe und der lokale Bestand beeinflussen Wuchsform und Farbe. Helle Wiesen in den Tallagen erhalten stellenweise Mähspuren. Wind bewegt das Gras. Das feinste Gras und die Steine liegen auf den Dreiecken des geladenen Geländes. Die zusätzliche Geometrie erscheint bei mittlerer Qualität bis 26 Meter und bei hoher Qualität bis 39 Meter ab Kachelstufe 15. Auf niedriger Qualität entfällt sie.
- **Äste und Laub** – Nahe Bäume bestehen aus gewölbten Zweigflächen. Ihre Textur (`foliage-atlas.js`) zeichnet die Engine beim Start selbst. Die Mipmaps erhalten die Deckung der Nadeln, damit Kronen in der Ferne nicht ausdünnen. Entfernte Bäume verwenden dieselbe Textur auf einer einfachen Hülle. Die Stufe Leistung zeichnet keine Bäume.
- **Seen** – Der bestehende Uferabstand erfasst ab Kachelstufe 14 zusätzlich die Landseite. Die feuchte Zone reagiert auf den Wellenschlag. Das zusätzliche Feld verwendet denselben Speicherkanal wie die Wassertiefe am Rand.

## Prüfung und Grenzen

```sh
node --test tests/landscape.test.js tests/ground-cover.test.js tests/reflections.test.js
node tests/landscape-render.js --profile
```

Der Browsertest erzeugt neun Ansichten unter `.playwright/plot-*.jpg`. Er prüft WebGL-Fehler und die Tonwertverteilung einer Bildzeile. Drei Ansichten wiederholen den Geländedurchlauf siebenmal bei 960 × 540 Pixeln und lesen jeweils eine Pixelzeile synchron zurück. Die Mediane eines lokalen Durchlaufs in Edge lagen bei 3,7 ms für die Wiese, 1,0 ms für den Geröllhang und 1,8 ms für das Massiv. Diese Werte schwanken mit der Systemlast und erfassen weder die vollständige Szene noch die Bildrate im Flug.

Die zusätzlichen Pflanzen, Gesteinsformen und Eisrisse sind prozedurale Darstellungsdetails. Das zugrunde liegende Höhenmodell, die Kollisionsflächen und die Positionsdaten der Bäume bleiben unverändert. Die Auswahl über Luftbildfarbe und Hangneigung kann im Einzelfall Vegetation oder Gestein falsch zuordnen. Der Test deckt aktuelle Luftbilder, bebaute Ufer und reale Kachelübergänge im Flug nur über die zugrunde liegenden Algorithmen ab. Ein Sichtvergleich mit gestreamten Daten steht noch aus.
