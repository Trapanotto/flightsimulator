# Touch-Steuerung

Auf Telefonen und Tablets ohne Maus erscheinen im Flug Bedienelemente auf dem Bildschirm. Auf anderen Geräten mit Touchscreen lassen sie sich unter **Einstellungen → Touch-Steuerung** einschalten. Quer- und Hochformat funktionieren, quer bleibt mehr Sicht.

| Element | Wirkung |
| --- | --- |
| Hebel links | Schub, im H125 Kollektiv. Er bewegt sich ab seiner aktuellen Stellung und springt nicht zum Finger. |
| Knüppel rechts | Rollen und Nicken, am Boden lenken. Nach unten ziehen hebt die Nase. |
| **◀ ▶** | Seitenruder, solange gedrückt |
| **Bremse** | Radbremsen, im Segelflugzeug Bremsklappen |
| **Fahrwerk**, **Klappen** | Zeigen die aktuelle Stellung. Sie fehlen bei Flugzeugen ohne diese Ausrüstung. |
| **Mehr** | Checkliste, Navigationskarte, Flughelfer, Parkbremse, Landelicht, Trimmung und Hinweise zur Strecke |
| **Bedienung** | Blendet die Elemente aus, zum Beispiel um im Cockpit alle Schalter zu erreichen |

Ein Finger auf der Landschaft schwenkt den Blick, zwei Finger zoomen. Schalter im Cockpit lassen sich antippen. Zu Fuss und in der Kabine geht die Figur mit dem Knüppel, am Rand der Führung schneller. Am Fallschirm lenkt er den Schirm.

Im manuellen Modus richtet sich das Flugzeug nicht selbst auf. Für den Einstieg hilft **Mehr → Flughelfer**.

## Prüfung

`npm run build` und danach `node tests/touch-controls.js` fliegen den fertigen Build in Edge mit mehreren emulierten Fingern gleichzeitig. Der Test prüft auch Überlappungen in beiden Formaten. Ein echtes Telefon ersetzt er nicht. Bilder liegen in `.playwright/touch-*.jpg`.
