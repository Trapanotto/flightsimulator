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

Der Wind wirkt auch am Boden auf Auftrieb, Widerstand und Fahrtanzeige. Gegenwind verkürzt die Startstrecke, Rückenwind verlängert sie. Räder und Bremsen verwenden weiterhin die Geschwindigkeit über Grund. Nach dem Abheben nimmt die Maschine die seitliche Drift innert weniger Sekunden auf.

Mit aktivierten Flughelfern nutzt der Simulator ein vereinfachtes Bewegungsmodell. Wer die Hilfe mitten im Schiebeflug einschaltet, bleibt zunächst im Modell mit drei Drehachsen, bis sich die Flugrichtung wieder an die Längsachse angenähert hat. Der H125 behält sein eigenes vereinfachtes Hubschraubermodell.

## Leistung und Referenzwerte

Schub und Widerstand stehen für alle Flächenflugzeuge in [performance.js](../src/flight/performance.js). Beide Flugmodelle verwenden dieselben Werte. Propellerschub sinkt mit der Fahrt, weil die Wellenleistung begrenzt ist. Turboprops halten ihre Leistung bis zu einer festgelegten Höhe, Kolbenmotoren verlieren sie ab Meereshöhe. Im Leerlauf bremst der Propeller. Dünne Luft verlängert die Startstrecke. Die Cessna braucht in Samedan rund die Hälfte mehr Piste als auf Meereshöhe.

Die Fahrtmesser zeigen die angezeigte Geschwindigkeit (IAS). In der Höhe liegt sie unter der wahren Geschwindigkeit. Auch die Warnung vor zu hoher Fahrt richtet sich nach ihr.

| Muster | Reise kt TAS, Spiel / Referenz | Steigen ft/min, Spiel / Referenz |
| --- | ---: | ---: |
| Daher TBM 960, 8534 m | 330 / 330 | 2004 / 2050 |
| Cessna 172, 2590 m | 125 / 124 | 735 / 730 |
| Citation CJ4, 11’280 m | 451 / 451 | 3918 / 3854 |
| Airbus A320, 11’280 m | 447 / 447 | 2675 / 2500 |
| King Air 360, 7300 m | 312 / 312 | 2521 / 2700 |
| Pitts S-2C, 2400 m | 154 / 152 | 2485 / 2700 |
| EXTRA 330LX, 2400 m | 185 / 185 | 3042 / 3200 |

Gemessen im manuellen Modus mit voller Leistung, der Steigflug nahe Meereshöhe. Die Referenzen stehen in [poh-calibration.js](../src/flight/poh-calibration.js). Für die TBM gilt der Steigwert der TBM 900. Einige Abriss- und Startstreckenwerte sind geschätzt und dort so bezeichnet.

## Messverfahren

Die Reihen sind mit `node tests/manual-flight-rates.js` reproduzierbar. Dabei laufen echte Aufrufe von `Flight.step` mit 60, 120 und 240 Schritten pro Sekunde. Für die Kräfte im manuellen Flug sind die einzelnen Rechenschritte höchstens 1/240 Sekunde lang. Der Browser verwendet 120 Simulationsschritte pro Sekunde, unabhängig von der Bildwiederholrate. Der Vergleich unten variiert den Simulationsschritt. Er ist kein Test der Grafikleistung.

Die Flüge beginnen jeweils neu, mit vollem Tank, ohne Wind und Böen. Die Startwerte und Sollgeschwindigkeiten beziehen sich auf die internen Spieldaten in [data.js](../src/data.js). Die Messroutine ändert im laufenden Manöver ausschliesslich die Steuereingaben.

