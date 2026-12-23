# Cessna 172 Skyhawk · HB-LUX

[Autopilot, Checklistenmarkierung, Stoppuhr und Transponder im Spiel](Cockpit-Steuerung.md)

Die Skyhawk hat einen linken Pilotensitz, zwei bewegliche Steuerhörner und ein analoges Brett mit 14 Rundinstrumenten. Die Szene entsteht aus eigener WebGL2-Geometrie und gezeichneten Skalen. Unter dem Blendschutz sitzen einzelne Fassungen mit gewölbten Deckgläsern. Die Kreisel laufen nach dem Motorstart an. Der Magnetkompass über dem Brett zeigt den Kurs bereits bei ausgeschalteter Batterie.

![Skyhawk über dem Berner Oberland in einer Rechtskurve](c172-bank.webp)

## Kaltstart im Spiel

In der Flugauswahl die **Cessna 172 Skyhawk** und **Kaltstart** wählen. Die Checkliste öffnet sich im Pilotensitz. Für alle folgenden Schritte genügt die Maus. Die Taste **V** rückt das Brett näher, **K** blendet die Checkliste um. Beim Zeigen auf die Bedienelemente erscheint ihre Funktion.

1. Die rote **BAT**-Wippe unter **MASTER** anklicken. Die benachbarte **ALT**-Wippe schaltet mit. Im Warnfeld leuchten die Anzeigen für niedrige Spannung, Öldruck und Unterdruck.
2. Den roten Zug **MIXTURE** rechts neben dem schwarzen Gaszug anklicken. Der Griff fährt in die Stellung **RICH**.
3. Das Zündschloss links der roten Wippen anklicken. Der Schlüssel dreht auf **START** und springt nach dem Anlassen auf **BOTH**. Beim Hochlauf fällt die Spannung vorübergehend ab, danach steigt der Öldruck an. Die Warnungen erlöschen nacheinander.
4. **AVIONICS**, **NAV** und **LDG** einschalten. **INST** beleuchtet Skalen und Schalter für die Nacht.
5. Den hellen Klappenhebel rechts vom Gemischzug einmal auf Stufe 1 bewegen. Die Anzeige folgt dem Stellweg.
6. Zum Abschluss die schwarze **PARK BRAKE** links lösen. Den schwarzen **THROTTLE** mit gedrückter linker Maustaste nach oben ziehen, um die Motorleistung zu erhöhen. Nach unten geht es zurück zum Leerlauf.

Die bekannten Tasten 1 bis 8 und F bleiben verfügbar. Zum Abstellen im Spiel anhalten, Gas auf Leerlauf, Parkbremse anziehen, Avionik ausschalten, Zündschloss anklicken, Mischung auf **CUT OFF** ziehen und die Batterie ausschalten.

![Abgeschlossene Startcheckliste in Meiringen](c172-ready.webp)

## Instrumente und Flugfunktionen

![Sicht auf Instrumentenbrett, Funkgeräte und Züge](c172-day.webp)

| Bereich              | Funktion im Simulator                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Obere Reihe          | Fahrt in Knoten, künstlicher Horizont und Drei-Zeiger-Höhenmesser. Die Knöpfe am Höhenmesser ändern die Druckreferenz um 1 hPa pro Klick. Nach einem Kaltstart steht er auf 1013 hPa. Stelle das QNH vom Tower ein.                                                                     |
| Untere Reihe         | Wendezeiger, Kugel, Kurskreisel mit verstellbarer Kursmarke und verzögertem Variometer. Die Marke lässt sich in Schritten von 5° verstellen.                                                                  |
| Rechts daneben       | Der obere Empfänger zeigt den gewählten VOR-Kurs und die seitliche Abweichung. Die beiden Knöpfe verstellen OBS um jeweils 5°. Das untere Instrument zeigt die Peilung zur Station.                           |
| Funkblock            | Die äusseren Knöpfe ändern die Bereitschaftsfrequenz. Klick auf die Ziffern tauscht aktiv und bereit. COM verwendet 25-kHz-Schritte, NAV 50-kHz-Schritte. Das Transponderfeld wechselt zwischen STBY und ALT. |
| Bordnetz             | ALT trennt den Generator von der Batterie. Beleuchtung, Funk, Anlasser und PITOT erhöhen die Last. Bei Unterspannung fällt der Funkblock aus.                                                                 |
| Antrieb und Trimmung | Drehzahl, Öldruck, Temperatur und Unterdruck reagieren zeitversetzt. Der obere und untere Teil des Trimmrads ändern die Höhenrudertrimmung in entgegengesetzten Richtungen.                                   |

![Warme Instrumentenbeleuchtung mit eingeschalteter Staurohrheizung](c172-night.webp)

## Modellgrenzen

Diese Konfiguration ist ein eigenständiger Spielentwurf. Die Einstellungen und Abläufe sind ausschliesslich für Trapanotto Flight Simulator gedacht. Skalen, Drehzahlen, thermisches Verhalten und elektrische Lasten sind angenähert. Das rote Gemischbedienelement hat die beiden Stellungen offen und geschlossen. Die Fuel-Anzeigen teilen den simulierten Tankvorrat gleichmässig auf beide Seiten auf. Die Anzeige der Heizlast simuliert keinen vereisungsbedingten Instrumentenausfall.

