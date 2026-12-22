# Platzverkehr in Trapanotto Flight Simulator

## Selbst geplante Reisen ab Version 0.10

Aktiviere **Flugverkehr** und starte eine Reise in der TBM ab Stand E5 in Zürich mit Ziel Samedan. Mit **Z** rollst du bis zum nächsten Halt. **M** zeigt die Rollkarte und die Kennzeichen der Maschinen in der Umgebung. Bei rotem Signal kannst du am Halt mit **Z** die Weiterfahrt vormerken. Die Rollhilfe fährt erst nach der Freigabe weiter. Nochmals **Z** oder eine manuelle Eingabe widerruft die Vormerkung.

| Abschnitt             | Was du im Spiel beobachten kannst                                                                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ab E5                 | Die Citation **HB-SUN** kann nach deiner Ausfahrt aus der Gasse von E6 ausrücken und ab E3 starten. Der A320 **HB-ALP** landet je nach Belegung vor oder nach deiner Ausfahrt zur Piste.                                       |
| Am Halt E1            | Liegt der A320 im Anflug, bleibt der Halt rot, bis sein Heck die Sperrlinie bei E3 mit Reserve hinter sich gelassen hat. Bei früherer oder späterer Ankunft kannst du am selben Rollhalt eine freie Piste vorfinden.           |
| Im Anflug auf Samedan | Die Citation **HB-ORA** nutzt grössere Lücken für eine Platzrunde mit kurzem Aufsetzen und erneutem Abheben. Dein direkter Anflug hat Vorrang. Näherst du dich unerwartet früh, kann die Citation noch im Anflug durchstarten. |
| Nach der Landung      | Die nächste Ankunft der **HB-MER** kann erst beginnen, wenn du die Piste geräumt hast. Warte vor der Querung bei S2 auf freie Fahrt. Am Vorfeld hat deine TBM vor der aus S6 ausrückenden Citation Vorrang.                    |
| Bei einer Umleitung   | Der bisherige Platz gibt seine Verkehrssperren und Geräuschquellen frei. In der Nähe des neuen Ziels übernimmt die dortige Platzsteuerung. Position, Verbrauch und bereits geflogene Strecke bleiben erhalten.                 |

Im Spiel berechnet die Platzsteuerung die erwartete Rollzeit aus der Länge der Strecke, den Kurven und den Bremsbereichen. Anmeldungen warten auf eine freie Piste. Der Zeitpunkt der Anmeldung bleibt anschliessend bestehen. Dadurch ändert sich die Begegnung, wenn du langsamer rollst oder unterwegs anhältst. Während einer Spielpause steht auch der Platzverkehr still. Beim Ausschalten von **Flugverkehr** erlöschen die Sperren der KI. Schalte ihn wieder ein, um den lokalen Verkehr neu zu planen.

Die Platzsteuerung arbeitet innerhalb von 14 km um die jeweils aktive Pistenschwelle. Beim Wegflug endet die Zuständigkeit erst bei 15,4 km, damit die Maschinen am Rand nicht ständig wechseln. Zürich und Samedan besitzen Vorfeldbetrieb und Rollwege. An den sieben übrigen Spielplätzen nutzt die KI die vorhandene Piste zum Aufsetzen und Wiederabheben. Die Bewegungen sind simuliert und ausschliesslich für das Spiel gedacht. Abseits der vorgesehenen Rollspuren besteht kein lückenloser Kollisionsschutz.

### Offline-Prüfung der Reisen

`node --test tests/journey-traffic.test.js tests/journey-replay.test.js` prüft den Platzverkehr ohne Netzwerkzugriff. Die Fälle umfassen alle neun Zielplätze, unterschiedliche Rollgeschwindigkeiten, einen erzwungenen Durchstartvorgang, einen Ausweichplatz, das Abschalten der KI und einen Flug von E5 nach S5. Beim Flugtest dienen 601 gespeicherte Höhen und vereinfachte ebene Flugplätze als Gelände.

Im lokalen Nachflug der Standardreise mit der Rollhilfe wartete die TBM bei E1 rund 51 Sekunden und bei S2 rund 45 Sekunden. In Zürich und Samedan registrierte der Test jeweils drei Bewegungen. Die Werte hängen von der Simulationszeit und der Fahrt zur Haltelinie ab.

Die Auswertung speichert in `record.traffic` je Platz und Piste die Zahl der Bewegungen (`movements`), der verkehrsbedingten Halte (`holds`), die Wartesekunden (`wait`) und die Durchstartvorgänge wegen eines Konflikts (`goArounds`). Ein kurzes Aufsetzen mit erneutem Abheben zählt als eine Bewegung. Spätere Bewegungen während des Rundgangs ändern die gespeicherten Werte nicht.

