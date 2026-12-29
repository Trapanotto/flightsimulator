# Die neun Flugzeuge in Trapanotto Flight Simulator

## Lackierungen

So sehen die neun spielbaren Modelle bei identischer Beleuchtung im WebGL2-Test aus. Der kleine Schriftzug **Trapanotto Flight Simulator** steht beidseitig hinter den Fenstern oder der Cockpithaube. Auf den Tragflächen bleiben die Kennzeichen und die Schweizerkreuze. Zur Kontrolle der anderen Seite und der Oberseiten erzeugt `npm.cmd run livery-test` weitere Ansichten im Ordner `.playwright`.

Mit `npm.cmd run livery-test -- --previews` rendert die Engine zusätzlich alle neun transparenten Vorschaubilder neu und speichert sie als WebP in `public/fleet`. Dadurch benötigt die Auswahl beim Spielen keine eigene 3D-Szene.

| Daher TBM 960 | Cessna 172 Skyhawk | Cessna Citation CJ4 Gen3 |
| --- | --- | --- |
| ![HB-FLX](Lack-falcon.webp)<br>Karminrot und Perlmutt | ![HB-LUX](Lack-sport.webp)<br>Kobaltblau und Weiss | ![HB-MER](Lack-jet.webp)<br>Saphirblau und Gold |

| Airbus H125 | Schleicher ASK 21 B | Airbus A320-200 |
| --- | --- | --- |
| ![HB-SAR](Lack-heli.webp)<br>Safrangelb und Graphit | ![HB-3108](Lack-sail.webp)<br>Türkis und Weiss | ![HB-ALP](Lack-liner.webp)<br>Petrol und Mint |

| Beechcraft King Air 360 | Aviat Pitts S-2C | EXTRA 330LX |
| --- | --- | --- |
| ![HB-CPR](Lack-twin.webp)<br>Flaschengrün und Gold | ![HB-IBX](Lack-bi.webp)<br>Orange und Cremeweiss | ![HB-XRA](Lack-extra.webp)<br>Violett und Magenta |

[Auswahl im Spiel](Trapanotto-Auswahl.webp) · [Frontscheibe der TBM 960](Trapanotto-Frontscheibe.webp) · [Flug mit Minimap](Trapanotto-Minimap.webp)

## Flugzeugtypen

Die Auswahl orientiert sich an realen zivilen Mustern. Die Links führen zu den verwendeten technischen Referenzen. Länge und Spannweite sind die Bezugsmasse der Modelle in Metern. Beim H125 sind es Rumpflänge und Rotordurchmesser. Die Werte beziehen sich auf die Vorbilder. Überstände und Anbauteile der spielinternen Geometrie können abweichen.

