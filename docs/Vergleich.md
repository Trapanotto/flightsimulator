# Trapanotto Flight Simulator 0.11 und Microsoft Flight Simulator 2024

**Der grösste sichtbare Unterschied liegt in der Nähe.** Aus Reiseflughöhe tragen das Schweizer Höhenmodell und die Luftbilder bereits viel zur Glaubwürdigkeit bei. Beim Rollen auf der Piste, beim Blick aus dem Seitenfenster und beim Rundgang werden die einfachen Oberflächen, die wiederholten Sitzreihen und die vereinfachten Figuren deutlich. Bei TBM und Skyhawk folgt die Kamera dem Weg durch die bewegliche Tür. Beim Umstieg aus ihrem Glascockpit in die Cessna 172 ändern sich Sitzposition, Sicht, Instrumente und Kaltstart. Die übrigen sieben Muster teilen sich weiterhin grosse Teile ihres Instrumentenbretts.

Die Bestandsaufnahme beruht auf der lokalen WebGL2-Version, Testflügen in Edge, dem Rendercode und öffentlich dokumentierten Funktionen des Referenzprodukts. Es gab keinen direkten Parallelflug in einer installierten MSFS-Version. Wie überzeugend einzelne Effekte auf dem eigenen Rechner wirken, hängt auch von Grafikeinstellungen, Internetverbindung und Bildrate ab.

![Seeüberflug in der aktuellen WebGL2-Version](Brienzersee.webp)

## Fortschritte in Version 0.11

- **Grafik & Post-Processing:** AgX-Tonemapping, 9-Tap-Tent/Kawase-Multi-Mip-Bloom, YCoCg-TAA-Varianz-Clipping, 8-Richtungs-Kontakt-AO, dritte ultra-nahe Schattenkaskade `microSun` mit 8-Tap-Poisson-PCF, HDR-`RGBA16F`-Seespiegelung, Dual-Lobe-Henyey-Greenstein-Wolken, Triplanar-Fels an Steilhängen, prozedurale Fassaden-Normalenstörung, Waldrand-Transparenz und dezente Instrumentenspiegelung in der Dämmerung.
- **Physik:** Entkoppelte 3-Rad-Bodenkräfte (`wheel-forces.js`) mit Lasttransfer, Kamm-Kreis, Seitenwind-Wetterfahnenmoment und Aquaplaning sowie ein reproduzierbarer POH-Abgleich (`poh-calibration.js`: `Vs1` innerhalb 10 %, Reise innerhalb 3 %, Steigen innerhalb 10 %, ASK 21 B Gleitzahl 33,7 : 1).
- **Audio & Callouts:** Hybrid-Ansatz aus nahtlosen Stereo-Grundloops (`engine-loops.js`) und Echtzeit-AudioWorklet-Synthese plus GPWS-/Funkhöhenmesser-Callouts (`callouts.js`).
- **Weiterhin offen:** Typgerechte Cockpits für die übrigen sechs Muster, frei begehbare Treppen, echter Funkverkehr/ATC, Live-Verkehr, Jahreszeiten und ein paralleler Leistungsvergleich mit einer installierten MSFS-Version.

## Wo Version 0.9 den Unterschied zeigt

| Situation | Was sich ausprobieren lässt | Was offenbleibt |
| --- | --- | --- |
| [Von Zürich nach Samedan](Flugplanung.md) | Neun Punkte auf der Karte ändern, Reisehöhe mit dem Gelände vergleichen, beladen und per **Y** im Flug umplanen. Nach dem Abstellen die tatsächliche Flugzeit und den Verbrauch abrufen. | Die automatische Routenführung zeigt Kurs und Höhe. Verfahren, Lufträume, Hindernisverzeichnis, Reserven und eine vollständige Leistungsrechnung fehlen. |
| [Sicht vom Rücksitz](c172-boarding-rear.webp) | In die [Cessna 172](Skyhawk.md) über den Tritt einsteigen. Am Instrumentenbrett vorbei zu den Gurten, Armlehnen und zum Gepäck schauen. In der [TBM](tbm-boarding-powered-front.webp) bleiben die Instrumente auch aus der Kabine ablesbar. | Der Durchstieg ist geführt. Zu den sieben anderen Typen fehlen vergleichbare Übergänge und Cockpits. |
| [Rückkehr ans Vorfeld](Platzverkehr.md) | Die ankommende Maschine rollt zum Stand. Ein [Schlepper](Platzverkehr-Schlepper.webp) setzt die nächste Citation zurück. Das Flugzeug wartet auf die eigene TBM, fährt zur Piste und startet. | Je eine Ankunft und ein Abflug sind in den zwei Platzrunden vorgegeben. Eine gemeinsame Verkehrssteuerung für beliebige Reiseflüge fehlt. |
| [Frühflug im Engadin](Wetterfront.md) | Nebel über dem Talboden und Licht an Wolkenrändern direkt mit den Aufnahmen der Vorversion vergleichen. Die Front wiederholt sich auf längeren Flügen nicht mehr alle 36 km. | Die Wetterentwicklung ist simuliert. Bei den Leistungstests schwankte die GPU-Auslastung. Ein Geschwindigkeitsvergleich bei gleicher Last steht aus. |

