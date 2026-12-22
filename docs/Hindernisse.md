# Hindernisse und Rangieren in Trapanotto Flight Simulator 0.7

Beim Rollen mit weniger als 4,5 m/s (knapp 9 kt) stoppt das Flugzeug vor einem erkannten Hindernis. Der Hinweis nennt die getroffene Stelle. Zum Zurückschieben Schub auf Leerlauf nehmen, ganz anhalten, die Parkbremse mit **8** lösen und **Umschalt + B** halten. Dabei mit **A** und **D** lenken. Loslassen beendet die Bewegung. Beim H125 steht diese Funktion nicht zur Verfügung.

![Halt vor dem Empfang in Zürich](Hindernis-Halt.webp)

## Was einen Kontakt auslöst

- Bei den neun Flugzeugen bewegen sich vereinfachte Körper für Rumpf, Tragflächen, Leitwerk und je nach Muster Fahrwerk, Propeller, Rotor oder Triebwerke mit der Fluglage. Eine Flügelspitze kann anschlagen, obwohl die Nase frei bleibt.
- Die Engine prüft die Bewegung zwischen zwei Physikschritten gegen nahe Dreiecke. Diese stammen bei Häusern aus dem gestreamten Detailmodell. Die sichtbaren Bögen, Pfeiler und Decks der beiden [Zürcher Brücken](Altstadt.md) gehören dazu. Im Rundgang blockieren Wände den direkten Weg.
- Auf dem Vorfeld stehen eigene Kollisionskörper für Empfang, Hangar, Masten, Schilder, abgestellte Maschinen und Gepäckzüge. Bei Bodenpersonal hat der Halt Vorrang. Bewegte Objekte werden pro Bild erfasst.
- Ein schneller Aufprall löst die Schadensermittlung aus. Die Normale der getroffenen Fläche beeinflusst die erste Bewegung der Fragmente. Die Auswertung nennt Bauteil und Hindernis. [Beispiel einer Auswertung](Hindernis-Kontakt.webp).

## Wo die Grenzen liegen

Gebäudekacheln wirken ab einem Einblendwert von 78 Prozent. Bei deaktivierten Gebäuden, noch fehlenden Daten und vereinfachten Silhouetten bleiben diese Kontakte aus. Die gesonderten Vorfeldobjekte bleiben aktiv. Bäume, allgemeiner Strassen-, Schiffs- und Flugverkehr haben keine entsprechenden Kollisionskörper. Die Rollhilfe plant keine Umfahrung. Bei sehr schnellen Drehungen und bewegten Hindernissen sind Überschneidungen möglich. Bauteilbruch und Feuer sind künstlerisch gestaltet.

## Test in Edge

`npm.cmd run obstacle-test` prüft geladene Zürcher Gebäudedaten und setzt die TBM für zwei getrennte Kontaktversuche vor dem Empfang auf. Der Test legt Startlage und Geschwindigkeit fest. Die App berechnet Bewegung und Kontakt. In einem [Messlauf](Hindernisse.json) lagen für 1’137 Gebäude rund 14,1 MB Kollisionsdaten vor. Der Test fand 32 Dachkontakte. Beim langsamen Versuch mit 3,2 m/s hielt die TBM an und liess sich zurückschieben. Beim schnellen Versuch traf sie mit 42,83 m/s zuerst mit der Nase auf den Empfang. Das Spiel meldete Schadensstufe 2.

Die [Modultests](../tests/obstacles.test.js) prüfen unter anderem dünne Hindernisse, ein schräges Dach, Flügelkontakte und das Herausrollen aus einem Kontakt. Die beiden kompletten Platzrunden in [Zürich](Platzrunde.md) und [Samedan](Samedan.md) prüfen zusätzlich die freien Rollwege.