| Muster und Datenquelle | Länge | Spannweite | Umsetzung im Spiel |
| --- | ---: | ---: | --- |
| [Daher TBM 960](https://www.tbm.aero/page/tbm960) | 10,74 | 12,83 | Tiefliegende Tragflächen, fünfflügeliger Propeller, Einziehfahrwerk, geteilte Frontscheibe und vier seitliche Fenster pro Seite |
| [Cessna 172 Skyhawk](https://cessna.txtav.com/en/piston/cessna-skyhawk) | 8,30 | 11,00 | Hochdecker mit Flügelstreben, Zweiblattpropeller und festem Dreibeinfahrwerk, [analoges Instrumentenbrett](Skyhawk.md) |
| [Cessna Citation CJ4 Gen3](https://cessna.txtav.com/en/citation/cj4-gen3) | 16,26 | 15,77 | Zwei getrennt startbare Hecktriebwerke, T-Leitwerk und [eigenes Cockpit](Citation.md) |
| [Airbus H125](https://www.airbus.com/en/products-services/helicopters/civil-helicopters/h125/h125-technical-information) | 10,93 | 10,69 | Dreiblattrotor, Heckausleger und Kufen. Separates Modell für Rotorleistung und Schwebeflug |
| [Schleicher ASK 21 B](https://www.alexander-schleicher.de/en/flugzeuge/ask-21-b/) | 8,35 | 17,00 | Grosse Streckung, T-Leitwerk und festes Rad. Start im Flug oder Anflug |
| [Airbus A320-200](https://www.aircraft.airbus.com/en/aircraft/a320-family/a320ceo) | 37,57 | 35,80 | Variante mit Sharklets, zwei Triebwerken unter den Flügeln und einer frei gewählten Kabine mit 30 Reihen à sechs Sitzen |
| [Beechcraft King Air 360](https://beechcraft.txtav.com/en/king-air-360) | 14,20 | 17,65 | Zwei Turboprops, je vier Propellerblätter, Einziehfahrwerk und T-Leitwerk |
| [Aviat Pitts S-2C](https://www.aopa.org/go-fly/aircraft-and-ownership/aircraft-fact-sheets/aviat-pitts-s2c) | 5,41 | 6,10 | Doppeldecker mit Streben, Verspannung und Spornrad |
| [EXTRA 330LX](https://extraaircraft.com/330lx/) | 6,90 | 8,00 | Kunstflugzeug mit Tandemhaube, Dreiblattpropeller, Spornrad und hoher Rollrate |

## Wie die Modelle entstehen

Die Engine baut Rumpfquerschnitte, Flügelprofile, Klappen, Leitwerke, Fenster, Fahrwerk und Triebwerke aus eigenen WebGL-Geometrien auf. Lackierungen und Kennzeichen sind für das Spiel gewählt. Die Schweizer Markierungen geben keine reale Registrierung oder Betreiberschaft wieder.

Die TBM hat eine eigene dreiteilige Anzeigetafel und Mittelkonsole. Die [Cessna 172](Skyhawk.md) hat einen eigenen Pilotensitz mit analogem Instrumentenbrett, Anlasser, Generator, Zughebeln und von der Versorgung abhängigen Instrumenten. Die [Citation CJ4](Citation.md) bietet drei Bildschirme, unabhängige Starter und Generatoren, eine eigene Mittelkonsole und [getrennten Klang für beide Seiten](cj4-start.mp3). Die sechs weiteren Flugzeuge nutzen Varianten des gemeinsamen Glascockpits. Schalter, Anlassvorgang, Treibstoffvorrat, Fahrwerk und Klappen hängen vom Flugzeug ab. Die Kabinen sind eigenständige Innenräume. Gerade bei kleinen Maschinen ist der Bewegungsraum für die freie Kamera vereinfacht. Die Sitzpositionen sind keine Masszeichnung. Die Flugmodelle verwenden abgestimmte Spielwerte für Auftrieb, Widerstand und Steuerwirkung. Es fehlen typgenaue Instrumente, vollständige Bordsysteme, vermessene Steuerkräfte und eine Validierung anhand von Flugversuchen.

## Daher TBM 960

Der [Hersteller](https://www.tbm.aero/page/tbm960) beschreibt die Einhebelbedienung und den elektronisch geregelten Fünfblattpropeller mit maximal 1’925 U/min. Diese Merkmale dienen im Spiel als Vorbild. Die Instrumentengrafik, die Hebelkennlinie, das Bordnetz und die Schalterlogik sind eigene Entwürfe. Flugleistungen, Temperaturen und Systemgrenzen sind für das Spiel angenähert.

![Mittleres Triebwerksdisplay, Fluglage und Schalter](TBM-Antrieb.webp)

In der Instrumentenansicht mit **V** schaltet ein Klick unter dem mittleren Bildschirm zwischen fünf Seiten um.

| Seite | Funktionen im Spiel |
| --- | --- |
| MAP | Karte, Weg zum nächsten Ziel und kompakte Triebwerksanzeige |
| ENGINE | Leistung, Propellerdrehzahl, Temperatur, Tankinhalt, Verbrauch, Hebelstellung und rechnerische Restflugzeit bei gleichbleibender Leistung |
| AIR | Kabinenhöhe, Differenzdruck, Zielplatzhöhe, Aussentemperatur, Zapfluft (`BLEED`) und Kabinentemperatur |
| ELEC | Stromversorgung, Batteriespannung, Ladung und Stromfluss. Auf GEN klicken, um zwischen Generatorautomatik und Batteriebetrieb zu wechseln. |
| CHECK | Aktive Checkliste mit den noch offenen Schritten |

![Batteriebetrieb bei abgeschaltetem Generator](TBM-Bordnetz.webp)

Mit **Umschalt + V** zur Mittelkonsole blicken und den Griff mit gedrückter linker Maustaste nach vorn oder zurück ziehen. **V** kehrt zur Instrumententafel zurück. Die Propellerdrehzahl folgt dem Hebel verzögert. Die Bewegung der Luftschraube, die Anzeige und der Motorklang verwenden dieselbe Drehzahl.

![Leistungshebel und Steuerhörner](TBM-Mittelkonsole.webp)

## Zum Ausprobieren

* **EXTRA 330LX über Interlaken** für Rollen, Rückenflug und Loopings. Mit L lässt sich die Stabilisierung abschalten.
* **A320-200 auf der Piste in Zürich** für den Kabinengang mit I. Im Stand mit Umschalt + U abstellen und nach draussen wechseln.
* **TBM 960 über dem Brienzersee** für Spiegelungen aus der freien Sicht mit zweimal C und ausgeblendeter Anzeige mit H.
* **TBM 960 in der Übungsrunde Zürich** für Kaltstart, Navigation, Aufsetzen und Abstellen.

Diese Simulation dient der Unterhaltung. Die Anzeigen, Bedienabläufe und Leistungswerte eignen sich nicht für die reale Luftfahrt.
