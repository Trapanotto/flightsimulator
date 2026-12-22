# Vorfeldbetrieb in Zürich und Samedan

Im Startmenü **Daher TBM 960** auswählen und unter **Startposition** auf **Vorfeld Zürich** oder **Vorfeld Samedan** klicken. Nach dem Start steht die Maschine mit abgestelltem Motor und gesetzter Parkbremse am ersten Standplatz.

Für eine geführte [Platzrunde ab Stand E5](Platzrunde.md) in Zürich gibt es einen eigenen Eintrag bei der Startposition. Diese Variante führt nach der Landung zurück zum Einweiser. Die beiden freien Vorfeldstarts bleiben verfügbar.

![Auswahl des Standplatzes mit der TBM in Samedan](TBM-Standplatz.webp)

![Zwei geparkte Maschinen und Gepäckzug in Samedan](Samedan-Vorfeld.webp)

Die Vorfelder liegen im Spiel auf der Seite der Flughafengebäude. Die Kamera am Stand zeigt zur Rollgasse. In Zürich liegt die längere parallele Rollbahn auf derselben Seite der Piste wie das Vorfeld. In Samedan liegt sie jenseits der Piste.

| Spielort | Erster Standplatz | Piste | Lage im Spiel |
| --- | --- | --- | --- |
| Zürich | E5 | 16 | Beim Satellitenterminal, gegenüber der Einmündung E4 |
| Samedan | S5 | 03 | Vor den Hangars, bei der gelben Abzweigung P |

Am ersten Stand lassen sich die beweglichen Gepäckzüge beobachten. Sie fahren mit jeweils drei Anhängern und bremsen bei Annäherung des Flugzeugs. Die abgestellten Flugzeuge auf dem zweiten und vierten Stand sind eine Citation CJ4 und eine Cessna 172. Zur Orientierung im Spiel dienen grüne Mittellinienlichter, blaue Randlichter und gelbe Schilder. Flutlicht und die Bodenbeleuchtung der Abstellplätze reagieren auf die Tageszeit.

Die Rollwege und Standflächen sind eigene Entwürfe auf Grundlage des Luftbilds im Simulator. Die Schilder, Positionen und Lichtanordnungen sind fiktiv. Auf den Luftbildern sind ausserhalb der modellierten Flächen weitere Flugzeuge und Verkehrsflächen als Bildbestandteile zu sehen. Abgestellte Maschinen, Schilder, Schlepper und Bodenpersonal werden bei der [Hindernisprüfung](Hindernisse.md) berücksichtigt. Spielen lassen sich die vollständigen Platzrunden [ab E5](Platzrunde.md) und [ab S5](Samedan.md).

![Vorfeld in Zürich bei Nacht](Zuerich-Vorfeld.webp)

## Vom Standplatz in die TBM

Mit **U** vom Sitz aufstehen und über die Treppe aussteigen. Beim Rundgang bedient **E** die Tür samt Treppe. **I** führt in die Kabine, **U** direkt zurück zum Pilotensitz. Die Kamerafahrt auf den Stufen folgt einer vorgegebenen Bahn. In der Kabine und draussen funktioniert WASD. Das Cockpit am Sitz verwendet eine eigene, detailliertere Geometrie für die [Instrumente und Schalter](Flotte.md#daher-tbm-960).

![Tür und Stufen in Zürich](TBM-Einstieg.webp)

![Blick in die Kabine](TBM-Kabine.webp)

## Reproduzierbare Prüfung

`npm.cmd run ramp-test` wählt beide neuen Startpositionen im Menü, vergleicht den Ausgangspunkt mit dem Standplatz, prüft den Ausstieg und die Rückkehr zum Sitz, lässt den Motor an, rollt an und stellt die Maschine wieder ab. `npm.cmd run boarding-test` prüft zusätzlich die Türbewegung und den Wechsel durch die Kabine.

Mit `$env:TAXI='1'` erweitert `npm.cmd run ramp-test` die beiden Abläufe bis zur Pistenmittellinie. Der Testfahrer steuert in beschleunigter Simulationszeit über Leistung, Bremse und Seitensteuerung. Er läuft nur auf dem Testserver. Der Testpfad ist für das Spiel konstruiert.

| Platz | Strecke ab Stand | Grösste Abweichung vom Testpfad | Bild bei Testende |
| --- | ---: | ---: | --- |
| Zürich | 2’097,1 m | 0,65 m | [Piste 16](Zuerich-Rollweg.webp) |
| Samedan | 168,0 m | 0,79 m | [Piste 03](Samedan-Rollweg.webp) |

`node --test tests/airport.test.js` prüft die Standpositionen, die Auswahl der beiden Flughäfen, die Lampen ausserhalb der Piste und die Öffnungen für die Abzweigungen. `node tests/airport.js` lädt beide Spielorte mit einem frischen Edge-Profil auf Port 4385. Für jeden Platz entstehen vier Ansichten unter `.playwright/airport-*`. Die Prüfung benötigt Netzzugang für die Schweizer Geodaten.

## Das Gebäude hinter E5

Der neue Hangar 05 grenzt an einen zweigeschossigen Empfang mit Glasfront, Holzelementen und einem Bürotrakt mit Sonnenschutzlamellen. Bei Dunkelheit leuchten die Fenster und die Buchstaben über dem Eingang. Das Gebäude und der Standort sind frei entworfen. Die Räume lassen sich von aussen einsehen. [Abendansicht](E5-Abend.webp) · [Dachaufbauten](E5-Dach.webp). Mit `npm.cmd run lounge-test` sieben Ansichten des Gebäudes prüfen.

![Halt am Stand in Zürich](E5-Nacht.webp)

## Bodenpersonal am Standplatz

[Einweiser in Samedan](Einweiser.webp) · [Halt im Cockpit in Zürich](Zuerich-Einweiser.webp)

Fünf animierte Personen arbeiten auf jedem der beiden Vorfelder. Beim Zurückrollen auf E5 oder S5 erscheint der Einweiser im linken Teil der Frontscheibe. Die Leuchtstäbe bewegen sich gemeinsam oder einzeln, je nachdem, wie dicht die Maschine an der Mitte ihrer Stellfläche rollt. Über dem Kopf gekreuzte Stäbe markieren im Spiel den Haltepunkt. Am Start mit Blick zur Rollgasse hält der Einweiser die Stäbe unten.

Die Fahrwege der beiden Gepäckzüge lassen die Anfahrt auf den ersten Stand frei. Nähert sich das Flugzeug einer anderen Stelle der Fahrbahn, berücksichtigt der Schlepper dessen Bewegungsrichtung und bremst bei Bedarf. Bei freiem Weg beschleunigt er wieder. Die Fahrzeuge folgen einer festen Strecke. Bei absichtlichem Hineinrollen oder hoher Geschwindigkeit kann es weiterhin zu Überschneidungen kommen.

`node --test tests/crew.test.js` prüft die Einweisung, den Abstand zur Einfahrt, die Anhängerkupplungen und das Wiederanfahren. `node tests/crew.js` lädt beide Plätze in Edge auf Port 4459 und erzeugt je sieben Ansichten, darunter den Blick durch die Frontscheibe bei der Rückkehr.
