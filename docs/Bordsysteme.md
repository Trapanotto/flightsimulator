# Bordsysteme im Trapanotto Flight Simulator

Diese Beschreibung gilt für die Spielmodelle A320-200, King Air 360, H125, ASK 21 B, Pitts S-2C und EXTRA 330LX. Alle Leistungswerte, Grenzwerte, Zeitabläufe und Schalterfolgen sind für die Simulation abgestimmt. Für den Betrieb realer Luftfahrzeuge sind sie ungeeignet.

## Einstieg

Mit **V** öffnest du die Cockpitansicht, mit **K** die Checkliste. Schalter lassen sich anklicken. Das Mausrad ändert den Wert eines Drehreglers in beide Richtungen und hält an den Endanschlägen an. Beim Durchklicken folgt nach dem Höchstwert wieder der kleinste Wert.

| Eingabe            | Funktion im Spiel                                                   |
| ------------------ | ------------------------------------------------------------------- |
| 1, 2, 3, 4         | Batterie, Kraftstoff, gemeinsamer Motorstart, Avionik               |
| 5, 6, 7, 8         | Positionslichter, Landescheinwerfer, Instrumentenlicht, Parkbremse  |
| W / S              | Leistung erhöhen und verringern, beim H125 das Kollektiv bewegen    |
| Pfeiltasten, A / D | Nick- und Rollbewegung, Seitenruder oder Pedale                     |
| Q / E              | Längstrimmung                                                       |
| B oder Leertaste   | Bremsen, beim Segler in der Luft die Bremsklappen ausfahren         |
| G, F               | Fahrwerk und Landeklappen bei entsprechend ausgerüsteten Flugzeugen |

Für den gemeinsamen Kaltstart bleiben die Parkbremse gesetzt und der Leistungshebel unten. **1 → 2 → 3** startet die Motoren mit verkürztem Hochlauf. Die Avionik und die Beleuchtung lassen sich über die folgenden Schalter zuschalten. Beim A320 und bei der King Air führt die Checkliste durch den Einzelstart beider Triebwerke. Beim Segler entfallen die Triebwerksschalter.

Das Bordnetz berücksichtigt Batterieladung, Anlasser, eingeschaltete Verbraucher und Generatoren. **BAT DISCH** meldet Batteriebetrieb bei laufendem Motor. Bei zu geringer Spannung fallen die elektronischen Anzeigen aus. Die Werte für Strom und Spannung bilden ein vereinfachtes gemeinsames Netz ab.

## Airbus A320-200

Die obere Schalterreihe steuert Triebwerke, Generatoren, Enteisung, Umkehrschub, Hilfstriebwerk, Druckkabine, Störklappen, Bremsautomatik und Schubregelung.

- Für einen Einzelstart am Boden zuerst Batterie und Kraftstoff einschalten. **APU** hochlaufen lassen. Bei ausreichender Startluft sind **ENG R** und **ENG L** einzeln verfügbar. Nach dem Hochlauf übernehmen die Generatoren **GEN L/R**. Das Hilfstriebwerk verbraucht weiter Kraftstoff, bis du es abstellst.
- **N1** und **EGT** zeigen Drehzahl und Abgastemperatur getrennt an. Beim Abstellen einer Seite fällt der Schub verzögert weg und die Maschine giert. **ENG ICE** baut bei nasskalter Luft die simulierte Vereisung ab und kostet Leistung.
- **PACKS** steuert die Versorgung der Druckkabine. Die Kabinenhöhe **CAB ALT** und der Differenzdruck **ΔP** laufen der Flughöhe nach. Der Druckausgleich dauert auch nach einem Schaltvorgang an.
- **SPD** setzt die Sollfahrt in Knoten. **A/THR** passt im Flug den Schub an die angezeigte Geschwindigkeit und den Flugbahnwinkel an. Eine manuelle Leistungseingabe übernimmt wieder.
- **SPLR** schaltet die Störklappen scharf. Im Flug fahren sie bei Leerlauf und geringer Landeklappenstufe aus. Nach Bodenkontakt erhöhen sie die Verzögerung. **AUTO BRK** hat drei Bremsstufen. Manuelles Bremsen beendet die Automatik. **REV** wirkt beim Ausrollen mit zurückgenommenem Leistungshebel und schaltet bei geringer Geschwindigkeit oder beim Gasgeben ab.

## Beechcraft King Air 360

Die Instrumente zeigen **TRQ** für das Drehmoment, **ITT** für die Turbinentemperatur und **PROP** für die Propellerdrehzahl. Beide Antriebe besitzen eigene Zustände für Hochlauf, Leistung, Temperatur, Generator, Drehzahl und Drehwinkel.

**PROP** verstellt den gemeinsamen Drehzahlregler. **COND** verändert Drehzahl und Verbrauch im Leerlauf. Mit **SYNC** gleichen sich die Solldrehzahlen an. **YAW DMP** dämpft Gierbewegungen. **DE-ICE** wirkt gegen den simulierten Eisansatz.

Ein Vergleich im freien Flug zeigt die Wechselwirkung von Motor und Propeller. Stelle mit **ENG L** einen Motor ab und beobachte Gierbewegung, Restdrehzahl und Fahrtverlust. **FTHR L** bringt den frei mitdrehenden Propeller in Segelstellung und verringert den Widerstand. Zum Wiederanlassen zuerst die Segelstellung lösen. **BETA** liefert beim Ausrollen zusätzlichen Gegenschub.

## Airbus H125

