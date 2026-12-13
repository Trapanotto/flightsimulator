# Neun Cockpits im Trapanotto Flight Simulator

**V** holt die Instrumente ins Bild. Mit einem zweiten Druck auf **V** schaust du wieder über das Instrumentenbrett. **K** blendet die Checkliste ein. Klicke auf den nächsten hervorgehobenen Schalter in der Checkliste oder direkt im Cockpit. Während des automatischen Hochlaufs wechselt die Checkliste nach Abschluss des Schritts von selbst weiter.

Für die sechs unten abgebildeten Cockpits kannst du die gerändelten Regler mit dem Mausrad in beide Richtungen drehen. Der Leistungshebel rechts lässt sich mit gedrückter linker Maustaste ziehen. Die ASK 21 B fliegt ohne Motor. Mit **Umschalt und Ziehen** verstellst du den Sitz, mit **R** setzt du die Blickrichtung zurück. Die Instrumentenbeleuchtung schaltest du über **7**.

Alle Aufnahmen zeigen die laufende WebGL2-Simulation mit vereinfachten lokalen Testflächen. Das Flugmodell und die Instrumente sind für das Spiel entwickelt. Anordnung und Systeme sind vereinfacht.

## Airbus A320-200 und Beechcraft King Air 360

| A320-200 | King Air 360 |
| --- | --- |
| ![A320 mit Fluglage, Verkehr und Triebwerksdaten](flugdecks/liner.jpg) | ![King Air mit Turboprop-Anzeigen](flugdecks/twin.jpg) |

- **A320-200** – Die mittlere Anzeige dreht sich mit dem Flugzeug. Rauten kennzeichnen simulierten Verkehr, die Zahlen daneben die relative Flughöhe in Hunderten Fuss. **RANGE** ändert den Kartenausschnitt. Auf dem linken Bildschirm markiert ein Winkel am Geschwindigkeitsband die mit **SPD** vorgewählte Fahrt. **A/THR** verwendet die angezeigte IAS. Die Steuereingaben **W** und **S** übernehmen wieder den Schub.
- **King Air 360** – Rechts lassen sich Drehmoment, Temperatur und Propellerdrehzahl für beide Seiten einzeln vergleichen. **PROP** verändert die Solldrehzahl. **SYNC** gleicht die beiden Propeller an.

## Airbus H125 und Schleicher ASK 21 B

| H125 | ASK 21 B |
| --- | --- |
| ![Rotor- und Schwebefluginstrumente](flugdecks/heli.jpg) | ![Variometer, Karte und Gleitcomputer](flugdecks/sail.jpg) |

- **H125** – Der grüne Vektor in der Anzeige unten rechts zeigt die horizontale Bewegung relativ zur Nase. Der äussere Kreis entspricht zehn Knoten. Oberhalb dieser Geschwindigkeit bleibt die Richtung sichtbar. Die Zahlen **FWD** und **LAT** liefern die Beträge mit Vorzeichen.
- **ASK 21 B** – Vergleiche die gemittelte Steigrate am Rechner mit der Nadel rechts oben. **TE** aktiviert die Totalenergiekompensation, **NETTO** schaltet auf die geschätzte Bewegung der Luftmasse um. Der rote Faden auf der Haube reagiert auf Schiebewinkel und Seitenruder.

## Aviat Pitts S-2C und EXTRA 330LX

| Pitts S-2C | EXTRA 330LX |
| --- | --- |
| ![Klassische Instrumente der Pitts](flugdecks/bi.jpg) | ![Kunstfluganzeigen der EXTRA](flugdecks/extra.jpg) |

- **Pitts S-2C** – Die Rundinstrumente zeigen unter anderem Ladedruck, Zylindertemperatur und Öldruck. **TEMP** wechselt zwischen Zylinderkopf- und Abgastemperatur.
- **EXTRA 330LX** – Unter dem Horizont stehen Rollrate und aktuelle Belastung. **G PEAK** speichert Extremwerte und setzt sie beim Anklicken auf die momentane Last zurück. **G LIMIT** verändert die Warnschwelle.

## Cessna 172, Citation CJ4 und TBM 960

| Cessna 172 Skyhawk | Citation CJ4 Gen3 | Daher TBM 960 |
| --- | --- | --- |
| ![Tankwahl](detailflotte/cessna.jpg) | ![Flugführung](detailflotte/citation.jpg) | ![Kabinenregelung](detailflotte/tbm.jpg) |

Die [Bedienung dieser drei Flugzeuge](Detailflotte.md) erklärt die Tankwahl, den Zweiachsen-Autopiloten und die Kabinenregelung. Die [Systembeschreibung der sechs anderen Muster](Bordsysteme.md) erläutert Wechselwirkungen, Grenzen und weitere Funktionen.

## Licht bei Nacht

| Beleuchtete Skalen | Abgedunkelte Bildschirme |
| --- | --- |
| ![Pitts bei Nacht](flugdecks/bi-night.jpg) | ![A320 bei Nacht](flugdecks/liner-night.jpg) |

## Technische Kontrolle

`node tests/fleet-profile.js --profile` startet die neun Cockpits in Edge, prüft WebGL-Fehler und speichert Vergleichsbilder. Für die sechs neuen Tafeln prüft der Test die Projektion von 131 Bedienflächen und Griffen, bedient Lichtschalter, Drehregler und Leistungshebel und führt einen Kaltstart mit der A320-Checkliste aus. `node --test tests/fleet-panel.test.js` prüft die Treffpunkte zusätzlich aus drei Sitzpositionen und die Sichtbarkeit der Schalter in den Seitenverhältnissen 4∶3, 16∶9 und 21∶9.