* **Abheben** wird beim ersten Verlassen des Bodens auf einer ebenen Testpiste auf 424 m erfasst. Der Test erhöht die Leistung und zieht ab dem 1,06-Fachen des im Spiel hinterlegten Geschwindigkeitswerts `stall`. Die ASK 21 B beginnt ihre Tests in der Luft.
* **Steigen und Gleiten** beginnen auf 1’200 m. Ein einfacher Testpilot steuert über das Höhenruder die Geschwindigkeit an. Das Ziel liegt im Steigflug mit voller Leistung beim 1,58-Fachen und im Gleitflug mit ganz zurückgenommenem Leistungshebel beim 1,47-Fachen von `stall`. Eine virtuelle Position abseits der modellierten Thermik isoliert den Gleitflug. Der Mittelwert der Steigrate und der aus Höhenverlust und horizontaler Strecke berechnete Gleitwinkel beziehen sich auf die Sekunden 30 bis 43.
* **Rollrate** ist die höchste Drehgeschwindigkeit um die Längsachse in den ersten zwei Sekunden mit vollem rechten Querruderausschlag. Anfangsgeschwindigkeit ist das 0,84-Fache des Spielwerts `cruise`.
* **Abriss** beginnt mit 1,4-mal `stall` und zurückgenommenem Leistungshebel. Das Testprogramm erhöht die Höhenrudereingabe abhängig von Zeit und Flugbahn. Die Tabelle zeigt Geschwindigkeit und Anstellwinkel α beim Beginn der Warnung. „Freigabe“ misst hier die Zeit vom anschliessenden Nachlassen des Höhenruders bis zum Ende der Warnung. Der Höhenverlust kann weitergehen.

| Muster | Hz | Abheben m/s | Steigen m/s | Gleitwinkel ° | Rollrate °/s | Abriss m/s | α ° | Freigabe s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Daher TBM 960 | 60 | 44,67 | 10,45 | 4,58 | 90,62 | 42,34 | 14,06 | 0,72 |
| Daher TBM 960 | 120 | 44,68 | 10,45 | 4,58 | 90,61 | 42,37 | 14,02 | 0,71 |
| Daher TBM 960 | 240 | 44,69 | 10,45 | 4,58 | 90,60 | 42,38 | 13,99 | 0,71 |
| Cessna 172 Skyhawk | 60 | 29,66 | 2,94 | 6,48 | 69,89 | 27,88 | 14,19 | 0,75 |
| Cessna 172 Skyhawk | 120 | 29,67 | 2,94 | 6,48 | 69,87 | 27,88 | 14,19 | 0,75 |
| Cessna 172 Skyhawk | 240 | 29,67 | 2,94 | 6,48 | 69,87 | 27,89 | 14,15 | 0,75 |
| Cessna Citation CJ4 Gen3 | 60 | 52,02 | 17,14 | 4,31 | 83,70 | 49,34 | 12,90 | 0,72 |
| Cessna Citation CJ4 Gen3 | 120 | 52,01 | 17,14 | 4,31 | 83,69 | 49,37 | 12,86 | 0,72 |
| Cessna Citation CJ4 Gen3 | 240 | 52,02 | 17,14 | 4,31 | 83,69 | 49,37 | 12,85 | 0,72 |
| Schleicher ASK 21 B | 60 | – | – | 1,46 | 28,28 | 18,91 | 12,80 | 1,48 |
| Schleicher ASK 21 B | 120 | – | – | 1,46 | 28,28 | 18,91 | 12,79 | 1,50 |
| Schleicher ASK 21 B | 240 | – | – | 1,46 | 28,27 | 18,92 | 12,75 | 1,49 |
| Airbus A320-200 | 60 | 80,28 | 15,67 | 3,82 | 36,71 | 79,48 | 13,22 | 0,88 |
| Airbus A320-200 | 120 | 80,29 | 15,68 | 3,82 | 36,70 | 79,48 | 13,22 | 0,89 |
| Airbus A320-200 | 240 | 80,29 | 15,68 | 3,82 | 36,70 | 79,50 | 13,20 | 0,89 |
| Beechcraft King Air 360 | 60 | 53,51 | 13,08 | 5,00 | 52,27 | 50,95 | 13,54 | 0,75 |
| Beechcraft King Air 360 | 120 | 53,51 | 13,08 | 5,00 | 52,26 | 50,96 | 13,54 | 0,74 |
| Beechcraft King Air 360 | 240 | 53,50 | 13,08 | 5,00 | 52,26 | 50,96 | 13,53 | 0,75 |
| Aviat Pitts S-2C | 60 | 32,55 | 9,76 | 8,11 | 163,83 | 29,57 | 15,97 | 0,65 |
| Aviat Pitts S-2C | 120 | 32,60 | 9,77 | 8,11 | 163,81 | 29,60 | 15,91 | 0,65 |
| Aviat Pitts S-2C | 240 | 32,58 | 9,77 | 8,11 | 163,80 | 29,61 | 15,87 | 0,65 |
| EXTRA 330LX | 60 | 31,27 | 11,87 | 5,73 | 225,49 | 28,55 | 16,09 | 0,65 |
| EXTRA 330LX | 120 | 31,26 | 11,87 | 5,73 | 225,47 | 28,57 | 16,03 | 0,65 |
| EXTRA 330LX | 240 | 31,27 | 11,87 | 5,73 | 225,46 | 28,57 | 16,03 | 0,65 |