Die fiktive NAV-Station **113,80 MHz** liegt an der Schwelle der für die Szene gewählten Piste. Das DME zeigt die horizontale Entfernung in nautischen Meilen. Bei anderer Frequenz oder ab 80 NM fallen die Empfangsanzeigen aus. Das System verwendet die Kursreferenz der Spielwelt ohne magnetische Missweisung. COM und Transponder behalten ihre Einstellungen im laufenden Flug. Sprechfunk, ATC und ein reales Stationsnetz fehlen. Sicherungen sind optische Details.

## Prüfung

- `node --test tests/c172-systems.test.js` prüft unter anderem Anlasser, Generator, Geräteausfall, Kursdurchgang bei 60, 120 und 240 Hz sowie die 47 Klickziele aus drei Sitzpositionen.
- `node tests/c172-cockpit.js --profile` startet einen lokalen Vite-Server auf Port 4611 und einen temporären Edge-Kontext mit Testgelände. Der Lauf führt den Kaltstart über Mausereignisse durch, prüft die Treffer in der Instrumentenansicht, zieht den Gaszug, wechselt zur Nacht und fliegt eine Rechtskurve. Der abschliessende Musterwechsel prüft die Rückkehr zur ursprünglichen Displayauflösung. Bilder landen unter `.playwright/c172-*.jpg`.

Die Aufnahmen in Meiringen zeigen einen früheren Stand. Die Bilder der Instrumente bei Tag und Nacht zeigen den aktuellen Stand bei 1800 × 1080 Pixeln auf Testgelände.

## Vom Vorfeld in die Kabine · Version 0.9

Beim Kaltstart lässt sich die Skyhawk sofort mit **U** verlassen. Im Spiel fährt die Kamera von der aktuellen Sitzposition zur linken Tür, blickt beim Absteigen zur festen Trittstufe und wendet sich draussen dem Flugzeug zu. In der Instrumentenansicht beginnt der Weg beim gewählten Blickwinkel. Bei laufendem Motor bietet **Umschalt + U** im Stand die Abkürzung zum Abstellen und Aussteigen.

![Pilotentür und Einstieg mit Blick auf Instrumente, Pedale und Vordersitz](c172-boarding-quarter.webp)

| Wo                      | Bedienung                                                                                                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Neben dem Flugzeug      | Mit **WASD** gehen, mit gedrückter Maustaste oder den Pfeiltasten umsehen. **E** öffnet und schliesst die linke Tür.                                                        |
| Vor der Tür             | **I** führt in die Kabine, **U** direkt auf den Pilotensitz. Die Tür öffnet sich bei Bedarf von selbst.                                                                     |
| Zwischen den Sitzreihen | Mit **W/S** längs der Kabine bewegen, mit **A/D** seitlich versetzen. **I** kehrt zum Pilotensitz zurück. **U** führt bei abgestelltem, gesichertem Flugzeug nach draussen. |
| Im Flug                 | **I** wechselt zwischen Kabine und Sitz. Die Aussentür bleibt geschlossen.                                                                                                  |

Die Stufe gehört zum Flugzeug und bleibt draussen fest montiert. Beim Übersteigen ertönt ein einzelner Tritt. Die Aufhängung des Türblatts liegt vor dem Sitz. Der Aussenlack folgt derselben Textur wie Rumpf und Nietreihen.

![Geschlossene Tür mit fortlaufender Lackierung](c172-boarding-shut.webp)

Im Rundgang werden die Anzeigen, Hebel, Schalter und Steuerhörner desselben Cockpits weitergezeichnet. Auf dem Bild bleibt der Motor im Leerlauf, die Avionik und das Instrumentenlicht sind eingeschaltet. Für die Mausbedienung mit **I** zum Pilotensitz zurückkehren.

![Blick von der hinteren Sitzreihe auf das eingeschaltete Brett](c172-boarding-powered.webp)

Die Skyhawk hat vier Plätze. Die Kabinenansicht lässt rund 1,19 m Bewegung zwischen den Reihen zu. Gurte, Sitzschienen, Kartenfächer, Haltegriffe, Fensterkurbeln, Leselampen und Gepäckablage sind modelliert. Die Flugzeuggeometrie ist auf dieses simulierte Interieur abgestimmt.

![Rücksitze mit Gurten und seitlichen Armlehnen](c172-boarding-rear.webp)

Auch in der TBM 960 bleiben beim Gang nach vorne die drei lebenden Displays mit Karte, der Leistungshebel und die beiden Steuerhörner sichtbar.

![TBM 960 aus der Kabine mit laufenden Anzeigen](tbm-boarding-powered-front.webp)

### Grenzen und Prüfung

Der Durchstieg ist eine geführte Kamerafahrt. Freies Gehen steht davor und danach zur Verfügung. Die rechte Tür ist fest. Gurte, Kurbeln und Gepäck sind Sichtdetails. In der äusseren Verfolgerkamera werden die Fenster vereinfacht dargestellt. Die angepasste Rumpf- und Flügelgeometrie betrifft das sichtbare Modell. Das Flugmodell bleibt unverändert.

- `node --test tests/c172-boarding.test.js tests/boarding.test.js tests/walk.test.js` prüft unter anderem die Wege bei 24, 60 und 144 Bildern pro Sekunde, Türfreigang an der Schwelle, Kabinengrenzen und den einzelnen Tritt.
- `node tests/c172-boarding.js` führt Skyhawk und TBM in einem temporären Edge-Profil mit Tastatureingaben durch beide Wege. Das Skript prüft Türstellung, Motorstatus, laufende Anzeigen und WebGL-Fehler. Die fünf Bilder dieses Abschnitts stammen aus dem Lauf in Meiringen bei 1560 × 960 Pixeln. Der Test nutzt wie der Cockpittest Port 4611. Beide nacheinander starten.
