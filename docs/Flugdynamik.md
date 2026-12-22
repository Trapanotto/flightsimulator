# Flugdynamik in Trapanotto Flight Simulator 0.7

**Die acht Flächenflugzeuge starten standardmässig im manuellen Modus.** Mit **L** wechselst du zwischen **MAN** und **STAB**. Dein Browser speichert die Wahl für die Flächenflugzeuge und den H125 getrennt. In der EXTRA 330LX zeigt das Instrumentenbrett im manuellen Modus „MAN“. Hier rollt das Flugzeug nach dem Loslassen noch kurz weiter. Bei langsamer Fahrt und gleichzeitigem Ziehen und Gieren kann ein Flügel früher als der andere an Auftrieb verlieren. Die Rollbewegung kann dann trotz neutraler Querruder weitergehen.

In der Aussenansicht zeigt **BANK** die aktuelle Schräglage mit L für links und R für rechts. Beim Loslassen kehren die Steuerflächen in ihre Neutralstellung zurück. Die Rollrate klingt ab. Die Schräglage ändert sich weiter mit Luftströmung und Fluglage. Eine Kurve beendest du mit einer dosierten Eingabe in Gegenrichtung. In **STAB** richtet die Rollhilfe die Maschine bei neutralen Eingaben wieder auf.

Für kleine Korrekturen tippe im manuellen Flug die Pfeiltaste kurz an. Mit längerem Tastendruck steigt der Ausschlag für das Querruder innerhalb von 0,22 Sekunden auf den vollen Wert. Bei der Maus reagieren kleine Bewegungen um die Mitte feiner. Bei vollem Ausschlag bleibt der gesamte Steuerbereich verfügbar.

Die folgenden Werte beschreiben ausschliesslich das Spiel. Die Parameter sind für ein glaubwürdiges Fluggefühl abgestimmt. Sie eignen sich weder für reale Flugplanung noch für Flugausbildung.

[EXTRA in der Rolle](EXTRA-Rolle.webp) · [Rückenlage im Looping](EXTRA-Looping.webp)

## Was die Simulation berechnet

Alle acht Flächenflugzeuge besitzen im manuellen Flug eigene Trägheitsmomente um Längs-, Quer- und Hochachse. Kraftstoffverbrauch verändert Masse, Schwerpunkt und Trägheit. Die Steuerflächen reagieren mit den bereits im Spiel vorhandenen Stellzeiten. Die Kräfte und Momente bestimmen anschliessend die Bewegung. Die drei Drehgeschwindigkeiten sind gekoppelt. Das Flugzeug kann auch bei senkrechter Flugbahn weiter um seine eigenen Achsen drehen.

Jede Tragfläche besteht für die Kraftberechnung aus zwei Abschnitten. Für jeden Abschnitt zählen die örtliche Anströmung, Roll- und Gierrate, der Querruderausschlag und die dort bereits abgelöste Strömung. Beim erneuten Anlegen klingt die Ablösung langsamer ab als beim Überziehen. Die Warnung setzt ein, sobald der gewichtete Ablöseanteil eines Flügels 39 Prozent überschreitet. Sie endet, sobald beide Flügel unter 19 Prozent liegen.

Die Wirkung der Leitwerke hängt von Anstell- und Schiebewinkel, Hebelarmen und Geschwindigkeit ab. Der Bodeneffekt erhöht in geringer Höhe leicht den Auftrieb und reduziert den induzierten Widerstand. Beim manuellen Rollen teilen sich Bremsen und Lenken die verfügbare Bodenhaftung, die auf nasser Piste und bei sinkender Radlast nachlässt.

Mit aktivierten Flughelfern nutzt der Simulator ein vereinfachtes Bewegungsmodell. Wer die Hilfe mitten im Schiebeflug einschaltet, bleibt zunächst im Modell mit drei Drehachsen, bis sich die Flugrichtung wieder an die Längsachse angenähert hat. Der H125 behält sein eigenes vereinfachtes Hubschraubermodell.

## Messverfahren

Die Reihen sind mit `node tests/manual-flight-rates.js` reproduzierbar. Dabei laufen echte Aufrufe von `Flight.step` mit 60, 120 und 240 Schritten pro Sekunde. Für die Kräfte im manuellen Flug sind die einzelnen Rechenschritte höchstens 1/240 Sekunde lang. Der Browser verwendet 120 Simulationsschritte pro Sekunde, unabhängig von der Bildwiederholrate. Der Vergleich unten variiert den Simulationsschritt. Er ist kein Test der Grafikleistung.