## Geführte Platzrunden

Bei eingeschaltetem **Flugverkehr** teilst du dir die Piste in den beiden vollständigen Platzrunden mit einer ankommenden Maschine und einer Citation CJ4, die vom Nachbarstand abfliegt. Die Begegnungen sind fürs Spiel entworfen. Flugzeuge, Routen, Lichter und Freigaben folgen einem festgelegten Szenario. Eine Verbindung zu realem Flugverkehr oder Flugsicherung besteht nicht.

| Platzrunde       | Wo du wartest                           | Welches Flugzeug du siehst                                                           | Wie es weitergeht                                                                                                  |
| ---------------- | --------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| **S5 · Samedan** | Auf dem Rückweg bei S2 vor der Piste 03 | Die Citation CJ4 **HB-MER** kommt von links, setzt auf und bremst vor deiner TBM ab. | Sie biegt bei S3 ab. Sobald die Piste frei ist, kannst du sie in Richtung P queren und dem Einweiser zu S5 folgen. |
| **E5 · Zürich**  | Auf dem Hinweg bei E1 vor der Piste 16  | Der A320 **HB-ALP** fliegt von rechts über die Schwelle und setzt weiter vorne auf.  | Sobald der A320 über E3 abgerollt ist, kannst du dich auf die 16 ausrichten.                                       |

![Landung vor der wartenden TBM in Zürich](E1-Airbus.webp)

[Zürich bei Nacht](E1-Nacht.webp) · [Samedan am Tag](S2-Tag.webp) · [Samedan bei Nacht](S2-Nacht.webp) · [Rollkarte am Halt S2](S2-Rollkarte.webp)

## Am Rollhalt

1. **Z** aktiviert nach dem Lösen der Parkbremse die Rollhilfe. Bei der Rückkehr zuerst von Hand auf unter 22 kt abbremsen und die Leistung zurücknehmen.
2. Die rote Tafel **BELEGT** und die roten Bodenlampen zeigen den Halt an. Mit **M** siehst du das Kennzeichen und die Position der anfliegenden Maschine. Liegt sie ausserhalb der Karte, weist ein Pfeil am Kartenrand in ihre Richtung. Die Zeitanzeige schätzt die verbleibenden Sekunden bis zur Freigabe.
3. Du kannst warten, bis die Tafel grün auf **FREI** wechselt, und dann **Z** drücken. Drückst du **Z** schon während des Stillstands bei Rot, merkt sich die Rollhilfe den Auftrag. Sie fährt erst weiter, wenn das Heck des anderen Flugzeugs die Haltelinie mit Abstand passiert hat.
4. Nochmals **Z**, manuelle Steuerung oder Bremsen widerrufen den vorgemerkten Auftrag. Ohne Auftrag bleibt die TBM stehen. Bei eingeschaltetem Verkehr bremst das Spiel im Bereich der vorgegebenen Rollspur auch manuelle Eingaben vor dem belegten Abschnitt ab.

Die Zeit läuft mit der Simulation. Pausen lassen die Maschinen und die Restzeit gemeinsam stehen. Schaltest du den Flugverkehr ab, endet die Begegnung. Ein späteres Einschalten wiederholt eine bereits gestartete Ankunft erst bei einem Neustart der Runde.

## Verkehr bei der Rückkehr

Mit **M** öffnest du die Rollkarte. Die eigene TBM ist blau, der ankommende Verkehr bei belegter Piste rot und nach der Freigabe grün. Die abfliegende Citation ist orange. Grau steht für am Stand geparkte Flugzeuge. Kurze gestrichelte Linien zeigen in der Nähe den nächsten Abschnitt der Fahrt.

![Beide Flugzeuge auf der Rollkarte bei der Rückkehr nach S5](Platzverkehr-Karte.webp)

**Samedan** · Nach dem Halt bei S2 rollt deine TBM über P zum Einweiser an S5. Auf der rechten Seite steht die weiss-goldene **HB-SUN**. Ein Schlepper schiebt sie rückwärts aus S6. Die Maschine wartet, bis der Schlepper den Weg geräumt und die TBM die gemeinsame Rollgasse verlassen hat. Sie rollt über P zur 03 und hält vor dem Aufrollen nochmals an. Die zuvor gelandete dunkelblaue **HB-MER** nähert sich von der anderen Seite über den parallelen Rollweg. Falls nötig wartet sie vor S2, bis die zweite Citation abgehoben hat, und fährt dann zum Stand S7.

**Zürich** · Der über E3 abgerollte A320 **HB-ALP** folgt dem Rollweg E über E4 zum Stand E7. Sobald du nach deiner Landung zum Vorfeld zurückkehrst, beginnt der Schlepper mit dem Pushback an E6. Die **HB-SUN** fährt nach deiner TBM durch die gemeinsame Gasse und biegt über E4 in den Rollweg E ein. Sie startet ab E3 auf Piste 16.

