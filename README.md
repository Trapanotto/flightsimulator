# Flugsim Schweiz

Flugsimulator über der Schweiz im Browser, mit eigener WebGL2-Engine (TypeScript + Vite) und gestreamten Geodaten von swisstopo.

**Spielen:** https://trapanotto.github.io/flightsimulator/

Benötigt einen aktuellen Desktop-Browser mit WebGL2. Flugzeuge: Pilatus PC-21, Cessna 172, Cessna 172 Amphibium, F/A-18C, Airbus A320.

## Entwicklung

```
npm install
npm run dev      # http://localhost:5173/
npm test
npm run build
```

## Daten und Quellen

- Gelände, Luftbilder, Gebäude, Vektordaten: © [swisstopo](https://www.swisstopo.admin.ch) (zur Laufzeit geladen, nicht im Repository)
- Seeumrisse für die Wasserstartpunkte: © [OpenStreetMap](https://www.openstreetmap.org/copyright)-Mitwirkende (ODbL)
- Flugplatzdaten: [OurAirports](https://ourairports.com/data/) (gemeinfrei), nicht AIP-geprüft

Nur zur Unterhaltung. Nicht für die reale Navigation oder Flugvorbereitung geeignet.
