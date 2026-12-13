# Trapanotto Flight Simulator · Entwicklungsplan

Trapanotto Flight Simulator 0.9 ist ein Schweizer Flugsimulator für Desktopbrowser mit eigener WebGL2-Engine. Als Nächstes müssen Anflüge auch bei verspäteten Daten berechenbar bleiben. Danach folgen die Nahansicht am Boden, differenzierte Cockpits und ein zusammenhängender Flugbetrieb.

[Bedienung](README.md) · [Flugzeugdaten](docs/Flotte.md) · [Vergleich mit Microsoft Flight Simulator 2024](docs/Vergleich.md)

## Stand der Version 0.9

Die [Flugplanung](docs/Flugplanung.md) verbindet Start, Streckenflug, Umleitung, Anflug und Abstellen. Die vier Vorschläge lassen sich mit bis zu 24 eigenen Zwischenpunkten pro Strecke ändern. Ein lokales Flugbuch enthält die letzten 40 abgeschlossenen Reisen. Für die TBM stehen in Zürich und Samedan Rollwege bis zum Stand zur Verfügung.

![Geplanter Alpenflug mit Oberalp, Lukmanier und Maloja](docs/Flugplanung.jpg)

Die [Skyhawk](docs/Skyhawk.md) hat eine bewegliche Tür und einen geführten Einstieg über den Tritt. TBM und Skyhawk behalten ihre Anzeigen in der Kabine. In beiden [Platzrunden](docs/Platzverkehr.md) teilen sich zwei Maschinen, die eigene TBM und ein Schlepper das Vorfeld. Die [Alpenfront](docs/Wetterfront.md) bewegt sich über ein grösseres Gebiet und bezieht die örtliche Talhöhe ein.

**Prüfungen vom 12. Dezember 2026.** Im abschliessenden lokalen Lauf bestanden 170 Tests. Fünf Live-Tests waren deaktiviert. Build und Formatprüfung gelangen. In Edge erreichte die TBM mit [vereinfachtem Testgelände](docs/Browserflug-09.json) nach 212,77 km und elf Wegpunkten den Stand S5 mit 0,73 m Abstand zum Zielpunkt. Der Browser speicherte die Ankunft im Flugbuch. Im getrennten [Physiktest](docs/Reiseflug-09.json) ergaben sich 212,78 km und ebenfalls 0,73 m. Weitere Browserprüfungen deckten beide Einstiege, die Wetterübergänge und die zwei Platzrunden jeweils bei Tag und Nacht ab.

**Offene Prüfung.** Ein früherer Lauf mit 169 bestandenen Tests einschliesslich Live-Daten endete im anschliessenden Browser-Starttest mit einer Zeitüberschreitung. Die vollständige Prüfreihe blieb offen. Beim beschleunigten Langstreckentest mit Streaming antwortete der Geodienst im Verlauf mit HTTP 403. Die Anfragen wurden gestoppt. Mit dem verfügbaren groben Höhenmodell setzte die TBM vor der Schwelle auf. Seit dem Vorfall werden die ersten Pistenkacheln priorisiert. Im [Test mit verspäteter Kachel](docs/Anflug-Verzoegerung.json) pausierte das Spiel 1’797 m vor der Schwelle und setzte den Flug nach dem Nachladen fort. Der erfolgreiche [Offline-Testflug](docs/Ankunft-Testflug.jpg) lässt keine Aussage zur Zuverlässigkeit der Live-Ankunft zu.