![Licht auf der Wolkenbasis über dem Oberengadin](Wolken-Engadin-v9.webp)

**Was der Langstreckentest belegt.** In Edge gelangen mit [vereinfachtem Testgelände](Browserflug-09.json) Kaltstart, beide Rollhalte, elf Wegpunkte, Landung, Abstellen und Flugbucheintrag. Der Versuch mit durchgehendem Streaming erreichte den Anflug. Nach einer Zugriffsverweigerung des Geodienstes fehlte die nötige Bodenauflösung. Die [Prüfergebnisse](Flugplanung.md#prüfung-von-version-09) trennen die beiden Fälle.

## Rückblick auf Version 0.8

| Selbst ausprobieren | Unterschied zur vorigen Version | Grenze in Version 0.8 |
| --- | --- | --- |
| [Regenbogen über dem Brienzersee](Regenbogen.webp) | Auf der [Wetterkarte](Regenkarte.webp) dem Regenband entgegenfliegen. Am Rand des Schauers ändern sich Wind, Sicht, Niederschlag und Ton gemeinsam. | Die [Alpenfront](Wetterfront.md) ist synthetisch. Ihre Struktur wiederholt sich entlang der Feldachsen nach 36 km. |
| [Kaltstart in der Skyhawk](Skyhawk.md) | 14 Rundinstrumente, 47 anklickbare Bedienelemente, [Autopilot](Cockpit-Steuerung.md), drehzahlabhängiger Unterdruck und Beleuchtung bei schwacher Batterie. | Die Navigation nutzt eine vereinfachte Funkstation. Andere Flieger brauchen eigene Geräte, Stromkreise und Bedienabläufe. |
| [Samedan am Rollhalt S2](S2-Tag.webp) | Eine CJ4 landet und rollt von der Piste. Beim Start in Zürich kommt der [A320](E1-Airbus.webp) vor der eigenen Maschine zum Zug. | Die [beiden Begegnungen](Platzverkehr.md) folgen festen Bahnen. Es fehlen mehrere konkurrierende Flugzeuge und ein Tower mit Funk. |
| [Zürich bei Dämmerung](Abendlicht.webp) | Auf den Brücken bewegen sich [Trams und Fussgänger](Tram.webp). Unterhalb liegen [Boote](Stege.webp). Gestaffeltes Nachladen verdeckt die Umgebung seltener schlagartig. | Der [Bildvergleich](Altstadt.md) isoliert den Fassadenwechsel. Bei schlechter Verbindung können Quartiere weiterhin zu spät eintreffen. |

![Kurvenflug in der Skyhawk](c172-bank.webp)

## Fortschritte in Version 0.7

![Limmat mit Ufermauern, Münsterbrücke und Turmuhren](Limmat.webp)

**Stadtflug.** Vier Zürcher Kirchen tragen ortsspezifische Materialien, drei zeigen die Spielzeit. Die Münsterbrücke und die Quaibrücke werfen Schatten und sind Hindernisse. Unter der [Münsterbrücke](Muensterbruecke.webp) sieht man Pfeiler, Bögen und Spiegelungen. Die Zahl gleichzeitig springender Bildpunkte beim Ausblenden der vereinfachten Gebäude ist im [isolierten Vergleich](Altstadt.md) deutlich kleiner. An einzelnen Kanten bleiben Wechsel sichtbar. Auch der Unterschied zwischen der gestalteten Altstadt und anderen Quartieren ist noch gross.

**Flug und Boden.** Die [Samedaner Platzrunde](Samedan.md) ergänzt Zürich um einen durchgehenden Talflug. Die TBM hält bei der Rückkehr vor der Pistenquerung. Wer selbst rangiert, kann [vor Hindernissen halten und zurückschieben](Hindernisse.md). Für den [manuellen Kunstflug](Flugdynamik.md) rechnet die Engine mit den Kräften auf vier Flügelabschnitten. Die Werte sind am Spielverhalten geprüft. Der Abgleich mit realen Messreihen steht aus.

**Wasser und Wolken.** Die [Bildpaare](Spiegelungen.md) zeigen die zweite Wolkenschicht, Nebel und flaches Ufer im Spiegelbild. Die Sicht bei Nacht kostet auf Ultra mehr Rechenzeit. Auf Hoch bleibt der Effekt mit geringerem Aufwand erhalten.

## Fortschritte in Version 0.6

**Eine vollständige [Platzrunde in Zürich](Platzrunde.md)** führt vom Kaltstart am Stand E5 zur Piste 16 und nach dem Aufsetzen wieder zum Einweiser. Die beiden Flughäfen Zürich und Samedan haben bewegliches Personal. Die Fahrzeuge bremsen, wenn das Flugzeug sich nähert. Die Standplätze und Rollwege wurden im Spiel entworfen. Die erste Fassung dieser Runde enthielt noch keinen kreuzenden Platzverkehr.

**Beim Kontakt mit der Piste** hängt der Effekt von der Nässe ab. Die Räder werfen bei Regen Gischt auf. Auf trockenem Asphalt entstehen beim Aufsetzen Rauch und kurze Gummispuren. Tür, Treppe, Fahrwerk, Klappen, Rollgeräusch und Bremsen sind in der [Klangprobe](Vorfeld-Klang.mp3) zu hören.

![Sprühfahnen im Regen](Gischt.webp)

## Fortschritte in Version 0.5

**Zürichsee** · In der Entfernung bleiben Strassenzüge und grössere Gebäude als Silhouetten erhalten. Im Nahbereich ersetzt die Engine sie gleitend durch die vermessenen Modelle. Ein [Vergleich von zwölf Anflügen](Stadtflug.md) stellt leere und gefüllte Caches sowie verschiedene Netzbedingungen gegenüber. Der neue Tiefenpuffer auf Hoch und Ultra verhindert, dass ein ausblendendes Ersatzdach die bereits geladene Fassade dahinter weiter verdeckt.

![Flug vom See zur Zürcher Innenstadt](Zuerich-Fernsicht.webp)

**Am Boden** · In Zürich und Samedan lässt sich die TBM [am Standplatz](Flugplatz.md) starten. Ausserhalb des Cockpits sind Tür, Treppe und sechs Sitze sichtbar. Die Steuerhörner, der Leistungshebel, das elektrische System und die [Bildschirmseiten](Flotte.md#daher-tbm-960) sind für dieses Flugzeug ausgearbeitet. Beim Wechsel in die Sitzansicht lädt das Spiel weiterhin ein eigenes Modell.

![Morgendlicher Nebel über dem Engadin](Samedan-Nebel.webp)

## Bild und Umgebung

| Bereich | Heute in Trapanotto Flight Simulator | Was für mehr Realismus fehlt |
| --- | --- | --- |
| Wolken | Wolkentürme mit Eigenabschattung, eine zweite tiefe Wolkenschicht, zeitliche Glättung, Talnebel und Gewitter mit zeitversetztem Donner | Die zusätzliche Alpenfront hat lokale Niederschlagszellen. Es fehlen Wetterbeobachtungen, zeitgestempelte Prognosen und grossräumig voneinander unabhängige Systeme. [Microsoft beschreibt zusätzliche Wolkentypen und Live-Wetter](https://www.flightsimulator.com/microsoft-flight-simulator-2024/). |
| Wasser | Für 171 Seeobjekte werden [Gewässerpolygone](https://api3.geo.admin.ch/rest/services/api/MapServer/ch.bafu.vec25-seen/legend) in die Geländekacheln eingepasst. Auf Hoch und Ultra gibt es eine Spiegelkamera für den dominanten See und ergänzende Reflexionen aus dem aktuellen Bild. Beide Wolkenschichten und der Talnebel werden gespiegelt. Wind, Regen und Schiffsbewegungen beeinflussen die Oberfläche. | Keine Verdrängung durch Schwimmer, Wasserlandungen oder vollständige Abdeckung kleiner Gewässer. Die zweite Kamera erfasst nur eine Wasserhöhe. Der [Grafikvergleich im MSFS-Forum](https://forums.flightsimulator.com/t/fs2024-graphics-settings-and-performance-guide-11-20-2024/667840/1) dokumentiert unter anderem Wellen, Cubemaps und Raymarching als getrennte Grafikeinstellungen. |
| Licht | Tageszeiten, Mond, Sterne, Haus- und Fahrzeugbeleuchtung, Pistenfeuer, nasser Belag und Schatten von Landschaft, Vegetation, Gebäuden und Flugzeugen | Natürliche Helligkeitsanpassung beim Blick aus einer dunklen Kabine und Reflexionen der Instrumente in den Scheiben fehlen. [MSFS-Materialdokumentation für Scheiben](https://docs.flightsimulator.com/msfs2024/retail/models-and-textures/textures/materials/flightsim-material-parameters/) |
| Umgebung | Schweizer Luftbilder, Geländedreiecke, Gebäude und Baumpositionen aus den [Bundesgeodaten](https://docs.geo.admin.ch/). Gebäudebezogene Materialien, dreidimensionale Dachaufbauten, Gras, bewegte Baumkronen sowie Verkehrswege aus [swissTLMRegio](https://www.swisstopo.admin.ch/de/landschaftsmodell-swisstlmregio) | Das Luftbild bleibt bei geringer Höhe als flache Fläche erkennbar. Grossflächige Silhouetten reichen auf Ultra bis 8,3 km. Dahinter bleibt das Luftbild flach. Fassaden und Fenster sind prozedural erzeugt. Fussgänger sind auf die Vorfelder und zwei Zürcher Brücken beschränkt. Jahreszeiten und Tiere fehlen. [Das Referenzprodukt beschreibt Biome, jahreszeitliche Veränderungen und Verkehr](https://www.flightsimulator.com/microsoft-flight-simulator-2024/). |
| Effekte | Regen, Blitze, Propellerbewegung, Kondensstreifen eigener und anderer Maschinen, Kielwasser, Sprühwasser, Reifenabrieb, vereinfachter Rotorabwind, Staub, Trümmer, Rauch und Feuer beim Aufprall | Es fehlen die Wechselwirkung des Rotorwinds mit Grashalmen und Schneedecken sowie Scheibenwischer. Beim Blick aus dem Cockpit werden die eigenen Bodenpartikel ausgeblendet. Die [MSFS-Dokumentation zu visuellen Effekten](https://docs.flightsimulator.com/msfs2024/retail/content-configuration/visualeffects/visual-effects/) beschreibt die dortige Infrastruktur. Die Explosion in Trapanotto Flight Simulator ist eine eigene gestalterische Entscheidung. |

## Was man beim Spielen merkt

| Bereich | Trapanotto Flight Simulator 0.9 | Nächste grosse Lücke |
| --- | --- | --- |
| Flugzeuge | Neun [Muster](Flotte.md) mit eigener Geometrie, verschiedenen Antrieben, beweglichen Steuerflächen, ausgearbeiteten Fahrwerken, Profilen, Positionslichtern und masshaltigen Schweizerkreuzen | Typgerechte Cockpits, Instrumente und einzeln beladbare Stationen mit veränderlicher Schwerpunktlage. TBM und Skyhawk haben eigene Systemmodelle. Bei den übrigen sieben Mustern bleiben viele Schalter und Anzeigen gleich. |
| Fluggefühl | 120 Physikschritte pro Sekunde, Rollen und Loopings, abschaltbare Stabilisierung. Acht manuelle Flächenmodelle mit Trägheit, angeströmten Teilflächen, einseitigem Abriss, Schwerpunktänderung und Bodeneffekt | Überprüfte Flugleistungsdaten, reproduzierbares Trudeln, unabhängige Radkräfte und differenzierte Rotorphysik. |
| Kabine und Boden | Freie Kamera im Innenraum, Rundgang, Absprung und steuerbarer Schirm | Geführtes Einsteigen ist bisher in der TBM und der Skyhawk möglich. Für alle Muster fehlen frei begehbare Treppen, Passagiere und bedienbare Prüfpunkte. Geladene Gebäudedetails blockieren den Weg. Bäume und ferne Ersatzgebäude bleiben ohne Kontakt. |
| Betrieb | Zwei Platzrunden mit Einweiser und optionaler Rollhilfe, Übungsrunde, freie Flüge, neun Pisten, zwei gestaltete Vorfelder mit Rollwegen, Gepäckzügen und parkenden Maschinen, Karte, Ortssuche, simulierter Luft-, Strassen- und Schiffsverkehr | Weitere Flugplätze, dynamisch koordinierter Rollverkehr, Live-Verkehr und Funk. Ankunft und Abflug sind in den beiden Platzrunden festgelegt. |
| Ton | Eigene [Stereosynthese](Klangprobe.mp3) mit lastabhängigen Motoren, Luftschrauben, Rotor, Turbinen, Kabinendämpfung, Wind, Wetter, Rollgeräuschen, Mechanik, Übergang an der Tür und Vorbeiflug | Aufnahmen jedes Musters bei mehreren Drehzahlen und Lastzuständen, Reflexionen in engen Tälern, richtungsabhängige Schallausbreitung um Gebäude. |

Die [offizielle Funktionsübersicht](https://www.flightsimulator.com/microsoft-flight-simulator-2024/) beschreibt die deutlich ausführlichere Physik, Bordsysteme, Vorflugkontrollen und Flugplanung des Vergleichsprodukts. Diese Funktionen geben die Richtung für die Weiterentwicklung vor. Ein Anspruch auf identische Flugleistungen oder vergleichbare Systemtiefe besteht für den jetzigen Stand nicht.

## Von der einzelnen Szene zum längeren Flug

Die [Funktionsübersicht von Microsoft](https://www.flightsimulator.com/microsoft-flight-simulator-2024/) beschreibt eigene Aktivitäten, Vorflugkontrollen, Systemsimulation und einen Routenplaner mit Wetter-, Beladungs- und Höheninformationen. Die [Beschreibung der Bedienung und Online-Optionen](https://www.flightsimulator.com/accessibility-msfs-2024/) erläutert auch Eingabegeräte, Hilfen, Multiplayer und Live-Dienste. Für Trapanotto Flight Simulator zeigen sich daraus vier weitere Lücken.

| Bereich | Aktuell möglich | Nächster sinnvoller Prüfpunkt |
| --- | --- | --- |
| Flugplanung | [Eigene Strecken](Flugplanung.md), Geländeprofil, Tank und Zuladung, Ausweichplatz, Rollkarte, simulierte Funknavigation in der Skyhawk und regionale Regenkarte. | Flugplanung um Alternativen samt Verbrauch, Höhenbeschränkungen und Anflugverfahren erweitern. |
| Aufgaben und Fortschritt | Freiflug, Übungsrunde, zwei vollständige Platzrunden mit Auswertung und drei vorausgewählte Wetterszenen. Das lokale Flugbuch speichert die letzten 40 Reisen. Eine Karriere fehlt. | Wiederholbare Landewettbewerbe oder Fotoflüge mit lokalen Bestwerten und nachvollziehbarer Bewertung. |
| Eingabe und Zugänglichkeit | Steuerung am Gaming-PC mit Tastatur und Maus, zuschaltbare Flughelfer, Rollhilfe, vergrösserte Instrumente und getrennte Lautstärken. | Frei belegbare Eingaben und kalibrierbare Achsen für Joystick und Pedale. Prüfen, ob Hinweise auch ohne Farbunterscheidung oder Ton verständlich bleiben. |
| Netz und Leistung | Schweizer Geodaten werden gestreamt. Wetter, Verkehr und weitere Piloten werden lokal simuliert. | Regionale Flüge mit leerem Cache und unterbrochener Verbindung prüfen. Aktuelle Meldungen und gemeinsames Fliegen erfordern weitere Dienste. |

Der Vergleich bewertet Funktionen und dokumentierte Flüge. Für eine Aussage zur Bildqualität bei gleicher Auflösung oder zur Rechenleistung auf derselben Hardware fehlt ein paralleler Lauf beider Simulatoren.

## Vier zusätzliche Sichtprüfungen in 0.9

1. **Flugplanung** öffnen und über das Geländeprofil fahren. Beim Versetzen eines Wegpunkts müssen Höhe, Strecke und Bedarf zusammenpassen. Im Flug die Spur vor und nach einer Umleitung vergleichen.
2. **Skyhawk** abstellen, aussteigen und durch die linke Tür wieder einsteigen. Den Tritt beim Überqueren der Schwelle und die Energieversorgung der Anzeigen beim Wechsel in die Kabine prüfen.
3. **Samedan** bei der Rückkehr an S5 beobachten. Auf der Rollkarte müssen die beiden fremden Flugzeuge unterscheidbar sein. Nach dem Abstellen zum Rundgang wechseln und bis zum Start der zweiten Citation warten.
4. **Alpenfront** in der Dämmerung durchfliegen. Auf sichtbare Streifen, abrupte Nebelsprünge, wiederkehrende Regenmuster und helle Nachbilder an dunklen Berghängen achten.

## Zwölf bisherige Sichtprüfungen

1. **Brienzersee bei leicht bewölktem Himmel.** In freier Sicht mehrfach zwischen Hoch und Leistung wechseln. Die Uferlinie muss an derselben Stelle bleiben. Auf Hoch sollten Spiegelbilder mit Blickrichtung und Wind wandern. Am Rand auf plötzlich verschwindende Berghänge achten.
2. **Zürich im Regen bei tiefstehender Sonne.** Zuerst die Piste entlangschauen, dann von der Aussenansicht ins Cockpit wechseln. Die Tropfen gehören an die Scheibe, die Spiegelung an den Boden. Den Übergang zwischen Wolken, Fernsicht und Landschaft beurteilen.
3. **A320 und EXTRA im Wechsel.** Kabinenhöhe, Sicht auf die Tragflächen, Abstand zum Boden, Beschleunigung und Rollrate vergleichen. Besonders auf die Unterschiede achten, die heute noch vom gemeinsamen Instrumentenbrett und der abstrahierten Innengeometrie verdeckt werden.
4. **Zürichsee bei Tag und Nacht.** Bei gleicher Flugrichtung vom Ufer in die Gegenrichtung schwenken und sofort zurück. Die bereits geladenen Quartiere sollen erhalten bleiben. Im Sinkflug die Grenze bei 1’450 m über Grund beobachten. Ein Höhenwechsel darf nicht alle Gebäude gleichzeitig einschalten.
5. **Gotthard auf 9’200 m.** Mit dem A320 starten und mit T einen anderen Flug begleiten. Verlauf, Windversatz und Auflösung der Spuren vergleichen. Im Cockpit auf die Dämpfung des Antriebs achten.
6. **Von E5 bis E5.** Mit und ohne Rollhilfe zur Piste fahren. Den Halt an E1, die nächste Kurve auf der Rollkarte, die Führung nach der Landung und den Abstand zum Einweiser prüfen. Bei geöffneter Tür auf die Änderung der Umgebungsgeräusche achten.

7. **Samedan in der Dämmerung.** Bei der Platzrunde S5 die Linie zum Halt P, den Talflug und die Pistenquerung am Halt S2 verfolgen. Bei der Rückkehr auf den Wechsel zum Stoppsignal achten.
8. **Limmat.** Am selben Ort um 10 Uhr und um 20.30 Uhr starten. Schattenseite der Türme, Zeigerstellung, Uhrbeleuchtung und Spiegelung der Brücken vergleichen. Bei einem schnellen Schwenk auf die Dachkanten achten.
9. **EXTRA im manuellen Flug.** Mit L die Helfer abschalten. Einen kurzen Rollimpuls geben und die Bewegung nach dem Loslassen verfolgen. Bei niedriger Geschwindigkeit mit gleichzeitigem Ziehen und Gieren die Abrisswarnung und das Wegkippen prüfen.

10. **Skyhawk im Dunkeln.** Beim Kaltstart die Warnlampen, den Anlauf der Kreisel und die Beleuchtung der Rundinstrumente prüfen. Den Generator abschalten und den Spannungsverlauf verfolgen.
11. **Schauer über dem See.** Die Szene Regenbogen auswählen. Auf der Karte das Niederschlagsband überqueren. Während der Pause müssen Lage des Bandes und Wetterzeit stabil bleiben.
12. **Rollhalt mit Verkehr.** In Zürich vor E1 und in Samedan vor S2 bei Rot die Weiterfahrt vormerken. Die Maschine muss stehen bleiben, bis das Heck des ankommenden Flugzeugs die Piste geräumt hat.

[Prioritäten und Abnahmekriterien](../ENTWICKLUNGSPLAN.md)