**NR** zeigt die Rotordrehzahl, **NG** die Drehzahl des Gasgenerators, **T4** die Turbinentemperatur und **TRQ** das Drehmoment. **FWD** und **LAT** sind die Komponenten der Bewegung gegenüber der Luft entlang und quer zu den Kufen. Negative Werte stehen für rückwärts beziehungsweise links.

- **W / S** regelt das Kollektiv. Die Pfeiltasten neigen die Rotorebene. Mit **A / D** drehst du den Rumpf. Die Geschwindigkeit behält dabei ihre Richtung im Raum. Rückwärts- und Seitwärtsflug ergeben sich direkt aus den Beschleunigungen.
- **GOV** hält die Rotordrehzahl unter wechselnder Last. **TQ LIM** begrenzt das verfügbare Drehmoment. Höhe, Temperatur und **FILTER** beeinflussen die Leistungsreserve. **HYD** unterstützt die Steuerung. **TQ COMP** gleicht das Drehmoment des Rotors aus. **PED TRIM** stellt den Pedalversatz ein.
- **SAS** wirkt zusammen mit den Flughelfern. **ALT HOLD** übernimmt im Flug die aktuelle Höhe über Meer. Mit **ALT SEL** veränderst du das Ziel. **HOVER** hält bei geringer Fahrt die aktuelle Position über Grund und regelt gegen Wind. Knüppeleingaben lösen die Positionshaltung. Leistungseingaben lösen auch die Höhenhaltung.
- Bodennähe, Vorwärtsfahrt und rasches Sinken bei geringer Fahrt verändern den Auftrieb. **VORTEX** warnt vor dem simulierten Auftriebsverlust im eigenen Abwind. Nach dem Abstellen lässt sich **RTR BRK** bei niedriger Rotordrehzahl betätigen. Vor dem nächsten Anlassen muss die Bremse gelöst sein.

## Schleicher ASK 21 B

- **AIR BRK** setzt die Bremsklappen in Zehnprozentstufen. **B** fordert vorübergehend volle Bremswirkung an. Beim Loslassen kehren die Klappen zur Vorwahl zurück.
- **TE** berücksichtigt die Änderung der kinetischen Energie beim Ziehen und Drücken. **NETTO** rechnet das geschätzte Eigensinken heraus. Damit lässt sich das Steigen der Luftmasse vom Höhengewinn des Flugzeugs unterscheiden. **DAMP** ändert die Reaktionszeit und **SCALE** den Messbereich.
- **AVG 30s** bildet den gleitenden Mittelwert der kompensierten Steigrate über die letzten 30 Sekunden. **L/D** beschreibt die geschätzte Gleitzahl. **MC** setzt das erwartete Steigen im nächsten Aufwind. Die Sollfahrt **STF** wird aus einer vereinfachten Sinkpolare, dem MacCready-Wert und der Gegenwindvorwahl **HEADWIND** berechnet.
- **FIELD** und **RESERVE** bestimmen Zielhöhe und Höhenreserve für die Reichweitenschätzung in Kilometern. **REL ALT** schaltet die Höhenanzeige auf den Bezugspunkt um. Die Rechnung berücksichtigt weder Hindernisse noch Geländefreigabe. **CHRONO** startet und pausiert die Stoppuhr, **RESET** setzt sie zurück.

Die Thermikfelder bewegen sich mit dem Wind. Ihre Wirkung auf die Flugbahn ist mit und ohne Flughelfer dieselbe. Lokale Auf- und Abwinde aus dem Wettermodell kommen hinzu.

## Aviat Pitts S-2C und EXTRA 330LX

**MIX** verändert Gemisch und Verbrauch, **PROP** die Solldrehzahl. **MAG L/R** erlauben den Betrieb auf einem Zündkreis mit entsprechendem Leistungsabfall. **ALT** schaltet den Generator und **BOOST** die elektrische Kraftstoffpumpe. Die Anzeigen für Saugrohrdruck **MAP**, Drehzahl, Öldruck und Öltemperatur reagieren auf den Betriebszustand. **TEMP** wechselt zwischen Zylinderkopf- und Abgastemperatur. Die Temperaturen ändern sich mit unterschiedlicher Verzögerung und hängen von Fahrtwind und Motorlast ab.

**FEED** bestimmt die Versorgung im Rückenflug. **AUTO** nutzt die kleine Reserve bei negativen Lastvielfachen. **NORMAL** nutzt nur den Hauptzulauf. **ACRO** entnimmt dauerhaft aus der Reserve. Positive Last und die elektrische Pumpe füllen den Vorrat wieder auf. Sinkender Kraftstoffdruck reduziert die Motorleistung. Die Pitts hat im Spiel die kleinere Rückenflugreserve und reagiert schneller auf Temperaturänderungen.

**G LIMIT** stellt die Warnschwelle des jeweiligen Musters ein. **G PEAK** speichert Minimum und Maximum, ein Klick setzt beide auf den aktuellen Wert zurück. **CHRONO** und **RESET** dienen dem Zeitvergleich zwischen Figuren.

## Umfang und Überprüfung

Die Systeme simulieren einen Teil der jeweiligen Luftfahrzeugfunktionen. Die Regelungen für Schub, Schwebeflug und Kabinendruck sind vereinfachte Spielhilfen. Vollständige Flugmanagementrechner, redundante Steuercomputer, die gesamte Hydraulik und herstellerspezifische Fehlerszenarien sind hier nicht nachgebildet.

Mit `node --test tests/fleet-systems.test.js` lassen sich die Bedienziele, Kaltstarts, Motorzustände, Flugregler, Instrumente und Wechselwirkungen offline prüfen. `npm test` führt zusätzlich die übrigen lokalen Physik- und Systemtests aus.