Die Flüge beginnen jeweils neu, mit vollem Tank, ohne Wind und Böen. Die Startwerte und Sollgeschwindigkeiten beziehen sich auf die internen Spieldaten in [data.js](../src/data.js). Die Messroutine ändert im laufenden Manöver ausschliesslich die Steuereingaben.

* **Abheben** wird beim ersten Verlassen des Bodens auf einer ebenen Testpiste auf 424 m erfasst. Der Test erhöht die Leistung und zieht ab dem 1,06-Fachen des im Spiel hinterlegten Geschwindigkeitswerts `stall`. Die ASK 21 B beginnt ihre Tests in der Luft.
* **Steigen und Gleiten** beginnen auf 1’200 m. Ein einfacher Testpilot steuert über das Höhenruder die Geschwindigkeit an. Das Ziel liegt im Steigflug mit voller Leistung beim 1,58-Fachen und im Gleitflug mit ganz zurückgenommenem Leistungshebel beim 1,47-Fachen von `stall`. Eine virtuelle Position abseits der modellierten Thermik isoliert den Gleitflug. Der Mittelwert der Steigrate und der aus Höhenverlust und horizontaler Strecke berechnete Gleitwinkel beziehen sich auf die Sekunden 30 bis 43.
* **Rollrate** ist die höchste Drehgeschwindigkeit um die Längsachse in den ersten zwei Sekunden mit vollem rechten Querruderausschlag. Anfangsgeschwindigkeit ist das 0,84-Fache des Spielwerts `cruise`.
* **Abriss** beginnt mit 1,4-mal `stall` und zurückgenommenem Leistungshebel. Das Testprogramm erhöht die Höhenrudereingabe abhängig von Zeit und Flugbahn. Die Tabelle zeigt Geschwindigkeit und Anstellwinkel α beim Beginn der Warnung. „Freigabe“ misst hier die Zeit vom anschliessenden Nachlassen des Höhenruders bis zum Ende der Warnung. Der Höhenverlust kann weitergehen.

| Muster | Hz | Abheben m/s | Steigen m/s | Gleitwinkel ° | Rollrate °/s | Abriss m/s | α ° | Freigabe s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Daher TBM 960 | 60 | 36,53 | 17,57 | 4,79 | 91,20 | 33,50 | 14,04 | 0,68 |
| Daher TBM 960 | 120 | 36,49 | 17,57 | 4,79 | 91,19 | 33,50 | 14,04 | 0,69 |
| Daher TBM 960 | 240 | 36,49 | 17,57 | 4,79 | 91,19 | 33,51 | 14,02 | 0,69 |
| Cessna 172 Skyhawk | 60 | 26,46 | 6,94 | 5,19 | 69,98 | 24,25 | 14,28 | 0,75 |
| Cessna 172 Skyhawk | 120 | 26,45 | 6,94 | 5,19 | 69,96 | 24,27 | 14,21 | 0,74 |
| Cessna 172 Skyhawk | 240 | 26,47 | 6,94 | 5,19 | 69,96 | 24,27 | 14,21 | 0,75 |
| Cessna Citation CJ4 Gen3 | 60 | 52,99 | 29,39 | 3,71 | 83,79 | 49,44 | 12,83 | 0,70 |
| Cessna Citation CJ4 Gen3 | 120 | 52,94 | 29,39 | 3,71 | 83,79 | 49,44 | 12,83 | 0,71 |
| Cessna Citation CJ4 Gen3 | 240 | 52,93 | 29,39 | 3,71 | 83,79 | 49,44 | 12,83 | 0,71 |
| Schleicher ASK 21 B | 60 | – | – | 1,39 | 28,30 | 18,92 | 12,76 | 1,48 |
| Schleicher ASK 21 B | 120 | – | – | 1,39 | 28,29 | 18,92 | 12,75 | 1,49 |
| Schleicher ASK 21 B | 240 | – | – | 1,39 | 28,29 | 18,92 | 12,75 | 1,50 |
| Airbus A320-200 | 60 | 68,35 | 24,31 | 3,16 | 37,79 | 65,90 | 13,27 | 0,90 |
| Airbus A320-200 | 120 | 68,31 | 24,31 | 3,16 | 37,79 | 65,92 | 13,25 | 0,89 |
| Airbus A320-200 | 240 | 68,33 | 24,31 | 3,16 | 37,79 | 65,93 | 13,24 | 0,90 |
| Beechcraft King Air 360 | 60 | 45,81 | 18,24 | 5,61 | 53,12 | 42,73 | 13,60 | 0,73 |
| Beechcraft King Air 360 | 120 | 45,82 | 18,24 | 5,61 | 53,11 | 42,73 | 13,60 | 0,74 |
| Beechcraft King Air 360 | 240 | 45,84 | 18,24 | 5,61 | 53,11 | 42,75 | 13,58 | 0,74 |
| Aviat Pitts S-2C | 60 | 32,16 | 11,89 | 9,12 | 164,22 | 29,07 | 15,85 | 0,63 |
| Aviat Pitts S-2C | 120 | 32,15 | 11,89 | 9,12 | 164,20 | 29,07 | 15,84 | 0,64 |
| Aviat Pitts S-2C | 240 | 32,14 | 11,89 | 9,12 | 164,19 | 29,07 | 15,84 | 0,64 |
| EXTRA 330LX | 60 | 32,15 | 23,67 | 5,15 | 226,06 | 28,64 | 16,01 | 0,65 |
| EXTRA 330LX | 120 | 32,12 | 23,67 | 5,15 | 226,04 | 28,64 | 16,01 | 0,65 |
| EXTRA 330LX | 240 | 32,16 | 23,67 | 5,15 | 226,04 | 28,64 | 16,01 | 0,65 |