## EXTRA 330LX mit seitlichem Abriss

| Auslenkung | Hz | Abriss ab s | Differenz in Prozentpunkten | Rollrate °/s | Freigabe bei s | Steigen ab s | Höhenverlust m |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Links | 60 | 0,55 | 69,51 | 110,09 | 2,48 | 15,48 | 232,66 |
| Links | 120 | 0,55 | 69,50 | 110,16 | 2,49 | 15,48 | 232,78 |
| Links | 240 | 0,55 | 69,50 | 110,19 | 2,49 | 15,48 | 232,84 |
| Rechts | 60 | 0,55 | 69,52 | 110,03 | 2,48 | 15,48 | 232,66 |
| Rechts | 120 | 0,55 | 69,51 | 110,08 | 2,49 | 15,48 | 232,78 |
| Rechts | 240 | 0,55 | 69,52 | 110,11 | 2,49 | 15,48 | 232,84 |

Dieser zweite Test kombiniert Ziehen und Gieren bei 34 m/s Ausgangsgeschwindigkeit und 60 Prozent Leistung. Nach rund 1,42 Sekunden nimmt das Testprogramm den Ausschlag zurück, gibt einen kurzen Gegenimpuls und korrigiert die Fluglage. Die Zeiten in dieser Tabelle sind ab Manöverbeginn angegeben.

Bei 120 Hz trennen sich die Ablöseanteile der Tragflächen um rund 70 Prozentpunkte. Die Warnung endet nach rund 2,5 Sekunden. Erst nach etwa 15 Sekunden gewinnt die EXTRA wieder Höhe. Dazwischen verliert sie insgesamt rund 233 m. Bei umgekehrtem Seitenruderausschlag wechselt der stärker betroffene Flügel.

## Prüfung im Browser

Der Test `node tests/aerobatic-flight.js` wählt die EXTRA in Edge mit WebGL2 aus und steuert sie über die Tastatur. Beim Flug über Interlaken erreichte sie in der Rolle 225,95°/s. Bei einem zweiten Start lag die gemessene Höhe in Rückenlage im Looping rund 225 m über der Ausgangshöhe. Beide Manöver verliefen ohne Aufprall oder gemeldeten WebGL-Fehler. Die Screenshots entstehen lokal unter `.playwright/extra-roll-manual.jpg` und `.playwright/extra-loop-manual.jpg`.

Die [automatisierten Prüfungen](../tests/rigid-flight.test.js) hinterlegen je Flugzeug eigene Vergleichswerte für Abheben, Steigen, Gleiten, Rollen und den Beginn der Abrisswarnung. Der Toleranzbereich von fünf Prozent dient dazu, unbeabsichtigte Änderungen am Spielverhalten zu erkennen.

## Grenzen

Die Tragflächenabschnitte und Leitwerke verwenden vereinfachte Kraftkennlinien. Der Einfluss des Propellerstrahls ist angenähert. Trudeln, rückwärtige Anströmung, Strukturgrenzen und extreme Lastwechsel sind nicht anhand realer Messflüge validiert. Bei extremen Zuständen begrenzt die Simulation Geschwindigkeiten und Drehraten. Beladung und Tanklage sind vorgegeben. Am Boden wirken zusammengefasste Radkräfte, die keine unabhängige Feder- und Bremskraft pro Fahrwerksbein abbilden.
