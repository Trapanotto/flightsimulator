# Trapanotto Flight Simulator

[Im Browser fliegen](https://trapanotto.github.io/flightsimulator/)

Ein Flugsimulator über den echten Schweizer Alpen. Er läuft ohne Installation auf Handy, Tablet und Computer, lädt in wenigen Sekunden und passt die Grafik an das Gerät an.

## Steuerung

| | Tastatur | Touch |
| --- | --- | --- |
| Neigen und Rollen | Pfeiltasten oder WASD | rechter Daumen |
| Schub | siehe Hinweis im Flug | Regler am linken Rand |
| Seitenruder | Q / E | automatisch |
| Bremse | Leertaste | Taste am Boden |
| Kamera | C | Kamerataste |
| Pause | Esc | Pausetaste |

Ein Gamepad wird automatisch erkannt.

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
| `scripts` | Vorberechnung der Höhendaten |

Das Format der Höhenkacheln steht in [FORMAT.md](src/world/FORMAT.md). Die Vorgängerversion liegt im Tag `v1-final`; der Ordner `docs` und `ENTWICKLUNGSPLAN.md` beziehen sich auf sie.

## Daten

Luftbilder und Gebäudegrundrisse: © swisstopo. Höhen: Copernicus DEM GLO-30, © DLR e.V. 2010–2014 und © Airbus Defence and Space GmbH 2014–2018, bereitgestellt unter COPERNICUS durch die Europäische Union und die ESA. Seeflächen: BAFU. Pisten: OurAirports (gemeinfrei). Nur zum Spielen, nicht für die Navigation.