## EXTRA 330LX mit seitlichem Abriss

| Auslenkung | Hz | Abriss ab s | Differenz in Prozentpunkten | Rollrate °/s | Freigabe bei s | Steigen ab s | Höhenverlust m |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Links | 60 | 0,55 | 70,31 | 114,26 | 2,52 | 12,07 | 208,41 |
| Links | 120 | 0,56 | 70,31 | 114,27 | 2,52 | 12,06 | 208,43 |
| Links | 240 | 0,55 | 70,30 | 114,27 | 2,52 | 12,06 | 208,44 |
| Rechts | 60 | 0,55 | 70,32 | 114,26 | 2,52 | 12,07 | 208,41 |
| Rechts | 120 | 0,56 | 70,32 | 114,27 | 2,52 | 12,06 | 208,43 |
| Rechts | 240 | 0,55 | 70,32 | 114,27 | 2,52 | 12,06 | 208,44 |

Dieser zweite Test kombiniert Ziehen und Gieren bei 34 m/s Ausgangsgeschwindigkeit und 38 Prozent Leistung. Nach rund 1,42 Sekunden nimmt das Testprogramm den Ausschlag zurück, gibt einen kurzen Gegenimpuls und korrigiert die Fluglage. Die Zeiten in dieser Tabelle sind ab Manöverbeginn angegeben.

Bei 120 Hz trennen sich die Ablöseanteile der Tragflächen um rund 70 Prozentpunkte. Die Warnung endet nach 2,52 Sekunden. Erst nach etwa 12 Sekunden gewinnt die EXTRA wieder Höhe. Dazwischen verliert sie insgesamt rund 208 m. Bei umgekehrtem Seitenruderausschlag wechselt der stärker betroffene Flügel.

## Prüfung im Browser

Der Test `node tests/aerobatic-flight.js` wählt die EXTRA in Edge mit WebGL2 aus und steuert sie über die Tastatur. Beim Flug über Interlaken erreichte sie in der Rolle 225,95°/s. Bei einem zweiten Start lag die gemessene Höhe in Rückenlage im Looping rund 225 m über der Ausgangshöhe. Beide Manöver verliefen ohne Aufprall oder gemeldeten WebGL-Fehler. Die Screenshots entstehen lokal unter `.playwright/extra-roll-manual.jpg` und `.playwright/extra-loop-manual.jpg`.

Die [automatisierten Prüfungen](../tests/rigid-flight.test.js) hinterlegen je Flugzeug eigene Vergleichswerte für Abheben, Steigen, Gleiten, Rollen und den Beginn der Abrisswarnung. Der Toleranzbereich von fünf Prozent dient dazu, unbeabsichtigte Änderungen am Spielverhalten zu erkennen.

## Grenzen

Die Tragflächenabschnitte und Leitwerke verwenden vereinfachte Kraftkennlinien. Der Einfluss des Propellerstrahls ist angenähert. Trudeln, rückwärtige Anströmung, Strukturgrenzen und extreme Lastwechsel sind nicht anhand realer Messflüge validiert. Bei extremen Zuständen begrenzt die Simulation Geschwindigkeiten und Drehraten. Beladung und Tanklage sind vorgegeben. Am Boden wirken zusammengefasste Radkräfte, die keine unabhängige Feder- und Bremskraft pro Fahrwerksbein abbilden.
