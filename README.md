# Trapanotto Flight Simulator

[Im Browser fliegen](https://trapanotto.github.io/flightsimulator/)

Ein Flugsimulator über den echten Schweizer Alpen. Er läuft ohne Installation auf Handy, Tablet und Computer, lädt in wenigen Sekunden und passt die Grafik an das Gerät an.

## Steuerung

| | Tastatur | Touch |
| --- | --- | --- |
| Neigen und Rollen | Pfeiltasten oder WASD | rechter Daumen |
| Schub | + / −, Bild auf / ab oder Umschalt / Y | linker Daumen, auf und ab wischen |
| Seitenruder | Q / E | – |
| Bremse | Leertaste oder B | Taste «Bremse», erscheint am Boden |
| Klappen | F | – |
| Fahrwerk | automatisch, G schaltet um | automatisch |
| Kamera | C, umsehen mit gedrückter Maustaste | Kamerataste |
| Neustart | R | Pause, dann «Neustart» |
| Pause | Esc oder P | Pausetaste |
| Anzeige aus | H | – |
| Ton | M | Einstellungen |

Nach hinten ziehen hebt die Nase: Pfeil ab oder Daumen nach unten. Das lässt sich in den Einstellungen umkehren, ebenso die Steuerhand; auf dem Handy kann auch die Neigung lenken.

Ein Gamepad wird automatisch erkannt: linker Stick lenkt, Schultertasten geben Seitenruder, Trigger Schub, A bremst, B Klappen, X Fahrwerk, Y Kamera, Menü pausiert. In Menüs bestätigt A, das Steuerkreuz wechselt den Ort.

## Entwicklung

Node.js ab Version 24.

```bash
npm ci
npm start
```

`npm test` prüft Flugphysik, Höhendaten und Hilfsfunktionen. `npm run build && npm run smoke` startet den fertigen Build im Browser. Jeder Push auf `main` wird nach bestandener Prüfung auf GitHub Pages veröffentlicht.

| Ordner | Inhalt |
| --- | --- |
| `src/core` | Schnittstellen, Koordinaten, Mathematik, Grafikstufen |
| `src/render` | WebGL2, Himmel, Wolken, Nachbearbeitung, dynamische Auflösung |
| `src/world` | Gelände, Wasser, Pisten, Gebäude, Bäume |
| `src/aircraft` | Flugzeugdaten und prozedurale Modelle |
| `src/flight` | Flugphysik, Eingabe, Kameras, Ringkurs |
| `src/ui`, `src/audio` | Oberfläche und synthetischer Klang |
| `scripts` | Vorberechnung der Höhendaten und Ringkurse |

Das Format der Höhenkacheln steht in [FORMAT.md](src/world/FORMAT.md). Die Vorgängerversion liegt im Tag `v1-final`; der Ordner `docs` und `ENTWICKLUNGSPLAN.md` beziehen sich auf sie.

## Daten

Luftbilder und Gebäudegrundrisse: © swisstopo. Höhen: Copernicus DEM GLO-30, © DLR e.V. 2010–2014 und © Airbus Defence and Space GmbH 2014–2018, bereitgestellt unter COPERNICUS durch die Europäische Union und die ESA. Seeflächen: BAFU. Pisten: OurAirports (gemeinfrei). Nur zum Spielen, nicht für die Navigation.
