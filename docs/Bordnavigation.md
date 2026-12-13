# Bordnavigation und Cockpitdetails

## Direkt zur Jungfrau

In Interlaken starten, die **0** der Zahlenreihe drücken oder auf **NAV • 0** am Instrumentenbrett klicken. Unter **Orte** zuerst **Jungfrau** wählen. Die gestrichelte Linie zeigt den Vorschlag. Mit **D → Jungfrau** wird der Direktkurs aktiv. Die magentafarbene Linie verbindet die Position bei Aktivierung mit dem Ziel. Nach dem Schliessen mit **0** bleiben Ziel und aktuelle Peilung auf der kleinen Konsole ablesbar.

![Direktkurs zur Jungfrau im Cockpit der Daher TBM 960](bordnavigation/direktflug.jpg)

Beim Öffnen der Bordnavigation verschwinden Minimap, Checkliste und Flugplanhinweise vorübergehend. Beim Schliessen erscheinen sie mit den bisherigen Einstellungen. Mit **K** wechselst du direkt zur Checkliste, mit **M** zur grossen Karte. Warnungen wie «Bodennähe» bleiben eingeblendet.

![Geöffnete Navigation bei eingeschalteten Fluganzeigen](bordnavigation/anzeigen.jpg)

| Bedienelement | Wirkung |
| --- | --- |
| Flugplätze und Orte | Ziele nach Entfernung sortieren. Mit den Pfeilen oder dem Mausrad durch die Liste blättern. |
| Etappen | Die Wegpunkte eines laufenden Flugplans anzeigen und einen davon für einen Direktkurs auswählen. |
| N ↑ und HDG ↑ | Die Karte nach Norden oder in Richtung der Flugzeugnase ausrichten. |
| + und − | Den Kartenradius zwischen 2 und 160 Seemeilen ändern. Das Mausrad über der Karte funktioniert ebenfalls. |
| Daten | Position, Höhen, Restdistanz, Restflugzeit und Ankunftszeit ablesen. Die Zeiten beruhen auf der aktuellen Geschwindigkeit über Grund und entfallen im Stand. |
| Flugplan oder Startplatz | Den Direktkurs beenden. Die Navigation kehrt zur aktuellen Etappe oder zum Ausgangsflugplatz zurück. |
| HDG SET | In der Cessna 172 und Citation CJ4 die aktuelle Peilung einmalig auf die Kursmarke übertragen. Der Autopilot und sein HDG-Modus werden separat bedient. |

**DTK** zeigt den Sollkurs des Abschnitts. **XTK** gibt die seitliche Abweichung links oder rechts davon an. Der magentafarbene Strich weist zurück zur Kurslinie. **TRACK** und **GS** beruhen auf der Bewegung über Grund. Bei abgeschalteter Avionik bleibt nur das Schliessen der Konsole verfügbar.

Die neun Modelle verwenden dasselbe simulierte Navigationsgerät und die im Spiel enthaltenen Flugplätze und Orte. Die Anzeige arbeitet ohne zusätzliche Kartenabrufe. Der Direktkurs verändert weder die Wertung noch das Missionsziel. Hindernisfreiheit, Windkorrektur und ein automatischer Höhenverlauf werden nicht berechnet. Ein vollständiges herstellerspezifisches Flugmanagementsystem ist damit noch offen.

## Sichtvergleich im Simulator

| Stand b48a1f3 | Neuer Stand |
| --- | --- |
| ![ASK 21 vor dem Umbau](bordnavigation/ask-vorher.jpg) | ![ASK 21 mit räumlichen Zeigern, Einfassungen und Direktziel](bordnavigation/ask-nachher.jpg) |
| ![A320 mit glatter Verkleidung der Turbine](bordnavigation/a320-vorher.jpg) | ![A320 mit Wartungsklappe und Nietreihen am Triebwerk](bordnavigation/a320-nachher.jpg) |

In der ASK 21 zeigt **V** die Zeiger, Achsen und Einfassungen aus der Nähe. Glas und Bildschirme spiegeln das Licht je nach Blickwinkel. Am A320 sind Lack und Metall getrennt schattiert. Die Fugen, Verschlüsse und Lüftungsschlitze der Gondeln werden im Shader gezeichnet. Die Gebrauchsspuren bleiben am Flugzeug verankert. Die Passagiersitze erhielten unter anderem Polster, Gurte und Taschen.

Die Aufnahmen entstanden in lokalen Browserläufen mit vereinfachter Testlandschaft. Flugzeit und Messwerte können zwischen den Aufnahmen leicht abweichen. Die folgende Prüfung fährt alle neun Cockpits in Normal- und Instrumentensicht sowie die Aussenmodelle ab und speichert Bilder unter `.playwright`.

```sh
node --test --test-concurrency=2 tests/fms.test.js tests/fleet-panel.test.js
node tests/fms-profile.js --profile
node tests/airframe-detail.js --profile
```
