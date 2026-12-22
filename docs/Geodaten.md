# Wenn im Anflug Geländedaten fehlen

Mit **F8** öffnest du im Flug die Geodatenanzeige. Sie ist auch über **Esc → Geodaten** und die Einstellungen erreichbar. Während der Pause bleibt die Maschine stehen. Der Ladevorgang und die Anzeige laufen weiter. Bei einer geplanten Reise zeigt die Karte die Zielpiste, die Position der Maschine und die benötigten Geländekacheln. Grün bedeutet geladen, Orange markiert eine Lücke. Die Belegung der Piste durch andere Flugzeuge wird separat angezeigt.

| [Eine Kachel fehlt](Daten-Samedan-Luecke.webp) | [Alle sechs Kacheln sind geladen](Daten-Samedan-Bereit.webp) |
| --- | --- |
| ![Piste 03 mit fünf von sechs Kacheln](Daten-Samedan-Luecke.webp) | ![Grüne Abdeckung in Samedan](Daten-Samedan-Bereit.webp) |

**Wenn das Spiel im Endanflug pausiert**, prüfe zuerst die Karte. Sobald der fehlende Abschnitt grün ist, schliesse die Anzeige und wähle **Weiterfliegen**. Bei einer längeren Störung lässt sich über **Streckenkarte** das Ziel wechseln. Auch nach erfolgreichem Nachladen bleibt die Simulation bis zur Eingabe angehalten.

## Was die Karte prüft

Innerhalb von 8 km um das Ziel bekommen die letzten 1’920 m des Anflugs, die ganze Piste und die modellierten Rollwege mit den Standplätzen Vorrang. Die Engine prüft auch die Flächen hinter der Kamera. Der Schutz greift im letzten Abschnitt eines geplanten Flugs ab 1’800 m vor der Schwelle bis zum Bahnende, höchstens 520 m seitlich und bis 220 m über Platzhöhe. Er bleibt beim Ausrollen im Prüfbereich aktiv.

Für den Boden unter der Maschine und die geschützte Fläche ist die Geländestufe 13 erforderlich. Die Prüfung betrifft die Höhen. Falls ein Luftbild fehlt, nutzt die Engine den passenden Ausschnitt einer gröberen Aufnahme, sofern diese verfügbar ist. Das gilt auch in der Wasserspiegelung. Gebäude, Bäume und Luftbilder können deshalb noch nachladen, wenn die Karte bereits grün ist.

## Datenverbrauch

**Daten sparen** reduziert die Zahl paralleler Abrufe von zwölf auf fünf und die Rate neuer Anfragen auf 42 Prozent. Ab 3,5 km Entfernung wird gröberes Gelände zugelassen. Die Zielpiste behält ihre Mindestauflösung. In der Automatik sinkt die Abrufrate bei mehr als 820 ms geglätteter Ladezeit ebenfalls. Bei normaler Last stehen im Mittel bis zu 48 neue Abrufe pro Sekunde und ein anfänglicher Vorrat für zwölf Anfragen bereit. Hintergrundbilder lassen zwei parallele Plätze für wichtigere Daten frei.

Die Werte neben der Karte erfassen die vom Browser bereitgestellten Antwortinhalte seit dem Start der Seite. Kompression und der HTTP-Cache des Browsers beeinflussen die tatsächlich übertragenen Bytes. Die Anzeige eignet sich deshalb nur zur Orientierung. Gleichzeitig angefragte identische Daten werden gemeinsam geladen. In der Sitzung bleiben höchstens 64 MiB oder 2’400 Einträge bis zu zehn Minuten im Arbeitsspeicher. Kürzere Gültigkeitsfristen werden berücksichtigt. Ortssuchen, Metadaten und Antworten mit `no-store` oder `no-cache` sind davon ausgenommen.