[Zu den nächsten Ausbaustufen](#nächste-ausbaustufen)

## Rückblick auf Version 0.8

Die [Skyhawk](docs/Skyhawk.md) hat einen Pilotensitz mit 14 Rundinstrumenten, eigenen Bedienelementen und einem simulierten Bordnetz. Bei der TBM begegnet man in den beiden [Platzrunden](docs/Platzverkehr.md) einer landenden Maschine. Am Rollhalt lässt sich die Weiterfahrt vormerken. Die KI räumt die Piste oder startet bei einem Konflikt durch.

![Landende Citation vor der TBM am Rollhalt in Samedan](docs/S2-Tag.jpg)

Die [Alpenfront](docs/Wetterfront.md) verbindet lokal wechselnden Niederschlag, Wolken, Wind, Sicht, Ton und einen Regenbogen. Die [drei Szenen](docs/Flugideen.jpg) bringen den Piloten unmittelbar zum See, über die Altstadt oder ins Engadin. [Trams, Fussgänger und Boote](docs/Altstadt.md) beleben die Zürcher Limmat. Die Gebäude blenden über dem bereits sichtbaren Stadtbild ein.

**Prüfungen vom 12. Dezember 2026.** 149 bestandene Modultests einschliesslich Live-Geodaten, Produktionsbuild, zwölf Standardprüfungen in Edge und Formatprüfung. Beim 180°-Schwenk blieben 210 von 210 erfassten Kacheln geladen. Die zusätzlichen Tests decken 14 Zürcher Stadtansichten, die [Fassaden im Anflug](docs/Fassadenwechsel.json), beide Cockpits, 16 Wetteransichten, den Durchflug der Front, Wetterkarte und Szenenauswahl ab. Die TBM kehrte beim [Nachtflug in Zürich](docs/E5-Nacht-08.json) und bei allen drei [Flügen in Samedan](docs/Samedan.md) mit 0,72 bis 0,73 m Abstand zum Zielpunkt an den Stand zurück. Die Platzrunden sind automatisierte und zeitlich beschleunigte Flüge.

[Zu den nächsten Ausbaustufen](#nächste-ausbaustufen)

## Rückblick auf Version 0.7

Die [Platzrunde in Samedan](docs/Samedan.md) verbindet Vorfeld, Piste und sechs Flugabschnitte zu einem Talflug. Im [Nachtflug ab Zürich](docs/Platzrunde.md) und bei den drei Testflügen im Engadin hielt die Rollhilfe innerhalb eines Meters vom Ziel. Flugzeuge und Personen reagieren auf [Hindernisse](docs/Hindernisse.md). Die Bewegungen der acht Flächenflugzeuge im manuellen Modus entstehen aus [Kräften und Drehmomenten](docs/Flugdynamik.md).

Beim [Flug über Zürich](docs/Altstadt.md) sind vier Kirchen, die Limmat und zwei Brücken aus der Nähe erkennbar. Der Wechsel zu detaillierten Dächern verteilt sich auf mehr Bilder. Für die [Wasseroberfläche](docs/Spiegelungen.md) berechnet die zweite Kamera beide Wolkenschichten und Talnebel. Der zusätzliche Aufwand ist auf Ultra bei Nacht besonders spürbar.

**Prüfungen vom 12. Dezember 2026.** 127 Modultests einschliesslich Live-Daten, der Produktionsbuild, die zwölf Standardprüfungen in Edge und die Formatprüfung waren erfolgreich. Beim 180°-Schwenk über dem Zürichsee blieben in diesem Lauf alle 199 erfassten Detailkacheln erhalten. Ergänzende Browserprüfungen umfassen die Platzrunden, die manuell gesteuerte EXTRA, Gebäudekontakte, neun Altstadtansichten, den isolierten Dachvergleich und die Spiegelungen. Ein Vergleichsflug in einer installierten MSFS-Version und ein Abgleich der Flugdynamik mit Flugmessdaten stehen aus.

[Zu den nächsten Ausbaustufen](#nächste-ausbaustufen)

## Rückblick auf Version 0.6

Die [Platzrunde ab E5](docs/Platzrunde.md) verbindet den Rundgang, den Kaltstart, gut zwei Kilometer Rollweg, sechs Flugabschnitte, die Landung, das Einweisen und das Abstellen. Die mit **Z** zuschaltbare Rollhilfe hält vor der Piste und übergibt bei einem Lenkeingriff. Karte, Cockpit und Bodenpfeile verwenden denselben Weg.

![Rückkehr zum beleuchteten Stand E5 in Zürich](docs/E5-Nacht.jpg)

Zürich hat ein neu gestaltetes Empfangsgebäude mit Hangar. Je fünf Personen beleben die [Vorfelder in Zürich und Samedan](docs/Flugplatz.md). Die [Bodeneffekte](docs/Gischt.jpg) reagieren auf Geschwindigkeit, Nässe und Wind. Die [Hörprobe](docs/Vorfeld-Klang.wav) gibt die Türmechanik, die Drehzahl des Antriebs und den Übergang zur Aussenansicht wieder.

**Prüfung der Version 0.6 am 12. Dezember 2026.** 93 Modultests einschliesslich der Live-Daten, der Produktionsbuild und die zwölf Standardprüfungen in Edge waren erfolgreich. Die vier [Flugprotokolle](docs/Platzrunde.md#prüfprotokoll) dokumentieren die Rückkehr nach rund 26,5 km bei Tag, Regen und Nacht. Der Testpilot steuert im beschleunigten Browserlauf. Unabhängig davon wurden die Bodenmannschaft in 14 Ansichten, der neue Empfang in sieben Ansichten sowie neun Szenen zu Bodeneffekten geprüft. Die Audioprüfung erfasst das Ausgangssignal im Browser. Ein vollständiger manueller Vergleich auf verschiedenen Rechnern bleibt offen.

## Frühere Messungen für Version 0.5

Vier Bereiche sind seit 0.4 weitergekommen. Die [Stadtansicht](docs/Stadtflug.md) verbindet Luftbilder und detaillierte Häuser über vereinfachte Gebäude. Die [TBM 960](docs/Flotte.md#daher-tbm-960) hat drei Bildschirme, einen ziehbaren Leistungshebel, ein simuliertes Bordnetz und einen animierten Einstieg. In [Zürich und Samedan](docs/Flugplatz.md) lässt sich der Flug am Standplatz beginnen. Eine tiefe zweite Wolkenschicht, überarbeitete Wolkenunterseiten und [Talnebel](docs/Samedan-Nebel.jpg) verändern den Eindruck im Engadin.

Die Gesamtprüfung hat 72 Modultests mit Live-Daten, den Produktionsbuild und zwölf Browserprüfungen bestanden. Auf dem Testserver erreichte die TBM ab Standplatz in Zürich nach 2’097,1 m und in Samedan nach 168,0 m die Pistenmittellinie. Die getrennt gestartete Übungsrunde führte in Zürich durch sechs Wegpunkte zur Landung mit 561 ft/min und zum Abstellen. Die beiden Strecken sind seit 0.6 zu einer durchgehenden Runde in Zürich verbunden.

Die [Messwerte](docs/Stadtflug.md) dokumentieren das Nachladen der Stadtmodelle. Die zwölf Stadtflüge zeigen, dass alle 2’060 beim Schwenk gezählten Detailkacheln erhalten blieben. Bei 44 späten Detailpaketen auf gedrosselten Verbindungen waren die vereinfachten Gebietskacheln bereits eingeblendet. Ein einzelnes Bild benötigte im längsten Fall 180,5 ms. Die vollständigen Messungen stehen im [Stadtflugbericht](docs/Stadtflug.md).


## Funktionsumfang in 0.9

| Bereich | Spielbar und geprüft | Offen |
| --- | --- | --- |
| Flotte | Neun reale Vorbilder, bewegliche Steuerflächen, passende Antriebe und Fahrwerke, Kaltstart für motorisierte Muster, eigenständige Cockpits in TBM und C172 | Bedienabläufe für sieben weitere Muster, Einstieg und durchgehende Innenmodelle ausserhalb von TBM und Skyhawk |
| Steuerung | Acht Flächenflugzeuge mit Trägheit um drei Achsen, Auftriebsverlust pro Flügelabschnitt, Masse, Schwerpunkt und Bodeneffekt im manuellen Flug | Kalibrierung mit Messdaten, einzelne Lastpositionen, radweise Bodenkräfte, Rotorströmung |
| Pilot | Rundgang und Aussteigen im Stand, begehbare Innenräume, Sprung mit manuellem oder assistiertem Schirm, Gehen nach der Landung | Durchgehende Figur, frei begehbare Treppe und vollständige Interaktion mit dem Flugzeug |
| Atmosphäre | Zwei Wolkenschichten, Talnebel, ziehende Schauer, Regenbogen, Gewitter, Nacht, Lichter, Geländeschatten, 171 Seeobjekte mit Ufermasken und gespiegelter Umgebung | Unabhängige Wettergebiete, flächendeckendes Talmodell, Live-Wetter, durchgängige Wasserphysik |
| Stadt | Gebäudebezogene Farben und Materialien, Dachaufbauten, beleuchtete Fenster und Vorausladen mit weichen Übergängen, vier Zürcher Kirchen, zwei Brücken, Fluss und Stege, Kollisionen an Detailmodellen | Einzelne Kontursprünge, weitere ortstypische Fassaden und Brücken, Anschluss an die Uferwege |
| Bewegung | Eigene und fremde Kondensstreifen, simulierter Flugverkehr, Autos, Schiffe, Trams, Fussgänger, zwei KI-Szenarien mit Landung, Rollweg, Pushback und Start, reagierende Gepäckzüge, Einweiser und parkende Flugzeuge | Kreuzungen, weitere Brückendecks, Fahrpläne, dynamische Rollfreigaben und Funk |
| Klang | Lastabhängige Stereosynthese, Tür, Treppe, Fahrwerk, Bremsen, Kabinendämpfung, Vorbeiflug, Regen und Donner, getrennte Lautstärken | Aufnahmen je Antrieb und Lastzustand, akustische Reflexionen |
| Reise | Neun Flugplätze, vier Vorschläge, Wegpunkte, Höhenprofil, Tank und Zuladung, Umleitung und Flugbuch | Realistische Reserven, Funk- und Anflugverfahren, belastbare Ankunft bei langsamer Verbindung |
| Kontakt | Beim schweren Aufprall zerfällt das tatsächliche Aussenmodell. Rotation, Abprallen, Rutschen, Staub, Funken und ein treibstoffabhängiger Feuerball werden sichtbar. | Die Bauteile sind starre Gruppen. Materialbruch, Kraftstoffverteilung und Feuerverlauf sind künstlerisch vereinfacht. |

### Frühere Messungen für Version 0.4 am 12. Dezember 2026

**Zürichsee** auf Hoch, mit festem Blick vom See in Richtung Stadt. Ein Durchlauf lud 2’889 Gebäude in 210 Kacheln. Bei einer 180°-Drehung mit Rückkehr nach 1,13 Sekunden blieben 210 von 210 vollständig eingeblendeten Kacheln erhalten. Das ist eine Prüfung der Wiederverwendung. Beim ersten Laden über ein langsames Netz kann ein Quartier weiterhin verspätet erscheinen. Die Grenzen von 94, 210 und 346 Kacheln für Leistung, Hoch und Ultra betreffen die laufende Auswahl. Der Zwischenspeicher hält zusätzlich zuletzt sichtbare Kacheln für Kurven und Übergänge.

**Anflug zur Innenstadt** mit der Testkamera in Edge ohne sichtbares Browserfenster, RTX 3080, vorhandenes Browserprofil und 16 Sekunden Messzeit. Die Kamera bewegt sich mit 105 m/s auf die Stadt zu. Die Entfernungen sind horizontal vom Standort zur Mitte der neu hinzugekommenen Kachel gemessen. Der Wert sagt nichts darüber aus, ob einzelne Gebäude durch andere verdeckt sind.

| Durchlauf | Kacheln neu | Nächste beim Eintreffen | Unter 450 m | Median | 95. Perzentil | Maximum |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Hoch, 1190 × 724 vor der Anpassung am Stadtrand | 160 | 1105 m | 0 | 6,9 ms | 9,1 ms | 61,3 ms |
| Ultra, 2560 × 1440 vor der Anpassung am Stadtrand | 207 | 1292 m | 0 | 14,5 ms | 21,9 ms | 28,8 ms |
| Ultra, nach Anpassung der Reichweite | 202 | 1328 m | 0 | 9,1 ms | 25,9 ms | 589 ms |
| Ultra, mit begrenztem Fortschritt pro Bild | 209 | 1346 m | 0 | 7,8 ms | 14 ms | 24,6 ms |

Im dritten Durchlauf trat ein langer Aussetzer auf. Seine Ursache bleibt offen. Die Zeit für die Übergänge läuft jetzt pro Bild maximal 70 ms weiter. Der Einblendwert pro Kachel ändert sich um höchstens acht Prozentpunkte pro Renderbild. Im letzten Durchlauf mit 1874 Bildintervallen erfasste die Prüfung 0 Sprünge von mehr als 16 Prozentpunkten zwischen zwei Stichproben. Die Prüfung erfasst den Übergang der Kachel, keine Pixelunterschiede der gesamten Szene. Ein erneuter Test mit leerem Browserprofil und begrenzter Bandbreite steht aus.

[Anflug in 1440p](docs/Zuerich-Anflug.jpg) · [Ufer bei Tag](docs/Zuerichsee-Tag.jpg) · [Quartier im Tiefflug](docs/Zuerich-Quartier.jpg) · [Nacht](docs/Zuerichsee-Nacht.jpg) · [Wolkentürme](docs/Wolkentuerme.jpg) · [Verkehr](docs/Kondensstreifen.jpg) · [Hörprobe](docs/Klangprobe.wav)

**Flugzeuge** im rechtwinkligen Blick auf die Markierung. Die Bildprüfung in Edge ergab auf der Tragfläche [283 × 283 Pixel](docs/Schweizerkreuz.jpg), am Seitenleitwerk 196 × 197 Pixel. Bei schrägem Blick verkürzt die Perspektive die sichtbaren Arme. [Tragfläche](docs/Tragflaeche.jpg) · [Fahrwerk](docs/Fahrwerk.jpg) · [Triebwerk](docs/Triebwerk.jpg)

**Funktionsprüfung** mit 57 erfolgreichen Modultests einschliesslich der Live-Prüfungen, Produktionsbuild und zwölf Browserprüfungen. Die zusätzliche Szenenfolge prüfte 13 Kombinationen aus Höhe, Ort, Wetter und Qualitätsstufe. Die beschleunigte Übungsrunde erreichte alle sechs Wegpunkte, die Auswertung und das Abstellen. Der aufgezeichnete Durchlauf ergab eine Sinkrate von 572 ft/min und einen auf 0,0 m gerundeten Abstand von der Mittellinie. Der letzte Eingriff an der Fernsicht wurde anschliessend mit Modultests, Build und erneutem Zürichsee-Test geprüft.

**Prüfablauf** mit `$env:LIVE='1'` und `npm.cmd run verify`. Die Szenenfolge über dem Brienzersee läuft separat mit `npm.cmd run scenery-test`. Für das Nachladen im schnellen Tiefflug gibt es `$env:FLYOVER='1'` und `npm.cmd run night-test`. Ergebnisse und Bilddateien entstehen lokal, die Flugsteuerung für die Messfahrten ist nur auf dem Testserver aktiv.

[Auswahl](docs/Interlaken.jpg) · [Seeüberflug](docs/Brienzersee.jpg) · [Kabine](docs/Kabine.jpg) · [Fallschirm](docs/Fallschirm.jpg) · [Aufprall](docs/Aufprall.jpg) · [Endanflug](docs/Endanflug.jpg) · [Abgestellt](docs/Abgestellt.jpg)

## Nächste Ausbaustufen

Die Reihenfolge ist ein Vorschlag. Jede Stufe endet mit einem wiederholbaren Flug und Aufnahmen aus der Anwendung.

| Priorität | Arbeit | Kriterium für die Abnahme |
| --- | --- | --- |
| 1 · Bodenauflösung und Datenlast | Die verbleibende Piste und Rollwege in die Prüfung einbeziehen. Hintergrunddaten drosseln, den Datenverbrauch und den verfügbaren Cache sichtbar machen. Längere Ausfälle und wiederholte Unterbrechungen lokal nachstellen. | Bei simuliertem Verbindungsverlust in 5, 2 und 0,5 km Entfernung weder unvermittelte Höhenwechsel noch unbemerkte Landung auf grobem Ersatzgelände. Den Flug mit echten Geodaten erst bei wieder verfügbarem Dienst in normaler Zeit prüfen. |
| 2 · Stadt und Ufer | Den Übergang von der Ufermauer zu Stegen, Gleisanschlüssen und Gehwegen schliessen. Eine zweite Altstadt mit ortstypischen Fassaden anlegen. Auf verspätete Gebäudepakete reagieren. | Erneut unter gedrosselter Verbindung fliegen. Zusätzlich zum kontrollierten Bildtest tatsächliche Paketankünfte, Einzelbilder, Schatten und die Spiegelkamera synchron protokollieren. |
| 3 · Cockpits | Den Übergang zwischen freier Kamera und Sitz in TBM und Skyhawk glätten. Dachschalter, Scheibenreflexe und Kabinenlicht ausarbeiten. Für die CJ4 ein erstes zweistrahliges System mit getrennten Anlassern entwickeln. | Ohne Kamerasprung vom Vorfeld an den Pilotensitz gelangen. Schalter und Kontrolllampen müssen beim Sitzwechsel und während eines Stromausfalls konsistent bleiben. |
| 4 · Zürich und Samedan | Die Ankünfte und Abflüge auch in geplante Reisen einbinden. Freigaben dynamisch nach Belegung und Ankunftszeit vergeben. Gegenrichtung und Seitenwind einbeziehen. | Zwei KI-Flüge und der Nutzer teilen sich eine Piste. Warten, Durchstarten und Weiterrollen funktionieren auch bei verspäteter Ankunft und nach manuellem Eingriff. |
| 5 · Flugdynamik | Teilflächen und Drehmomente mit belastbaren Leistungsdaten vergleichen. Radkräfte entkoppeln und den H125 um Rotorträgheit und Bodeneffekt erweitern. | Für jedes Muster Quelle, Bedingungen, Abweichung und Unsicherheit der Vergleichswerte protokollieren. Wiederholte Tests bei 60, 120 und 240 Physikschritten sowie unter Seitenwind. |
| 6 · Wetter und Ton | Nebelgrenzen mit einem flächigen Höhenmodell auch zwischen den bekannten Talpunkten prüfen. Nächtliche Reflexionen beschleunigen. Scheibenwischer, Motoraufnahmen und akustische Reflexionen einbinden. | Einen Flug über zwei Täler aufzeichnen. Tropfen, Sicht, Wind, Radarbild und Ton stimmen räumlich überein. Ein Ausfall einer späteren Live-Quelle lässt die Simulation weiterlaufen. |
| 7 · Flugplanung und Aufgaben | Steigflug, Reserven, Alternativen und Anflugverfahren in den Planer aufnehmen. Fotoflüge mit lokalen Bestwerten anbieten. Frei belegbare Tasten und kalibrierbare Joystickachsen ergänzen. | Zürich–Samedan mit geplanter Route, Anflug, Bodenverkehr und Abstellen durchfliegen. Zeit, Kraftstoff, Ausweichroute und Datenvolumen dokumentieren. |

### Qualitätsmessung über alle Stufen

Den Zielrechner mit GPU, Treiber, Bildschirmauflösung und Browser dokumentieren. Dieselben Szenen bei leerem und gefülltem Cache wiederholen. Als Arbeitsziel für Hoch bei 1440p sind 60 Bilder pro Sekunde vorgesehen. Median, 95. Perzentil der Bildzeit, längste Unterbrechung, Speicherbedarf und übertragene Daten getrennt melden. Die [Messungen auf der RTX 3080](docs/Stadtflug.md) decken zwei 16-sekündige Anflüge mit fester Blickrichtung ab. Auf Ultra mit 2’560 × 1’440 Pixeln lag das 95. Perzentil bei 13,1 ms, der längste Bildabstand bei 18,7 ms. Ein Nachweis über einen ganzen Flug mit wechselndem Wetter und ohne störende Aussetzer steht noch aus.

## Rückblick auf Version 0.1 und 0.2

Die damaligen Arbeitsnamen und Testergebnisse beziehen sich auf frühere Entwicklungsstände. Aktuelle Flugzeuge und Tasten stehen in der [Anleitung](README.md).

### Reihenfolge und Abnahme

| Schritt | Umsetzung | So lässt sich das Ergebnis prüfen |
| --- | --- | --- |
| 1 · Höhen und Flugverhalten | Höhenbezug des Geländes mit drei Flugplätzen abgleichen. Rotation erst mit ausreichender Fahrt. Helikopter, Gleitflug, Strömungsabriss und harte Landung gesondert testen. | Zürich, Samedan und Bern liegen im Test höchstens fünf Meter neben der gerundeten Schwellenhöhe. Im Stillstand bleibt der Rumpf waagrecht. Die Tests für alle Muster laufen durch. |
| 2 · Pisten und Landungen | Auf den neun ausgewählten Flugplätzen die Oberfläche und Markierungen an der Pistenachse ausrichten. Beim Aufsetzen Sinkrate und Abweichung von der Mittellinie auswerten. | Ein Anflug auf Zürich zeigt die Piste und die Achse. Eine weiche Landung liefert eine Auswertung. Ein harter Aufprall beendet den Flug. |
| 3 · Tiefflug | Echte Gebäudedaten aus swissBUILDINGS3D für den Nahbereich ergänzen. Dekodierung ausserhalb des Renderthreads und begrenzter Speicher. | Bei einem Tiefflug oder Pistenstart werden Gebäude mit eigener Geometrie geladen. Die Einstellung lässt sich abschalten. Ein Ausfall der Gebäudequelle lässt das Gelände nutzbar. |
| 4 · Bild und Bedienung | Wolkenartefakte und überlagerte Hinweise beheben. Einstellungen, Datenfehler, Pause und Rückkehr zum Menü testen. | Startseite, Flug, Karte, Cockpit und Pause im gebauten Projekt in Edge prüfen. |
| 5 · Auslieferung | Automatische Tests, lokaler Start, Bedienung und Grenzen dokumentieren. | Produktionsbuild, Modultests und Browserdurchlauf sind reproduzierbar. |

### Qualitätsziel

Der Renderer verwendet WebGL2 direkt. Der Geländedienst, die Luftbilder und die optionale Gebäudeschicht werden bei Bedarf geladen. Begrenzte Sichtweite, Anfragen und Zwischenspeicher halten den Datenverbrauch unter Kontrolle. Für jedes Ergebnis werden Spielsimulation und Eignung zur realen Navigation klar getrennt.

### Stand am 12. Dezember 2026

Die fünf Schritte der Version 0.1 sind in der lokalen Fassung umgesetzt. Der damalige Prüflauf mit aktiviertem Live-Test bestand aus 23 Modultests, dem Produktionsbuild und zwei Browserdurchläufen in Microsoft Edge. Die folgenden Ergebnisse beziehen sich auf diese Testläufe.

1. Die Kachelwerte an den Startpositionen lagen in Zürich bei 422,15 m, in Samedan bei 1706,97 m und in Bern bei 509,04 m. Die Abweichungen von den gerundeten Vergleichshöhen blieben unter zwei Metern. Alle acht Flugmodelle hielten einen simulierten Reiseflug von 60 Sekunden durch.
2. Die Geometrietests prüften die Achsen aller neun Pisten. Die Landetests deckten ein sanftes Aufsetzen, Bremsen, zu hohe Sinkrate und fehlendes Fahrwerk ab. Der Browserdurchlauf zeigte [Abheben in Zürich](docs/Zuerich.jpg) und separat den Beginn des Landeanflugs. Die Aufsetzprüfung erfolgte im Physiktest.
3. Die optionale Nahbereichsdarstellung umfasst Gebäude sowie ab der Stufe Hoch auch instanzierte Bäume. Im Starttest von Version 0.1 wurden 66 Gebäude- und 62 Vegetationskacheln angefordert. Der Test reagiert auch auf Dekodierfehler. Das reale Datenvolumen hängt von Sicht, Flughöhe und Zwischenspeicher ab.
4. Die Browserprüfungen umfassten die acht Modelle, Kameras, Instrumente, Karte, Wetterwechsel, die Ortssuche, Pause, den Wechsel des Fluggebiets und eine simulierte HTTP-403-Antwort. Nach einer solchen Antwort stoppt das Programm weitere Dienstanfragen.
5. Die [Anleitung](README.md), der Doppelklick-Start unter Windows, der Produktionsbuild in `dist` und die Tests unter `tests` liegen im Projekt.

### Version 0.2 · Falke T6 und Übungsrunde Zürich

Der Falke T6 ist das erste Referenzflugzeug. Im [3D-Cockpit](docs/Cockpit.jpg) kann der Pilot den Kopf bewegen und die Instrumente näher betrachten. Zehn Schalter und ein Regler lassen sich anklicken. Die Simulation koppelt die Motorleistung an den Hochlauf und die Treibstoffversorgung. Steuerflächen, Klappen, Fahrwerk und Federbeine bewegen sich am Aussenmodell. Der [Kaltstart](docs/Kaltstart.jpg) und die Checklisten stehen auf allen neun ausgewählten Pisten zur Verfügung.

Die fiktive Zürcher Übungsrunde führt in sechs Abschnitten zurück zur Piste 16. Karte und Fluginstrumente zeigen die Ziele. Die Software bewertet das Aufsetzen und wartet anschliessend auf das Abstellen. Die Runde startet und endet auf der Piste. Im Cockpit ist der Blickpunkt an den Sitz gebunden. Mit U wechselt man zum [Rundgang am Boden](docs/Rundgang.jpg). Der freie Bereich ist auf 24 m um den abgestellten Falke begrenzt. Ein durchgehendes Einsteigen und Parkpositionen auf dem Vorfeld bleiben offen.

Der Prüflauf mit `$env:LIVE='1'` und `npm.cmd run verify` umfasste 28 bestandene Modultests, den Produktionsbuild und drei erfolgreiche Browserdurchläufe in Edge.

- Der Physiktest führt die vollständige Runde mit simulierten Steuereingaben auf einer Ebene und mit dem Höhenprofil aus elf echten Geländekacheln durch. Im zweiten Durchlauf setzte der Falke 392 m hinter der Schwelle mit 509 ft/min auf. Beide Durchläufe endeten nach dem Abbremsen mit gesetzter Parkbremse und ausgeschaltetem Motor. Der Test prüft auch, dass ein vorzeitiges Aufsetzen keinen Erfolg auslöst.
- Der Cockpittest prüft die Auswahl der Übung, die Wegpunktanzeige, den Rundgang, die Schalter mit der Maus, den Hochlauf, die Checkliste, den Massstab der Cockpitkarte, die Fahrwerksperre am Boden, das Abheben und die Pause.
- Der separate Test `npm.cmd run circuit-test` hat eine durchgehend gerenderte Runde im Browser mit gestreamtem Gelände absolviert. Ein Testprogramm erzeugt Steuereingaben und beschleunigt die Zeit. Im ersten erfolgreichen Durchlauf zeigte die Auswertung 568 ft/min und gerundet 0,0 m Abstand von der Mittellinie. [Endanflug](docs/Endanflug.jpg) und [Abstellen](docs/Abgestellt.jpg) wurden im Browser aufgenommen. Die Messung ist keine Leistungsprüfung in Echtzeit.
