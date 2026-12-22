# Cockpit, Checklisten und Autopilot

**C** öffnet die Cockpitansicht. **V** bringt die Instrumente näher. Mit **K** blendest du die Checkliste ein. Die türkisfarbenen Ecken auf dem Instrumentenbrett kennzeichnen den nächsten passenden Schalter oder Hebel. Der Rahmen wandert mit der Liste weiter. Er erscheint, wenn das Spiel ein passendes Bedienelement am Brett findet und das HUD eingeschaltet ist.

In der **Skyhawk** und der **Citation CJ4** kannst du die Werte direkt am Drehknopf mit dem Mausrad ändern. Das funktioniert beispielsweise an der Druckreferenz und der Kursmarke. Abseits der Regler zoomst du weiter wie gewohnt. **Umschalt + Mausrad** verschiebt die Sitzposition.

![Kaltstart mit türkisfarbener Markierung an der roten BAT-Wippe](c172-cold.webp)

## Erste Kurve mit der Cessna 172

Wähle **Interlaken**, **Cessna 172**, **Klar** und **In der Luft**. Wechsle nach dem Start mit **C** und **V** zu den Instrumenten. Der Autopilot sitzt ganz oben am Funkblock. Die rote Wippe **ALT** unten links schaltet den Generator.

![Skyhawk mit aktiver Kursführung und vorgemerkter Zielhöhe](c172-automatic.webp)

1. **SYNC** setzt die orange Kursmarke auf deine Flugrichtung. **AP** aktiviert die Servos, richtet die Flügel waagrecht aus und hält die angezeigte Höhe. **HDG** aktiviert die Kursführung.
2. Drehe am Knopf rechts unter dem Kurskreisel zwei Schritte nach oben. Die Marke wandert um 10 Grad. Beobachte, wie sich die Steuerhörner bewegen und die Maschine vor dem neuen Kurs aus der Kurve rollt.
3. Stelle mit **SEL** links oder rechts oben am Funkblock eine Zielhöhe ein. Jeder Schritt verändert die Vorwahl um 100 Fuss. Den Wert liest du rechts neben dem Funkblock unter **SEL / FT** ab.
4. Drücke **ARM**. Bei höherem Ziel steigt die Maschine im Spiel zunächst mit 400 ft/min, bei tieferem sinkt sie mit 500 ft/min. Die beiden **VS**-Knöpfe am Entfernungsmesser ändern die Vorgabe in Schritten von 100 ft/min. Vor dem Ziel wechselt die Anzeige von **VS** zu **ALT**.
5. Mit **ALT** am Autopiloten hältst du sofort die aktuelle Höhe. Mit **VS** kannst du die momentane Steig- oder Sinkrate übernehmen. Bei einer Vorgabe, die vom vorgemerkten Ziel wegführt, erlischt **ARM**. Ein erneuter Klick auf **AP** übergibt dir wieder die Steuerung.

Die Leistung steuerst du selbst. Lenkbewegungen, Trimmung, geringe Fahrt, eine ungewöhnliche Fluglage, fehlender Kreiselunterdruck, Ausfall der Avionik und geringe Bodenfreiheit lösen im Spiel die Abschaltung aus. **AP DISC** blinkt bei der Übergabe. Bei einer automatischen Abschaltung erscheint zusätzlich eine Meldung mit dem Grund.

## Weitere Bedienung

| Bedienelement | Wirkung |
| --- | --- |
| **TEST** beim Kennzeichen | Lässt die sechs Kontrolllampen kurz aufleuchten. Die Batterie muss eingeschaltet sein. |
| **CHRONO** am rechten Monitor | Startet, stoppt und löscht die Zeitmessung mit aufeinanderfolgenden Klicks. Der Zähler verwendet die Flugzeit und steht beim Pausieren still. |
| **XPDR** | Die acht Zifferntasten übernehmen einen vierstelligen Code. Bei unvollständiger Eingabe bleibt nach acht Sekunden der vorige Wert erhalten. Klick auf die Anzeige wechselt zwischen Bereitschaft und ALT. |
| Rechter Monitor | Zeigt zusätzlich Steig- oder Sinkrate, Spannung, Verbrauch pro Stunde und die rechnerische Restflugzeit bei gleichbleibendem Verbrauch. Mit gedrückter rechter Maustaste kannst du nach rechts schauen. |

Die Anzeigen und Regler sind für den Simulator gestaltet. Das System hat weder eine automatische Schubregelung noch eine Kopplung an den Flugplan oder eine automatische Landung. Es bewegt im Spiel die Steuerflächen in beiden Physikmodellen. Die Bergkulisse liegt ausserhalb seiner Kursplanung.

## Technische Prüfung

Die Tests verwenden lokales Testgelände. Der Screenshot zeigt den laufenden Simulator mit vereinfachten Testtexturen. Für die Geräteprüfung sind keine Anfragen an den Geodienst nötig.

- `node --test tests/c172-pilot.test.js tests/c172-systems.test.js` prüft die Bedienung, die 47 Trefferbereiche sowie Kurs- und Höhenwechsel mit und ohne Flughelfer.
- `node tests/c172-cockpit.js --profile` prüft Kaltstart, Instrumentenansicht, Maus, Transponder, Beleuchtung, Höhenvorwahl und manuelle Übernahme in Edge.
- `node tests/cj4-cockpit.js --profile` prüft den Start der Citation und ihre 31 Ziele im Cockpit.