Für den nächsten Start speichert der Simulator abgerufene öffentliche Kacheln von swisstopo in IndexedDB. Der Speicher ist auf 384 MiB und 8’000 Kacheln pro Browserprofil und Ursprung begrenzt. Die ältesten Einträge weichen zuerst. Die vollständige URL mit der Datenversion dient als Schlüssel. Angaben zur Gültigkeit in der Antwort begrenzen die Wiederverwendung auf höchstens sieben Tage, ohne Frist gilt ein Tag. Abgelaufene Kacheln werden bei Bedarf neu geladen. Ortssuche, Metadaten und Wetter bleiben ausserhalb dieses Speichers.

**F8** zeigt Grösse und Treffer. Das Leeren entfernt den dauerhaften Kachelspeicher des Spiels. Der HTTP-Cache des Browsers bleibt unabhängig davon bestehen. Ist IndexedDB gesperrt oder voll, funktioniert der Abruf über das Netz weiterhin.

Bei HTTP 429 wartet die Warteschlange und berücksichtigt `Retry-After`. Bei HTTP 403 bricht sie laufende Abrufe ab und sperrt weitere Anfragen auf der geöffneten Seite. Bereits geladene Daten bleiben verwendbar. Bei einer Sperre die [Fair-Use-Vorgaben des Bundes](https://docs.geo.admin.ch/get-started/overview.html#fair-use) beachten und die Live-Abrufe einstellen.

## Testflug Zürich E5 – Samedan S5 in Version 0.10

Der [aufgezeichnete Flug](Streckenflug-010.json) prüft die Physik, die Anzeigen und den Umgang mit einer verspäteten Kachel. Mit `npm.cmd run outage-test` läuft er im isolierten Edge-Profil. Ein Testpilot steuert die TBM im Zeitraffer. Das Testgelände basiert auf 601 Höhenwerten eines früheren Streckenprofils. Der Test interpoliert seitlich, ebnet die Flugplätze und liefert einfache Testtexturen. Der Testserver hebt die Begrenzung für neue Abrufe auf 20’000 pro Sekunde an. Die normale Rate und das Verhalten bei HTTP 403 und 429 werden separat in den Modultests geprüft.

| Entfernung vor der Schwelle | Unterbrechung in simulierter Zeit | Grösste Höhenänderung je Physikschritt |
| ---: | ---: | ---: |
| 5 km | 24,24 s | 3,24 cm |
| 2 km | 4,08 s | 3,12 cm |
| 500 m | 11,07 s | 2,93 cm |

Ein Physikschritt dauert 1/120 Sekunde. Die Messung enthält die normale Sinkbewegung. Bei der zweiten Unterbrechung blieb eine Kachel absichtlich aus. Die Simulation pausierte rund 1’790 m vor der Schwelle. Position, Höhe und Simulationszeit blieben während der Pause konstant. Die Anzeige wechselte von fünf auf sechs geladene Kacheln. Die letzte Unterbrechung reichte über die Schwelle hinaus. Die bereits aufgelöste Piste blieb benutzbar.

Von 6’686 geladenen Höhenkacheln fiel keine dauerhaft aus. Das lokale Testprofil liefert für 911 Anfragen nach Stadtinhalten und eine Anfrage nach Geländemetadaten absichtlich HTTP 404. Diese 912 Antworten erscheinen im Fehlerzähler. Der Lauf belegt weder die Qualität der Luftbilder noch die Ladezeit des echten Geodienstes. Der vollständige Flug mit Live-Daten steht nach einer früheren Sperre mit HTTP 403 noch aus.

| [Rollhalt in Zürich](Daten-Zuerich.webp) | [Querung in Samedan](Reise-S2.webp) | [Ankunft](Reise-010.webp) |
| --- | --- | --- |
| ![Anflugkarte in Zürich](Daten-Zuerich.webp) | ![Platzverkehr bei S2](Reise-S2.webp) | ![Auswertung am Stand S5](Reise-010.webp) |

Die TBM passierte alle elf Wegpunkte. Über 212,77 km verbrauchte sie 113,68 Liter. In Zürich und Samedan fanden je drei simulierte Flugbewegungen statt. An den Halten wartete die Maschine 51 und 45 Sekunden. Sie setzte mit 360 ft/min auf und stand am Ende 0,73 m vom vorgesehenen Standpunkt entfernt. Die Werte bilden diesen einzelnen Testflug ab.
