# Lebendige Schweiz

## Was du im Simulator entdecken kannst

Über Zürich West, Interlaken, Samedan, Bern, Genf, Luzern, Lugano, Sion und Brienz gibt es je einen zweigleisigen Bahnabschnitt. Die fünfteiligen Triebzüge halten kurz und beschleunigen wieder. Jede Wagenachse richtet sich nach der Streckenführung. Oberleitung, Masten und Gleise folgen dem geladenen Gelände.

Auf den Strassen fahren zusätzlich Linienbusse und Lastwagen. Die dichteste Qualitätsstufe berücksichtigt bis zu 165 Strassenfahrzeuge pro Umgebung. Fussgänger gehen entlang kleinerer Strassen. Nachts dünnt ihre Zahl aus. Der Schalter **Strassenverkehr** steuert auch die neuen Züge und Fussgänger.

An allen neun Flugplätzen fahren gelbe Servicefahrzeuge mit blinkenden Dachleuchten und Tankwagen auf eigenen Runden abseits der Piste. Der Schalter **Flugverkehr** steuert diese Fahrzeuge und die Vogelschwärme. In den höheren Qualitätsstufen kreisen Vögel über Weiden und folgen Fähren. An 13 ausgewählten Standorten grasen Kühe und Kälber. Die Herden und Sehenswürdigkeiten sind an die Gebäudedarstellung gekoppelt.

Der Genfer Jet d’Eau ändert seine Neigung mit dem Wind. Die Fontäne wird im Spiel abends und bei starkem Wind abgeschaltet. Weitere neue Orientierungspunkte sind das Berner Bundeshaus, der Luzerner Wasserturm und die Kapellbrücke, der Säntisturm und das Sphinx-Observatorium.

Die Wellen berücksichtigen die Windrichtung des Livewetters. Kreuzende Wellenzüge bewegen sich mit unterschiedlichen Geschwindigkeiten. Bei stärkerem Wind hellen Wellenkämme auf. Im Zürcher Limmatabschnitt wandern kleine Strömungswirbel flussabwärts. Unterhalb der beiden Brücken fächert sich die Strömung an den Pfeilern auf. Fähren heben und neigen sich leicht. Zwei Streifen aufgewühlten Wassers folgen dem Heck.

## Visuelle Prüfung

Alle folgenden Bilder stammen aus einem lokalen WebGL2-Test des Simulators. Die Testfläche ist eben und enthält keine gestreamten Luftbilder, Geländehöhen oder Stadtquartiere. Dadurch lassen sich die neuen Objekte, Beleuchtung und Bewegungen aus derselben Kamera vergleichen. Die Vergleichspaare zeigen Schaltzustände und Zeitpunkte desselben Programmstands.

| Strassen- und Schienenverkehr aus | Dieselbe Kamera mit Verkehr |
| --- | --- |
| ![Testfläche ohne Verkehrsobjekte](lebendige-schweiz/rail-0-15-true.jpg) | ![Gleiskorridor mit Triebzug und Oberleitungen](lebendige-schweiz/rail-0-15.jpg) |

| Nachtbetrieb der Bahn | Weide mit Herde |
| --- | --- |
| ![Beleuchtete Wagen und ferne Scheinwerfer](lebendige-schweiz/rail-10-21.jpg) | ![Kühe und Kälber im Nahbereich](lebendige-schweiz/cow-2-15.jpg) |

| Servicefahrzeug am Tag | Dieselbe Position bei Nacht |
| --- | --- |
| ![Gelber Vorfeldwagen mit Schachbrettmuster](lebendige-schweiz/service-0-15.jpg) | ![Dachleuchten und Lichtkegel](lebendige-schweiz/service-0-21.jpg) |

| Bern | Luzern |
| --- | --- |
| ![Drei Kuppeln des Bundeshauses](lebendige-schweiz/palace-0-17.jpg) | ![Holzbrücke und Wasserturm](lebendige-schweiz/chapel-0-15.jpg) |

| Säntis | Jungfraujoch |
| --- | --- |
| ![Sendeanlage mit Antennen](lebendige-schweiz/tower-0-17.jpg) | ![Sphinx-Observatorium mit umlaufender Plattform](lebendige-schweiz/sphinx-0-15.jpg) |

| Genfer Fontäne | Fähre und Kielwasser |
| --- | --- |
| ![Wasserstrahl und Sprühnebel](lebendige-schweiz/jet-5-17.jpg) | ![Ausflugsschiff mit Spiegelbild](lebendige-schweiz/ferry-2-16.jpg) |

| Flussoberfläche | Zwei Sekunden später |
| --- | --- |
| ![Bewegte Oberfläche bei Sekunde zwei](lebendige-schweiz/river-2-15.jpg) | ![Dieselbe Stelle bei Sekunde vier](lebendige-schweiz/river-4-15.jpg) |

## Reproduzieren

`node tests/living-profile.js --profile` startet einen eigenen lokalen Vite-Server und prüft 15 Ansichten in Edge. Die Testseite erlaubt ausschliesslich Anfragen an diesen lokalen Server. Sie speichert die Bilder unter `.playwright/living`.

`node --test --test-concurrency=2 tests/living-motion.test.js tests/limmat.test.js tests/quays.test.js tests/city.test.js tests/reflections.test.js tests/field-traffic.test.js` prüft Bewegungen, Abstände, Geländeauflage, gültige Geometrie, Schalter und die bestehenden Verkehrs- und Wasserfunktionen.

## Grenzen

Die Bahnabschnitte, Servicewege, Weiden und Landmarken sind für den Simulator von Hand angenähert. Das Streckennetz ist unvollständig. Fahrpläne, genaue Gebäudekonturen und tatsächliche Betriebszeiten werden nicht abgerufen. Überschneidungen mit Gebäuden, Geländekanten und anderen Fahrzeugen können auftreten. Die neuen Verkehrsobjekte haben keine Kollisionskörper und greifen nicht in die Rollfreigaben ein. Das Wasser nutzt eine animierte Oberfläche mit lokalen Strömungsmustern. Eine hydrodynamische Berechnung und Schwimmerauftrieb sind nicht enthalten.
