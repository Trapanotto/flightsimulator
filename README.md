# Trapanotto Flight Simulator

[Im Browser spielen](https://trapanotto.github.io/flightsimulator/) · [Standanalyse und nächste Entwicklungsschritte](docs/Standanalyse.md)

Ein Schweizer Flugsimulator für Desktop- und Mobilbrowser mit einer eigenen WebGL2-Engine. Im statischen Hauptmenü kannst du den Flug vorbereiten, während das Startgebiet im Hintergrund lädt.

![Flugauswahl mit festem Alpenmotiv und Ladeanzeige](docs/Hauptmenue.webp)

[Startort auswählen](docs/Startorte.webp) · [Flug mit Minimap](docs/Trapanotto-Minimap.webp) · [Alle neun Lackierungen](docs/Flotte.md) · [Alpenflug](docs/Trapanotto-Alpenflug.webp) · [Filmkamera](docs/Trapanotto-Filmkamera.webp)

Das [Menübild](docs/Startbild.md) ist eine Illustration. Die Flugaufnahmen über Schweizer Gelände zeigen zuvor geladene Höhenkacheln und Luftbilder. Für die aktuellen Aufnahmen des Springers wurde vereinfachtes Testgelände verwendet.

## Cockpits und Landschaft

[Gebirgswelt und Schneefall](docs/Gebirgswelt.md) · [Licht, Wolken und Bildvergleich](docs/Licht-und-Optik.md) · [Bordnavigation in allen neun Flugzeugen](docs/Bordnavigation.md) · [Verkehr, Tiere und Sehenswürdigkeiten](docs/Lebendige-Schweiz.md)

Für einen ersten Flug **Interlaken**, **TBM 960** und **Abend** wählen. Mit **0** im Cockpit die Bordnavigation öffnen, unter **Orte** die **Jungfrau** wählen und mit **D → Jungfrau** den Direktkurs aktivieren. Der Kurs dient zur Orientierung. Höhe und Flugweg über die Berge steuerst du selbst. Ab Grafikstufe **Hoch** wandern die Wolkenschatten mit dem Wind und die Belichtung passt sich beim Wechsel vom Tal zu hellen Schneefeldern an.

[Alle neun Cockpits mit Bildern](docs/Flugdecks.md) · [Bordsysteme und Checklisten](docs/Bordsysteme.md) · [Cessna 172, Citation CJ4 und TBM 960](docs/Detailflotte.md) · [Fünf Landschaftsvergleiche](docs/Landschaft.md)

Im Flug bringt **V** die Instrumente näher, **K** öffnet die Checkliste. Im A320 kannst du beide Triebwerke einzeln starten. Im H125 zeigt eine eigene Anzeige den seitlichen Versatz. Bei der ASK 21 B unterstützen Variometer, Gleitrechner und Haubenfaden den Segelflug. Die Aussenmodelle zeigen unter anderem bewegliche Bremsklappen, Spoiler und getrennte Propellerbewegungen.

Auf Telefon und Tablet erscheinen Schubhebel, Knüppel und Tasten auf dem Bildschirm: [Touch-Steuerung](docs/Touch-Steuerung.md).

## Start unter Windows

Mit einem Doppelklick auf **Trapanotto Flight Simulator.cmd** starten. Das Fenster des lokalen Servers während des Flugs offen lassen. Alternativ im Projektordner in PowerShell bei der ersten Installation `npm.cmd ci` ausführen und danach `npm.cmd start`. Den Link öffnen, den Vite im Terminal anzeigt. Der Port kann sich ändern, wenn bereits ein anderer Server läuft.

Für die Entwicklung wurden Node.js 26 und Microsoft Edge mit aktivierter Hardwarebeschleunigung verwendet. Die Geländedaten, Gebäude, Bäume, Luftbilder, Karten und Ortssuche brauchen eine Internetverbindung. Das Spiel läuft lokal ohne Konto und ohne API-Schlüssel. Zum Erzeugen der statischen Webanwendung dient `npm.cmd run build`. Den Ordner `dist` über einen HTTP-Server bereitstellen.

## Erster Blick über die Alpen

Das Hauptmenü zeigt ein festes Alpenbild, unabhängig von Startort, Flugzeug und Wetter. Der erste Flug startet standardmässig um 14:30 Uhr mit der TBM 960 über Interlaken. Unten links siehst du den Ladefortschritt. Zuerst lädt der Simulator die Landschaft für die gewählte Startansicht, danach feinere Details und angrenzende Gebiete. Wenn du einen anderen Startort auswählst, wechselt auch das Ladegebiet.

Der Browser bereitet die Grafikprogramme und die Geodaten gleichzeitig vor. Je nach Zahl der CPU-Kerne verarbeiten bis zu drei Web Worker die Höhenmodelle und Uferlinien. Das Abruflimit des Geodienstes bleibt unverändert.

Die **Minimap** oben rechts zeigt deinen Kurs, Seen, Strassen, Flugverkehr und das Ziel. Norden liegt oben. **Umschalt + M** schaltet sie dauerhaft ein oder aus. **M** öffnet und schliesst die grosse Karte. Die Minimap nutzt die vorhandenen lokalen Strassen- und Seedaten.

Du kannst jederzeit **Flug starten** wählen. Bei langsamer Verbindung wartet das Spiel im Menü auf die benötigten Höhenkacheln. Mit **Abbrechen** oder **Esc** kehrst du zur Auswahl zurück. Im Flug zeigt **F8** den [Ladezustand](docs/Geodaten.md). Bei einem verweigerten Zugriff stoppt die Anwendung weitere Geodatenabrufe.

Beim nächsten Start werden gültige Kacheln aus dem lokalen Browserspeicher verwendet. Nutze dasselbe Browserprofil und dieselbe Adresse inklusive Port. GitHub Pages und der lokale Server haben getrennte Speicher. Mit **F8** siehst du die Treffer und kannst den Kachelspeicher leeren.

Unter **Wetter → Livewetter** kannst du aktuelle Modelldaten von [Open-Meteo](https://open-meteo.com/en/docs) für die simulierte Flugposition einschalten. Erst dann überträgt das Spiel die auf zwei Nachkommastellen gerundete Flugposition. Eine Aktualisierung erfolgt nach 15 Minuten oder 15 km Ortswechsel, frühestens nach einer Minute. Bei einem Ausfall bleibt der letzte Stand oder dein manuelles Wetter aktiv. Die Uhrzeit wählst du selbst.

Die Simulation verarbeitet bodennahe Werte für Wind und Böen, Bewölkung, Niederschlag und Sicht. Die Wolkenbasis ist geschätzt. Diese Daten eignen sich ausschliesslich zum Spielen. Wetterdaten von Open-Meteo, für die Simulation angepasst unter [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Für den kostenlosen API-Zugang gelten die [Bedingungen für nicht kommerzielle Nutzung](https://open-meteo.com/en/terms).

Mit **F7** schaltest du im Flug die Filmkamera ein. **H** blendet die Instrumente aus. Bewege die Maus mit gedrückter rechter Taste, um den Bildausschnitt zu ändern. **F7** bringt dich zurück zur Verfolgerkamera. Die Flugsteuerung bleibt aktiv.

## Karriere und Landetraining

**Karriere** im Hauptmenü öffnet zehn Missionen. Starte mit **Erster Alleinflug** in der Cessna 172 oder **Ins Engadin** in der TBM 960. Nach der Landung Schub mit **S** abbauen und mit **B** auf der Piste abbremsen. In der Auswertung kannst du den Anflug aus vier Kameras in 3D ansehen und direkt wiederholen. [Missionen, Sterne und Wiederholungen](docs/Karriere.md)

![Einparken am beleuchteten Terminal in Samedan auf lokalem Testgelände](docs/Stand-S5.webp)

Die [Cockpit-Steuerung](docs/Cockpit-Steuerung.md) erklärt den Autopiloten der Cessna 172 und die Drehknöpfe. **K** zeigt die Checkliste. Der nächste passende Schalter hat einen Leuchtrahmen. Bei unterstützten Schritten kannst du die zugehörige Taste in der Liste anklicken.

## Seit Version 0.14

**[Alpen-Parcours](ENTWICKLUNGSPLAN.md)** oben im Menü öffnet sechs Schweizer 3D-Tor-Slaloms (Lauterbrunnen-Canyon, Zürichsee, Engadin, Brienzersee, Vierwaldstättersee, Gotthard-Passflug). Leuchtende WebGL2-Ringe führen durch die Strecke; Volltreffer geben **−1,0 s** Bonus, verpasste Tore **+5,0 s** Strafe. Gold, Silber, Bronze und persönliche Bestzeiten werden lokal gespeichert.

**[Störungen & Notfälle](ENTWICKLUNGSPLAN.md)** im Pausemenü oder unter Einstellungen erlaubt gezieltes Notfalltraining (Triebwerksausfall, Vogelschlag, Bordnetzausfall, Fahrwerks-Störung, Hydraulikdruckverlust, Pitot-Vereisung) sowie optionale Zufallsereignisse — inklusive Master-Warning-Alarm und priorisiertem **MAYDAY / PAN-PAN**-Turmfunk mit Kurs zum nächsten Schweizer Flugplatz.

**[Landerekorde, VNAV & Alpental-Akustik](ENTWICKLUNGSPLAN.md)** ergänzen das Spiel: persönliche Bestwerte pro Platz und Flugzeug mit eigenem Tab im Karrieremenü, 3°-**VNAV/TOD**-Profil in der Bordnavigation, akustisches Variometer in der ASK 21 B, Stereo-Tal-Echo in engen Alpentälern, VFR-Tag/Nacht-Kraftstoffreserven, Windpfeil auf der Minimap, Kursmarke & G-Last im HUD sowie dezente Cockpit-Kopfbewegung bei G-Kräften und Landestössen.

## Seit Version 0.9

**[Flugplanung](docs/Flugplanung.md)** öffnet eine verschiebbare Karte mit Luftbildern, Landeskarte und Geländeprofil. Zwischen neun Schweizer Flugplätzen kannst du eigene Strecken zeichnen, die Reisehöhe, den Tankinhalt und die Zuladung einstellen. Mit **Y** öffnest du im Flug die Streckenkarte, wählst einen Ausweichplatz oder überspringst einen Wegpunkt. Abgeschlossene Reisen stehen im lokalen Flugbuch.

![Alpenüberquerung von Zürich nach Samedan mit Höhenprofil](docs/Flugplanung.webp)

**[Cessna 172](docs/Skyhawk.md)** am Boden abstellen und mit **U** aussteigen. Die linke Tür, der Tritt, die beiden Sitzreihen und die Instrumente bleiben auf dem Weg ins Cockpit sichtbar. Auch in der TBM sind die eingeschalteten Displays aus der Kabine zu sehen.

**[Platzverkehr](docs/Platzverkehr.md)** lässt sich in den beiden Platzrunden verfolgen. Nach der Landung rollt die erste Maschine an ihren Stand. Bei der Rückkehr der eigenen TBM schiebt ein Schlepper die nächste Citation vom Stand und sie rollt zum Start.

**[Wetter](docs/Wetterfront.md)** verändert sich entlang der Strecke. Die Alpenfront zieht über mehrere Täler, Nebel orientiert sich an örtlichen Höhen und das Licht an der Wolkenbasis verändert sich bis in die Dämmerung.

![Morgenlicht und Nebel im Oberengadin](docs/Wolken-Engadin-v9.webp)

## Seit Version 0.8

Für einen ersten Eindruck unter **Szenen** die Szene **Regenbogen** wählen, dann **Flug starten** und mit **H** die Anzeigen ausblenden. Die [Alpenfront](docs/Wetterfront.md) zieht über den Brienzersee. Mit **M** sieht man das Regenband auf der Karte. Die beiden weiteren [Szenen](docs/Flugideen.webp) zeigen die [Zürcher Stadtlichter](docs/Abendlicht.webp) und den [Morgennebel im Engadin](docs/Fruehnebel.webp). Die Auswahl setzt Uhrzeit, Wetter, Startposition und Blickrichtung. Das gewählte Flugzeug bleibt erhalten.

![Regenfront im Abendlicht über dem Brienzersee](docs/Regenbogen.webp)

**[Cessna 172 Skyhawk](docs/Skyhawk.md)** wählen und mit **Kaltstart** am Boden beginnen. **V** vergrössert die 14 Rundinstrumente. Mit der Maus lassen sich 47 Bedienelemente vom Zündschloss bis zum Funkgerät erreichen. **K** öffnet die Checkliste.

![Kurvenflug aus dem linken Sitz der Skyhawk](docs/c172-bank.webp)

**[Ankommende Flugzeuge](docs/Platzverkehr.md)** belegen die Piste in den beiden geführten Platzrunden. In Zürich landet ein A320 vor dem Start, in Samedan eine CJ4 vor der Rückkehr zum Stand. Beim Halt an der roten Tafel kann die nächste Etappe mit **Z** vorgemerkt werden. Unter Einstellungen lässt sich der Flugverkehr ausschalten.

**[Zürcher Altstadt](docs/Altstadt.md)** mit Trams in beiden Richtungen, Fussgängern, Anlegestegen und schaukelnden Booten. Die Engine blendet neu geladene Gebäude über die sichtbaren Häuser und Bäume dahinter. Der [Qualitätsvergleich](docs/Vergleich.md) und der [Entwicklungsplan](ENTWICKLUNGSPLAN.md) beschreiben die verbleibenden Lücken.

## Seit Version 0.7

**[Platzrunde ab Stand S5](docs/Samedan.md)** unter «Startposition» wählen. Die TBM 960 führt vom Kaltstart in Samedan über sechs Etappen durch das Engadin zurück zum Einweiser. **K** öffnet die Checkliste, **M** die Rollkarte. Mit **Z** rollt die Maschine zum nächsten Halt. Beim Hinausrollen bei **P** und nach der Landung bei **S2** erneut **Z** drücken. Start, Flug und Landung steuerst du selbst.

![Endanflug in Samedan](docs/S5-Anflug.webp)

**[Limmat · Altstadt & Turmuhren](docs/Altstadt.md)** im Fluggebiet wählen. Die erste Brücke trägt Strassenverkehr. Hinter der Münsterbrücke zeigt die Uhr von St. Peter die eingestellte Tageszeit. Vergleiche die [Ufer, Wolken und Spiegelungen](docs/Spiegelungen.md) auf Hoch und Ultra. Für gleichmässigere Bildabstände empfiehlt sich zunächst Hoch.

**[Manueller Flug](docs/Flugdynamik.md)** mit der EXTRA 330LX über Interlaken. Alle acht Flächenflugzeuge starten standardmässig in **MAN**. Mit **L** schaltest du die Stabilisierung **STAB** ein oder aus. Im manuellen Flug reagieren die Flugzeuge auf ihre Massenträgheit, die Anströmung einzelner Flügelabschnitte und einseitigen Auftriebsverlust.

**[Rangieren](docs/Hindernisse.md)** nach einem Halt vor einem Hindernis. Im Stand Schub auf Leerlauf stellen und Parkbremse lösen. **Umschalt + B** halten und mit **A/D** lenken.

## Seit Version 0.6

**[Platzrunde ab Stand E5](docs/Platzrunde.md)** unter Startposition auswählen. Die TBM 960 startet in Zürich mit abgestelltem Motor. Vor dem Anlassen mit **U** aussteigen, mit **E** die Tür und Treppe bedienen und mit **U** wieder einsteigen. Nach dem Kaltstart mit **M** die Rollkarte öffnen und die Parkbremse mit **8** lösen. Mit **Z** die optionale Rollhilfe bis E1 einschalten und am Halt erneut **Z** drücken. Zum Übernehmen genügt ein Lenkeingriff. Der Weg führt zur Piste 16, über sechs Flugabschnitte zurück zum Einweiser und zur Auswertung am Stand. Mit **J** lassen sich die Hinweise und Bodenpfeile ausblenden.

**[Vorfeldbetrieb](docs/Flugplatz.md)** in Zürich und Samedan mit je fünf animierten Personen und bremsenden Gepäckzügen. In der Aussenansicht werfen die Räder [Sprühwasser](docs/Gischt.webp) auf. Beim trockenen Aufsetzen gibt es Rauch und Reifenspuren. Beim H125 wirbelt der Rotor bodennah Partikel auf. Beim Öffnen der Tür ändert sich die Akustik. [27 Sekunden Hörprobe](docs/Vorfeld-Klang.mp3) aus der früheren Syntheseversion.

## Seit Version 0.5

**Stadtanflug** · Schweizer Gebäude erscheinen bereits in mittlerer Entfernung als räumliche Silhouetten. Im Nahbereich übernehmen die vermessenen Gebäudemodelle. [Messungen und Aufnahmen aus Zürich, Bern und Samedan](docs/Stadtflug.md) zeigen den Übergang mit und ohne Browsercache.

**In der TBM 960** mit **V** auf die drei Bildschirme schauen. Unter dem mittleren Bildschirm **MAP**, **ENGINE**, **ELEC** oder **CHECK** anklicken. Unter **ELEC** schaltet **GEN** den Generator um. **Umschalt + V** zeigt die Mittelkonsole. Den Leistungshebel mit der linken Maustaste ziehen. [Anzeigen und Hebel im Bild](docs/Flotte.md#daher-tbm-960).

**Vorfeld Zürich oder Vorfeld Samedan** im Menü «Startposition» mit der TBM oder Cessna 172 wählen. Am Standplatz mit **U** aussteigen. Draussen schaltet **E** die Tür und bei der TBM die Treppe um, **I** führt in die Kabine und **U** zurück an den Pilotensitz. Für den Weg über die Treppe übernimmt das Spiel die Kamera. [Bodenbetrieb und Einschränkungen](docs/Flugplatz.md).

**Talnebel** lässt sich bei einer frühen Morgenstunde über Samedan beobachten. Die Wolken haben ein unregelmässigeres Höhenprofil und eine zusätzliche tiefe Schicht. Feuchtigkeit und Nebel sind simuliert.

![Morgennebel im Engadin](docs/Samedan-Nebel.webp)

## Weitere Flugideen

**Über der Stadt** im Fluggebiet **Zürichsee** starten und rechts zum Ufer schauen. Unter **Wetter & Zeit → Nacht** wechseln Fenster und Siedlungen zur Nachtbeleuchtung. Auf dem See fahren Kursschiffe mit Kielwasser, auf den Strassen Autos und Lieferwagen. In den Einstellungen lassen sich die Verkehrsarten getrennt schalten. Die Bewegung ist simuliert.

![Ufer von Zürich mit gestreamten Häusern](docs/Zuerichsee-Tag.webp)

**Über den Wolken** die Jungfrau mit «Wolkentürme» oder für Kondensstreifen den Gotthard in 9’200 m Höhe mit dem A320 wählen. T schaltet auf ein anderes Flugzeug, M zeigt die Karte. Für Details am eigenen Flugzeug N wiederholt drücken. C führt zurück zur normalen Kamerawahl.

**Ton** startet nach einer Benutzerinteraktion, sofern er aktiviert ist. O schaltet ihn im Flug um. Im Klangmischer lassen sich die Pegel anpassen. 43 mit OpenAI Sound erzeugte und für den Simulator zugeschnittene FLAC-Dateien liefern Motoren, Fahrtwind, Wetter, Rollgeräusche, Mechanik und Signaltöne. Drehzahl, Last, Blickrichtung und Türstellung steuern den Mix. Gesprochene Meldungen nutzen die Sprachausgabe des Browsers. Die [ältere Hörprobe](docs/Klangprobe.mp3) zeigt die reine Synthese.

[Gebäude bei Tag](docs/Zuerich-Quartier.webp) · [Zürichsee bei Nacht](docs/Zuerichsee-Nacht.webp) · [Wolkentürme](docs/Wolkentuerme.webp) · [Tragfläche](docs/Tragflaeche.webp) · [Flugverkehr](docs/Kondensstreifen.webp)

## Flugauswahl

Auf dem PC stehen **Startort**, **Flugzeug** und **Wetter & Zeit** nebeneinander. Du kannst in jeder Spalte anfangen. Auf schmalen Bildschirmen scrollst du durch die drei Bereiche. **Startposition** und **Flug starten** bleiben unten erreichbar.

Wähle unter **Fluggebiete** einen Überflug, unter **Flugplätze** einen der neun Flugplätze oder unter **Szenen** eine Kombination aus Ort, Wetter und Uhrzeit. Eine Szene setzt die Wetter- und Zeitwahl neu. Danach kannst du beides ändern. Unter **Details** findest du je nach Wetterlage zusätzliche Regler für Wind und Wolken. Bei Livewetter bleibt die Uhrzeit frei wählbar.

Die lokale Suche findet 15 Fluggebiete und neun Flugplätze nach Name, Region oder ICAO-Code. Wer **LSZH** eingibt und **Enter** drückt, startet standardmässig auf der Zürcher Piste. Unter **Startposition** stehen auch Landeanflug, Kaltstart und je nach Flugzeug Übungsrunden zur Wahl. Für den Segler stehen Luftstart und Anflug zur Verfügung. Für weitere Orte kannst du die Online-Suche von swisstopo verwenden.

**Enter** übernimmt den ersten Treffer. Mit **Pfeil abwärts** gelangst du zu den Suchergebnissen und kannst mit den Pfeiltasten navigieren.

Mit **/** springst du zur Ortssuche. Unter **Flugzeug** siehst du alle neun Modelle mit Vorschaubild. Suche zum Beispiel nach **CJ4**, **Segelflugzeug** oder **HB-MER**. Mit den Pfeiltasten bewegst du den Fokus und mit **Enter** übernimmst du das Modell. **Strg + Enter** startet den Flug.

![Flugzeugauswahl mit den neun Modellen](docs/Trapanotto-Auswahl.webp)

Das Tastatursymbol oder **F1** öffnet die Steuerung. Im Flug pausiert die Simulation während der Suche. Gib zum Beispiel **Fahrwerk**, **G** oder **Fallschirm** ein. Mit **F1** oder **Esc** setzt du den Flug fort.

![Lokale Auswahl nach Ort und Startposition](docs/Startorte.webp)

Neun [reale Vorbilder](docs/Flotte.md) stehen zur Auswahl. Für einen tiefen Überflug **Fluggebiete → Brienzersee** und **Startposition → In der Luft** auswählen. Zweimal C und einmal H geben die Sicht frei. Auf «Hoch» und «Ultra» spiegeln die Seen sichtbare Berghänge, Wolken und Gebäude. Der Modus «Leistung» verwendet eine einfachere Himmelsspiegelung.

![Blick über den Brienzersee](docs/Brienzersee.webp)

## Erster Flug

**Über Interlaken** auf «Flug starten» klicken. Die Daher TBM 960 befindet sich bereits im Reiseflug. Halte **←** kurz gedrückt und lasse die Taste los. Die TBM rollt noch etwas weiter und bleibt dann in der Kurve. **BANK** zeigt die Schräglage in Grad und die Richtung. Mit **→** steuerst du zurück. Die Einstellung für **MAN** oder **STAB** bleibt im Browser gespeichert. Der H125 hat eine eigene Einstellung. Den Wolkenstand, die Tageszeit und den Westwind kannst du auch während der Pause anpassen.

**Ab Zürich** unter «Flugplätze» Zürich auswählen und die Startposition «Auf der Piste» verwenden. Bei der Daher TBM 960 mit W auf volle Leistung gehen. Ab ungefähr 75 kt die Nase mit ↓ sanft heben und die Taste nach dem Abheben loslassen. Mit G das Fahrwerk einziehen. Mit F die Klappenstufen bis 0 durchschalten. Bei einem Anflug vor der Landung das Fahrwerk wieder ausfahren. Nach dem Aufsetzen Schub reduzieren und B gedrückt halten.

**Im Helikopter** steuert W/S die Rotorleistung. Für den Schwebeflug liegt der neutrale Bereich im vereinfachten Modell bei ungefähr 54 Prozent. Zum Vorwärtsflug die Nase mit ↑ senken. **Im Segler** beginnt der Flug in der Luft. Die Simulation enthält vereinfachte Aufwindfelder.

## Kunstflug, Kabine und Fallschirm

**Kunstflug** gelingt im Spiel am einfachsten mit der EXTRA 330LX beim Luftstart über Interlaken. Mit **←** oder **→** eine ganze Rolle fliegen. **W** für Leistung und **↓** zum Ziehen für einen Looping halten. Im Modus **MAN** musst du die Maschine nach der halben Rolle selbst aus der Rückenlage bringen. Das Flugmodell berücksichtigt Schwerkraft, Geschwindigkeit, Richtung des Auftriebs und Strömungsabriss. Der Helikopter hat eine eigene Steuerung.

**Rundgang** im A320-200 mit **I** beginnen und mit WASD durch die Kabine gehen. Mit der Maus oder den Pfeiltasten umsehen, mit Umschalt schneller gehen. Noch einmal I bringt dich auf den Pilotensitz zurück. In der Luft läuft der Flug mit einfacher Stabilisierung weiter. Hindernissen und Gelände weicht das Flugzeug dabei nicht selbstständig aus. Bei kleinen Flugzeugen ist der Weg entsprechend kurz.

![Mittelgang in der A320-Kabine](docs/Kabine.webp)

**Am Boden** vollständig anhalten, dann mit **Umschalt + U** das Flugzeug automatisch abstellen und aussteigen. **U** funktioniert bei manuell abgestelltem Triebwerk und gesetzter Parkbremse. U bringt dich auch wieder auf den Pilotensitz. Bei der TBM und der Skyhawk folgt die Kamera dem Weg durch die Tür. Bei den übrigen Mustern wechselt sie direkt.

**Absprung** in der Luft mit **X**. **Leertaste** öffnet den Schirm. **A/D** steuern die Richtung, **W/S** verändern die Fahrt und **C** wechselt die Sicht. Die separate **Fallschirmautomatik** öffnet den Schirm in Bodennähe. Sie lässt sich in den Einstellungen abschalten. Nach einer gelungenen Landung kannst du zu Fuss weitergehen. Die Spielfigur lässt sich über das Pilotensymbol oder das Pausenmenü bedienen. Die Rückkehr zum Flugzeug nach einem Sprung erfolgt über einen Neustart.

Im freien Fall folgt die Aussenkamera der Körperhaltung. Sie fährt bei der Öffnung zurück und zeigt den Hilfsschirm, die neun Zellen und die Leinen. **S** bremst den offenen Schirm und verringert beim Anziehen kurzzeitig die Sinkrate.

| Freier Fall | Geöffneter Schirm |
| --- | --- |
| ![Springer mit Gurtzeug](docs/Freifall-Test.webp) | ![Neunzellenschirm](docs/Schirm-Test.webp) |

**Aufprall** kann abhängig von Fluglage, Geschwindigkeit und Geländeneigung zum Bruch der Maschine führen. Die Simulation bewegt die Teile einzeln und zeigt Staub und Funken. Bei einem schweren Einschlag mit Treibstoff steigt ein [Feuerball](docs/Brand-Test.webp) vom Aufschlagort auf. Das [brennende Wrack](docs/Rauch-Test.webp) rutscht weiter und beleuchtet die Umgebung. Der Wind trägt den Rauch davon. Beim Segler und mit leerem Tank entfällt der Brand. Die Bilder entstanden mit lokalem Testgelände. Mit **Esc** lässt sich die kurze Aufprallszene überspringen. Das Schadensmodell ist ein Spieleffekt.

## Übungsrunde Zürich in der Daher TBM 960

Unter **Flugzeug → Daher TBM 960** und **Startposition → Übungsrunde Zürich** wählen und auf **Flug starten** klicken. Die Maschine steht mit gesetzter Parkbremse auf der Piste. Die Runde ist für das Spiel erfunden. Sie dauert bei ruhigem Wetter etwa acht Minuten. Für einen freien Flug mit abgestelltem Motor an einem anderen Platz gibt es die Startposition «Kaltstart».

**Vor dem Anlassen** kannst du mit **U** aussteigen und um das Flugzeug gehen. Mit WASD bewegen, mit der Maus ziehen oder die Pfeiltasten zum Umsehen benutzen. Umschalt beschleunigt den Gang. **U** bringt dich wieder ins Cockpit. Der Rundgang steht auch nach dem Abstellen zur Verfügung, sobald der Propeller stillsteht und die Parkbremse gesetzt ist.

![Rundgang vor dem Start](docs/Rundgang.webp)

1. Mit **V** auf das Instrumentenbrett schauen. Die Checkliste hebt die nächste Aufgabe hervor. Auf die Kippschalter klicken oder **1**, **2**, **3** drücken. Nach dem Hochlauf mit **4**, **5**, **6** Avionik und Lichter einschalten. Mit **F** die erste Klappenstufe wählen, mit **8** die Parkbremse lösen. **V** bringt die normale Sicht zurück.
2. Mit **W** beschleunigen und ab etwa 75 kt mit **↓** sanft abheben. Fahrwerk mit **G** einziehen, Klappen mit **F** bis 0 durchschalten und Landescheinwerfer mit **6** ausschalten. Im Spiel sind rund 115 kt ein guter Ausgangspunkt für die Kurven.
3. Die sechs Punkte auf dem rechten Bildschirm der Reihe nach anfliegen. Die magentafarbenen Rauten auf dem linken Bildschirm markieren Zielkurs und Zielhöhe. Oben stehen der aktuelle Abschnitt und die Entfernung. Vor den Kurven schaltet die Führung abhängig von der Geschwindigkeit um. Du steuerst die Maschine selbst.
4. Im Queranflug erscheint die Landecheckliste. Für den Testflug im Spiel wurden etwa 93 kt und Klappenstufe 2 verwendet. Im Endanflug zeigt die zusätzliche horizontale Skala, wo die Pistenachse liegt. Die rote Anzeige GEAR erlischt, sobald das Fahrwerk ausgefahren ist.
5. Nach dem Aufsetzen Schub mit **S** reduzieren, mit **B** ganz anhalten und die Checkliste zum Abstellen abarbeiten. Erst nach dem Abstellen wird eine erfolgreiche Runde als abgeschlossen gewertet. Die Auswertung zeigt Sinkrate und Abstand von der Mittellinie.

![Schalter und Checkliste vor dem Start in Zürich](docs/Kaltstart.webp)

## Bedienung

| Eingabe | Wirkung |
| --- | --- |
| ↑ / ↓ | Nase senken / heben |
| ← / → | Links / rechts rollen |
| W / S | Schub oder Kollektiv erhöhen / senken |
| A / D | Seitenruder oder Bodenlenkung |
| Q / E | Trimmung senken / heben |
| F / G | Klappenstufe wechseln / Einziehfahrwerk betätigen |
| B oder Leertaste | Bremsen |
| Umschalt + B | Im Stand bei Leerlauf und gelöster Parkbremse zurückschieben, ausser beim H125 |
| L | Zwischen manuellem Flug (MAN) und Flughelfern (STAB) wechseln |
| C | Aussenansicht, Cockpit, freie Sicht |
| F6 | Turmfunk / ATIS des nächsten Schweizer Flugplatzes abrufen |
| F7 | Filmkamera umschalten |
| F8 | Geodaten und Ladezustand |
| F9 | Scheibenwischer in A320, H125 und King Air 360 |
| N | Detailansichten des eigenen Flugzeugs durchschalten |
| T | Anderes Flugzeug begleiten |
| O | Ton ein- oder ausschalten |
| H / M | Anzeigen ausblenden / Navigationskarte |
| P oder Esc | Pause, Hilfe, Wetter, Einstellungen und Flugauswahl |
| Linke Maustaste ziehen | Beim Rollen das Bugrad lenken, im Flug steuern |
| Rechte Maustaste ziehen | Kamera schwenken |
| Mausrad | Zoomen |
| 0 | Bordnavigation öffnen oder schliessen, im Flug in die Cockpitsicht wechseln |
| V / R | Instrumentenansicht umschalten / Cockpitblick zurücksetzen |
| Umschalt + V | TBM 960 und CJ4 · Mittelkonsole ansehen, Leistungshebel mit der Maus ziehen |
| I | Kabine betreten oder zum Sitz zurückkehren |
| E beim Rundgang | TBM 960 · Tür und Treppe, Skyhawk · linke Tür öffnen oder schliessen |
| U / Umschalt + U | Rundgang beginnen oder beenden / abstellen und aussteigen |
| X / Leertaste | Abspringen / Schirm öffnen |
| WASD / Umschalt | Gehen / schneller gehen |
| Umschalt + Ziehen / Mausrad | Blickpunkt seitlich und vertikal / vor und zurück verschieben |
| Y | Geplante Reise pausieren und Streckenkarte öffnen |
| Z | Platzrunden und TBM-Reiseflüge mit Stand E5 oder S5 · Rollhilfe bis zum nächsten Halt, zur Startposition oder zurück zum Stand |
| K / J | Checkliste / Hinweise und Bodenpfeile für Platzrunden und geplante Reisen ein- und ausblenden |
| 1 / 2 / 3 / 4 | Batterie / Kraftstoffventil / Triebwerk / Avionik |
| 5 / 6 / 7 / 8 | Positionslichter / Landescheinwerfer / Instrumentenlicht / Parkbremse |
| RANGE anklicken | Massstab der Cockpitkarte wechseln |

Das HUD zeigt Geschwindigkeit und Höhe in Knoten und Fuss. Im Cockpit der ASK 21 B stehen die metrischen Einheiten an den Instrumenten. AGL ist die Höhe des Flugzeugbezugspunkts über dem Gelände. Die magentafarbene Kartenlinie zeigt im freien Flug zum zugeordneten Flugplatz, auf der Cockpitkarte der Übungsrunde zum nächsten Wegpunkt. Die Auswertung einer Landung bezieht sich auf die ausgewählte Piste.

![Glascockpit mit Karte und künstlichem Horizont](docs/Cockpit.webp)

## Aufbau

Die Quellen unter `src/` sind in sechs Domänen gegliedert:

- `src/engine/` — WebGL2-Kern, Shader, AgX/Bloom/TAA/Kontakt-AO, Schattenkaskaden (`landlight.js`), HDR-Seespiegelung (`mirror.js`), Wolken (`weather.js`), Upload-Budget (`upload-budget.js`) und Mathe-Hilfen.
- `src/world/` — Kachel-Streaming, Höhenmodell (`world.js`, `quantized.js`, `decode.worker.js`), 3D-Gebäude (`city.js`, `city.worker.js`, `facades.js`), Wald (`forest.js`), Terrain-Material, Verkehr, Tiere und Vorfelder.
- `src/flight/` — Flugphysik mit 120 Hz (`flight.js`, `rigid-flight.js`, `aerobatics.js`), entkoppelte 3-Rad-Bodenkräfte (`wheel-forces.js`), Gamepad-/Joystick-Steuerung (`gamepad.js`), synthetischer Schweizer Turmfunk & ATIS (`atc.js`), POH-Referenzabgleich (`poh-calibration.js`), Routenplanung (`voyage.js`), Platzrunden und Flottendaten (`data.js`).
- `src/aircraft/` — 3D-Modelle, Fahrwerke (`undercarriage.js`), Bordsysteme und dedizierte Cockpits für TBM 960, Cessna 172, Citation CJ4 und weitere Muster.
- `src/audio/` — AudioWorklet-Synthese (`acoustics.js`), dynamische Samples (`sample-bank.js`, `public/audio/`), räumliche Akustik (`acoustic-scene.js`), Cockpit-Callouts (`callouts.js`) und VHF-Turmfunk (`atc-radio.js`).
- `src/ui/` — HUD (`hud.js`), Menüs (`ui.js`), persistente Einstellungen (`settings-store.js`), Steuerungshilfe (`controls-help.js`) und Kartenansichten. `src/main.js` verbindet Eingaben, Physik, Welt und Renderer.

«Leistung» verringert Auflösung und Sichtweite und deaktiviert Bäume. «Ultra» erhöht die Detailstufe und die Anzahl sichtbarer Kacheln. «Flugdaten» blendet Bildrate, Geländestufe und Kachelzahlen ein. Der Klangmischer regelt Gesamtlautstärke, Triebwerke, Umgebung sowie **Cockpit-Callouts & Warnungen** getrennt. Grafik-, Ton- und Helfereinstellungen werden lokal gespeichert.

### Streaming und Darstellung

- `src/districts.js` lädt [Vektorkacheln des Bundes](https://docs.geo.admin.ch/visualize-data/vector-tiles.html). `footprints.js` erzeugt im Worker Gebäude aus Grundrissen, Höhen und Innenhöfen. `roof-depth.js` trennt auf Hoch und Ultra die Tiefenberechnung der vereinfachten Häuser von den Detailmodellen.
- `src/apron.js`, `boarding.js`, `tbm-controls.js` und `tbm-display.js` gestalten Vorfelder, den Übergang in die TBM und deren Bedienung.
- `src/stream-city.js` bestimmt die Reihenfolge beim Laden aus Blickrichtung, Geschwindigkeit und Flugrichtung. Im Nahbereich werden auch Kacheln hinter der Kamera berücksichtigt. Eine schnelle Drehung löst dadurch seltener einen Neuaufbau aus. Neue Häuser erscheinen über 1,38 Sekunden leicht versetzt. Nach dem Verlassen des Ladebereichs bleiben sie mindestens 3,5 Sekunden erhalten und blenden dann über 2,2 Sekunden aus. Die bisherige Abschaltung bei 1’450 m über Grund ist durch einen Übergang zwischen 1’480 und 2’500 m ersetzt. In dicht bebauten Gebieten wird die Einblenddistanz je Blickrichtung aus der tatsächlichen Kachelauswahl geschätzt. Bei einer Kameradrehung bleibt die vorherige Reichweite kurz erhalten.
- `architecture.js` ordnet Teile der 3D-Geometrie anhand der Gebäude-ID zusammen. `facades.js` berechnet Fenster, Läden, Putz, Holz, Solarmodule und Dacheindeckungen. Kamine und Oberlichter sitzen auf geeigneten Dachdreiecken. Das sind gestalterische Ergänzungen. Die tatsächliche Farbe eines bestimmten Hauses kann abweichen.
- `weather.js` und `cloud-history.js` kombinieren dreidimensionale Dichtefelder mit der Bewegung der Kamera und dem Wind. `landlight.js` berechnet Schatten über zwei Entfernungsbereiche. `mirror.js` rendert eine gespiegelte Ansicht von Himmel, Gelände und Gebäuden am dominanten See. `optics.js` ergänzt Spiegelungen aus dem Bild und Kontaktabdunklung.
- `traffic.js` und `airspace.js` erzeugen Luftverkehr und Kondensstreifen. `routes.js`, `vehicles.js` und `towns.js` verarbeiten Strassen, Schifffahrtslinien und Siedlungsdichte. `acoustics.js` ergänzt die Samples um drehzahlsynchrone Impulse und Kabinenreflexionen. Solange die Dateien laden oder falls die Dekodierung fehlschlägt, liefert das AudioWorklet den Grundklang.

## Daten und Grenzen

© Daten: swisstopo, BAFU, BFE. Die Anwendung verwendet den [Terrain Service](https://docs.geo.admin.ch/visualize-data/terrain-service.html), [SWISSIMAGE und Landeskarte über WMTS](https://docs.geo.admin.ch/visualize-data/wmts.html), [3D Tiles für Gebäude und Vegetation](https://docs.geo.admin.ch/visualize-data/3d-tiles.html) und die [Ortssuche](https://docs.geo.admin.ch/access-data/search.html). Suchanfragen werden nach Enter an geo.admin.ch übermittelt. Es gelten die [Nutzungsbedingungen der Bundes-Geodaten-Infrastruktur](https://www.geo.admin.ch/en/general-terms-of-use-fsdi). Pistenendpunkte stammen aus den öffentlichen Daten von [OurAirports](https://ourairports.com/data/).

Die Simulation ist für Unterhaltung gedacht. Geometrie, Flugverhalten, Wetter und die gemeinsame Avionik sind vereinfacht. Die Ufermaske basiert auf [BAFU VECTOR25 Seen](https://api3.geo.admin.ch/rest/services/api/MapServer/ch.bafu.vec25-seen/legend). Sie erfasst einen Teil der Gewässer. Kleine Seen, Häfen und Ufer können vom aktuellen Luftbild abweichen. Die zusätzliche Spiegelkamera folgt der wichtigsten Wasserhöhe und berücksichtigt beide Wolkenschichten sowie Talnebel. Entlang der Zürcher Altstadt gibt es eine ergänzende, von Hand nachgezeichnete Flussmaske. Der Verlauf der Verkehrswege und die Siedlungsdichte stammen aus [swissTLMRegio](https://www.swisstopo.admin.ch/de/landschaftsmodell-swisstlmregio). Die vereinfachten Linien können neben realen Fahrspuren liegen. Flugbewegungen und Abfahrtszeiten sind fiktiv. Für die TBM gibt es in Zürich und Samedan zusätzlich je einen Start am Vorfeld. An den übrigen Plätzen beginnt der Bodenbetrieb auf der Piste. Pro Flughafen gibt es eine ausgearbeitete Piste und die verfügbaren Geodaten. Kollisionen berücksichtigen das Gelände, geladene Gebäudedetails, zwei Zürcher Brücken und ausgewählte Vorfeldobjekte. Ausgenommen bleiben Bäume, vereinfachte Ferngebäude und der allgemeine Verkehr. Die lokale Projektion ist für regionale Flüge ausgelegt. An den Datenrändern, bei steilen Felswänden und während des Nachladens können Unschärfen oder sichtbare Detailwechsel auftreten. Die Verfahren und Anzeigen sind für die reale Luftfahrt ungeeignet.

### Lokale Daten erneut erzeugen

Die vorbereiteten Dateien in `public` gehören zum Projekt. Für den normalen Start sind keine der folgenden Schritte nötig.

1. `node scripts/cloud-volume.js` erstellt das Wolkenvolumen, `node scripts/lakes.js` die komprimierten Seeumrisse aus dem Bundesdienst.
2. Für die Verkehrswege die [Ausgabe 2026 als SHP in LV95](https://data.geo.admin.ch/ch.swisstopo.swisstlmregio/swisstlmregio_2026/swisstlmregio_2026_2056.shp.zip) entpacken. Die Dateien mit den Basisnamen `swissTLMRegio_Road`, `swissTLMRegio_Ship` und `swissTLMRegio_Building` jeweils mit den Endungen `.shp` und `.dbf` in ein gemeinsames Verzeichnis legen. Aus dem Projektordner `node scripts/routes.js PFAD_ZUM_VERZEICHNIS` aufrufen. Das Skript erzeugt `routes.bin` sowie `settlements.bin`.
3. `node scripts/soundcheck.js` erzeugt die Klangprobe als WAV-Datei.

## Qualitätssicherung

Mit `npm.cmd test` laufen die lokalen Modultests einschliesslich der [Reise Zürich–Samedan](docs/Flugplanung.md). `npm.cmd run journey-replay` prüft den Flug in Edge mit vereinfachtem Testgelände ohne externe Verbindungen. Für die Prüfungen mit externen Daten gelten die [Nutzungsbedingungen von geo.admin.ch](https://docs.geo.admin.ch/get-started/overview.html#fair-use). Bei HTTP 403 die Anfragen stoppen und keine weiteren Live-Tests starten.

Weitere Prüfungen lassen sich einzeln starten.

| Befehl | Prüfumfang |
| --- | --- |
| `npm.cmd run format:check` | Prüft Code-Formatierung mit Prettier |
| `npm.cmd run lint` | Prüft statische Code-Qualität mit ESLint |
| `npm.cmd run typecheck` | Vollständige TypeScript-Typprüfung (`checkJs`) über alle sechs `src/`-Domänen |
| `npm.cmd run ci-smoke` | Schneller Offline-Playwright-Smoketest auf lokalem Testgelände (Teil der CI) |
| `npm.cmd run streaming-bench` | Reproduzierbarer Offline-Streaming-Benchmark (105 m/s Tiefflug, Hoch & Ultra, P99-Ziel < 16,7 ms auf Hoch) |
| `npm.cmd run livery-test` | 3D-Aufnahmen der neun Modelle von beiden Seiten, der Tragflächen und der TBM-Verglasung ohne externe Verbindungen |
| `node tests/runway-paint.js` | Kontrast und zeitliche Stabilität der Pistenmarkierungen in WebGL2 über 60 Bewegungsschritte |
| `node tests/cloud-render.js` | Elf Himmelsansichten mit drei Qualitätsstufen, Messung der Wolkendeckung und Bildstabilität |
| `node tests/impact-scenes.js --profile` | Fünf Zeitpunkte vom Einschlag bis zum abziehenden Rauch auf lokalem Testgelände |
| `npm.cmd run cache-test` | Zwei Browserstarts mit gleichem Profil, Kachelabrufe, Speichergrenzen und Löschen mit synthetischen Daten |
| `node tests/career-browser.js --profile` | Mission in Edge mit lokalem Testgelände, Aufsetzen, Wiederholung, Rang, Rückkehr und Kaltstart am Stand |
| `node tests/intercity.js --profile --career` | Alpenkurier mit lokalem Testgelände, von E5 nach S5 mit Flugauswertung |
| `node tests/terminal-scenes.js --profile` | Vorfeld, Beleuchtung, Einweiser und Windsäcke |
| `node tests/landscape-render.js --profile` | Oberflächen, Bäume und Wolken mit vereinfachtem Testgelände |
| `node tests/menu-performance.js --profile` | Vergleich von Grafikstufen, Wolkenflug und Cockpit in Edge mit lokalem Testgelände. Misst Bildabstände und prüft die HUD-Grösse bei 125 % Skalierung |
| `npm.cmd run startup-test` | Drei parallele Auswahlen, statisches Menü, Startortsuche, Flugstart und Abbruch, Sprung mit Schirm, Livewetter mit Testdaten, Minimap und Kartenwechsel, Menüstart mit verzögerten Testkacheln, Filmkamera, Rückkehr, Datenausfall, fehlendes WebGL2 und reduzierte Bewegung in Edge |
| `npm.cmd run plan-test` | Streckeneditor, Tank und Zuladung, Kartenwechsel, Umleitung im Flug |
| `npm.cmd run journey-test` | Längerer Browserflug mit gestreamten Daten und automatischer Steuerung |
| `npm.cmd run walkthrough-test` | Einsteigen und Instrumente in Skyhawk und TBM |
| `npm.cmd run weather-route-test` | Wetterübergänge auf langen Strecken |
| `npm.cmd run engadin-test` | Komplette S5-Runde mit Rückkehr |
| `npm.cmd run aerobatics-test` und `npm.cmd run flight-rates` | Rolle und Looping in Edge, Messungen mit drei Physikfrequenzen |
| `npm.cmd run obstacle-test` | Empfang, Rangieren und Kollisionen mit gestreamten Gebäuden |
| `npm.cmd run landmark-test` | Neun Stadtansichten aus fester Perspektive |
| `npm.cmd run roof-test` | Vergleich der Überblendung in drei Ortschaften |
| `npm.cmd run reflection-test` | Spiegelungen, Wolken und Nebel bei Tag und Nacht |

Die Modultests laufen mit `npm.cmd test`. Mit `$env:LIVE=1` prüfen sie zusätzlich drei Flugplatzhöhen und fliegen die Übungsrunde mit einem geladenen Höhenprofil. Für diesen Physiktest erzeugt das Testprogramm die Steuereingaben. Der Browserdurchlauf prüft den Kaltstart per Maus, den Kartenmassstab, die Checklisten und das Abheben. Der folgende Befehl baut die Anwendung und führt die Standardprüfungen in separaten Edge-Testprofilen und in Node.js aus. Die Bildschirmaufnahmen liegen danach unter `.playwright`.

```powershell
$env:LIVE = '1'
npm.cmd run verify
```

Die Szenen und das Wetter prüfst du mit `npm.cmd run scenic-test`, `npm.cmd run front-menu-test` und `npm.cmd run front-test`. Für die Skyhawk und den A320 am Zürcher Rollhalt gibt es `npm.cmd run skyhawk-test` und `npm.cmd run field-traffic-test`. `npm.cmd run skyline-test` vergleicht die Bildänderungen beim Laden von Häusern im Überflug. Die Zusatztests jeweils einzeln starten.

Die zusätzlichen Prüfläufe `npm.cmd run ramp-test`, `npm.cmd run boarding-test`, `npm.cmd run airport-test` und `npm.cmd run weather-test` decken die beiden neuen Startpositionen, die Kamerafahrt durch die Tür, den Bodenverkehr und das Wetter in Interlaken und Samedan ab.

Mit `npm.cmd run district-test` zwölf Vergleichsflüge mit echten Daten durchführen. Für jedes Strecken- und Netzpaar startet Edge mit einem temporären Profil. Die zweite Fahrt verwendet den gefüllten Cache. Der Test speichert die Messwerte in `.playwright/arrival-matrix.json`.

Mit `npm.cmd run scenery-test` verschiedene Höhen über dem Brienzersee und die Zürcher Piste testen. `npm.cmd run night-test` prüft den Zürichsee, einen Schwenk um 180°, die Beleuchtung und die Übergänge beim Laden. Mit `$env:FLYOVER='1'` misst dieser Test zusätzlich eine 16 Sekunden lange Kamerafahrt mit 105 m/s in Richtung Stadt. Zusammen mit `$env:QHD='1'` nutzt er für die Messfahrt 2’560 × 1’440 Pixel und Ultra.

Mit `npm.cmd run mission-test` die [gesamte Platzrunde einschliesslich Vorfeld](docs/Platzrunde.md) vom Rundgang bis zum Aussteigen in Edge testen. Mit `$env:WET='1'` denselben Test bei Regen ausführen. Mit `$env:TAXI='1'` die Rollhilfe und den manuellen Eingriff per Maus einbeziehen. Mit `$env:NIGHT='1'` um 21.45 Uhr beginnen. Die zusätzlichen Programme `npm.cmd run crew-test`, `npm.cmd run ground-effects-test` und `npm.cmd run ground-sound-test` prüfen Einweiser, Bodeneffekte und Ton. Mit `npm.cmd run sound-demo` lässt sich die Hörprobe neu erzeugen.

Für einen zusätzlichen Durchlauf der kürzeren Übungsrunde ab Piste in Edge nach Abschluss von `verify` den Befehl `npm.cmd run circuit-test` verwenden. Ein eigener Vite-Testserver beschleunigt die Simulationszeit und liefert die Steuereingaben. Dabei lädt die Anwendung die Geländedaten im Flug. Der Test speichert unter anderem [Endanflug](docs/Endanflug.webp) und [Abschluss der Runde](docs/Abgestellt.webp) als Bildschirmaufnahmen. Die Teststeuerung gehört ausschliesslich zum Testserver.

Vite meldet beim Build, dass es das Node-Modul `node:fs` aus dem universellen Draco-Decoder im Browser ausschliesst. Der Worker lädt den WebAssembly-Decoder über HTTP. Der Gebäudetest deckt diesen Pfad ab. Die Flugplanung wird beim Öffnen separat geladen.

[Entwicklungsplan und Abnahme](ENTWICKLUNGSPLAN.md) · [Vergleich mit MSFS 2024](docs/Vergleich.md)
