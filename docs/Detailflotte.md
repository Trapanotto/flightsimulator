# Drei Cockpits im Detail

Im Spiel wechselt **C** zur Cockpitsicht. **V** vergrössert das Instrumentenbrett. Zeige mit der Maus auf einen Schalter, um seine Funktion zu sehen. An Drehknöpfen kannst du auf die beiden Seiten klicken oder das Mausrad bewegen.

Die folgenden Bedienbeispiele gelten für die Simulation. Die Instrumente, Regler und Grenzwerte sind vereinfacht und nicht für reale Flüge bestimmt. Die Aufnahmen stammen aus dem WebGL-Spiel mit lokalem, vereinfachtem Testgelände.

## Citation CJ4

![Flugführungsbalken und aktive Anzeigen in der Citation](detailflotte/citation.jpg)

- **SYNC** übernimmt den momentanen Kurs und die Höhe als Marken. Stelle mit den Drehknöpfen **HDG** und **ALT** neue Zielwerte ein.
- **FD** zeigt magentafarbene Führungsbalken. Du fliegst von Hand. Mit **AP** folgt die Maschine den Vorgaben über ihre Steuerflächen. Den Schub regelst du selbst.
- Die Taste **HDG** schaltet zwischen Kursführung und waagrechten Flügeln um. **ALT** hält die aktuelle Höhe. **ARM** aktiviert den Anflug der vorgewählten Höhe. Das Hauptdisplay zeigt bis zum Höhenfang **ALTS**. Mit **VS** veränderst du die Steig- oder Sinkrate in 100er-Schritten.
- Mit **AP** kannst du die Servos lösen und die Balken weiter nutzen. **FD** schaltet beide ab. Bei manueller Übersteuerung, niedriger Geschwindigkeit, geringer Bodenfreiheit oder fehlender Stromversorgung trennt die Simulation die Flugführung.

## TBM 960

![Luftversorgung der TBM im zentralen Bildschirm](detailflotte/tbm.jpg)

Wähle am mittleren Bildschirm **AIR**. Links siehst du die Druckhöhe der Kabine und ihre Änderung pro Minute, in der Mitte die Druckdifferenz und rechts die Kabinen- und Aussentemperatur. Mit **LDG FT** stellst du die Höhe des Zielplatzes ein, mit **SET °C** die gewünschte Kabinentemperatur. **BLEED** unterbricht die simulierte Zapfluft. Druck und Temperatur nähern sich dann zeitverzögert den Aussenwerten. Bei hoher Kabinendruckhöhe warnen beide Hauptdisplays. Die Klimaregelung verändert die elektrische Last.

## Cessna 172

![Cessna 172 mit getrennter Tankanzeige und drei Wahltasten unter dem Flugmonitor](detailflotte/cessna.jpg)

Direkt unter dem rechten Flugmonitor schaltest du zwischen **LEFT**, **BOTH** und **RIGHT** um. In der normalen Cockpitsicht sind alle drei Tasten zusammen zu sehen. Der kleine Doppelanzeiger links zeigt den Vorrat je Tragfläche. Die digitale Anzeige rechts zeigt die Liter und die verbleibende Laufzeit der gewählten Versorgung. Ist der ausgewählte Einzeltank leer, kann der Motor auch dann stehen bleiben, wenn im anderen Tank noch Kraftstoff ist.

## Bewegliche Details im Aussenmodell

![Fünf ausgefahrene Spoiler auf dem rechten A320-Flügel](detailflotte/spoiler.jpg)

- Beim **A320** fahren die zehn Spoiler bei vorhandener Stromversorgung aus, wenn die Spoiler scharf geschaltet sind und die Maschine aufsetzt oder im Flug mit wenig Schub und niedriger Klappenstufe fliegt. Bei der **ASK 21** fahren die Bremsklappen mit **AIR BRK** oder der Taste **B** aus.
- Beide Triebwerke von **CJ4**, **A320** und **King Air** haben jeweils eine eigene Drehphase. Am **H125** dreht der Heckrotor mit dem Hauptrotor.
- Weitere modellabhängige Details umfassen Kufenbeschläge, Einstiege, Spannschlösser, Staurohre, Tankverschlüsse, Klappenverkleidungen und Fensterrahmen. Viele Kleinteile werden nur am eigenen Fluggerät gezeichnet.

## Lokale Prüfungen

```powershell
node --test tests/c172*.test.js tests/cj4*.test.js tests/tbm.test.js
node tests/c172-cockpit.js --profile
node tests/cj4-cockpit.js --profile
node tests/airframe-detail.js --profile
```

Die Browserprüfungen verwenden Microsoft Edge und lokale Testdaten. Sie kontrollieren Schaltflächen und Instrumente über die Mausposition im 3D-Raum, prüfen WebGL-Fehler und speichern Aufnahmen unter `.playwright`. Die Flugmodelltests prüfen ausserdem Kurswechsel über Nord und Höhenfang mit und ohne Flughelfer, die Tankbilanz sowie den Ausfall und die Rückkehr der Druckversorgung.