Wähle nach der Auswertung **Zum Rundgang**, um den weiteren Betrieb zu beobachten. Die Zeit in der Auswertung zählt als Pause. In Samedan kannst du beim Rundgang den Start der zweiten Citation und das Einbiegen der ersten nach S7 beobachten.

![Schlepper mit Citation beim Pushback](Platzverkehr-Schlepper.webp)

[Abflug ab Piste 03](Platzverkehr-Start.webp) · [E7 am Tag](Platzverkehr-E7.webp) · [S7 am Tag](Platzverkehr-S7.webp) · [Abflug bei Nacht](Platzverkehr-Nacht.webp)

## Darstellung und Grenzen

Die KI fliegt eine vorgegebene Bahn. Im Endanflug nimmt sie die Nase hoch, nach dem Aufsetzen federt das Fahrwerk ein. Räder und Bugrad folgen der Rollbewegung. Das Modell richtet sich an der Höhe und Neigung des geladenen Bodens aus. Positionslichter, Blitze, Kabinenbeleuchtung, der Lichtschein vor dem Bug und ein Bodenschatten machen die Bewegung auch aus der Nähe sichtbar. Das räumliche Fluggeräusch folgt der Maschine über den vorhandenen Verkehrsmischer.

Wenn die eigene Maschine während des Anflugs vorzeitig auf die Piste gerät, startet die KI durch. Die Sperre gilt für die geführten Rollwege. Ausserhalb der Route oder bei überhöhter Geschwindigkeit kann es zu Überschneidungen kommen. Die Flugzeuge nutzen die Rollwege der jeweiligen Spielszene und warten aufeinander. Der Schlepper folgt dem Bugfahrwerk und fährt nach dem Abkuppeln rückwärts in den freien Stand. Die Gepäckzüge nutzen den Bereich bei Stand 8. Das Spiel berücksichtigt die Flugzeuge und den Schlepper auch beim Rundgang als Hindernisse. Die Szene umfasst genau eine Ankunft und einen Start. Sie enthält keinen Funkverkehr und dient ausschliesslich der Unterhaltung.

## Prüfung der geführten Platzrunden

- `node --test tests/field-traffic.test.js tests/stand-traffic.test.js tests/obstacles.test.js tests/crew.test.js` prüft beide Standorte. Die Fälle umfassen unter anderem manuelle Eingriffe, Durchstarten, Rollhalt, verlängertes Warten, freie und besetzte Stände, Startlauf und Einfahren des Fahrwerks.
- `node tests/samedan.js` fliegt in Edge auf Port 4530 die [Runde ab S5](Samedan.md). Der Test kontrolliert den Halt vor der landenden Citation, die Freigabe von S2, die Rückkehr der TBM und die weitere Fahrt beider KI-Maschinen.
- `node tests/field-traffic.js` fliegt in Edge auf Port 4612 die vollständige Runde ab E5. Er prüft den A320 im Anflug, den Halt bei E1, das Abrollen über E3, den Stand E7 sowie den Abflug der Citation.

Für die Nachtläufe vor dem jeweiligen Test in PowerShell `$env:NIGHT='1'` setzen. Beide Tests nutzen die reguläre Flugphysik, Bedieneingaben und einen virtuellen Testpiloten. Die Simulationszeit läuft für die Prüfung schneller und verlangsamt sich beim Vorbeiflug. Für die Nahaufnahmen schaltet der Test zeitweise auf eine Beobachterkamera. Diese Kamera verändert keine Position oder Flugfreigabe.

**Edge-Protokolle der Platzrunden aus Version 0.9** · [S5 Tag](Platzverkehr-S5-Tag.json) · [S5 Nacht](Platzverkehr-S5-Nacht.json) · [E1 Tag](Platzverkehr-E1-Tag.json) · [E1 Nacht](Platzverkehr-E1-Nacht.json)

Die Protokolle erfassen jeden Phasenwechsel in Simulationssekunden. Die Felder `a` und `b` bezeichnen die Position in Metern längs und quer zur Piste, `h` die Höhe über dem Boden, `v` die Geschwindigkeit in m/s und `gear` den ausgefahrenen Fahrwerksanteil. `waiting` mit `parked: true` bezeichnet den Stillstand am Zielstand. `err` ist der WebGL-Fehlercode. Die unveränderten Testausgaben liegen unter `.playwright/`.

Im Test mit der Rollhilfe wartete die TBM in Samedan rund 47 und in Zürich rund 52 simulierte Sekunden. Abweichende Rollgeschwindigkeit und Zeitpunkt des Anhaltens verändern diese Dauer.
