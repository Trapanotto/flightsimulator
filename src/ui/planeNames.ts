// Display names and short descriptions of the aircraft (one source for menu, loading screen and toasts).
import type { AircraftId } from '../sim/types';

/** Short display name: fits on one line in the loading screen and in the navigation. */
export const PLANE_NAME: Record<AircraftId, string> = {
  pc21: 'Pilatus PC-21', fa18: 'F/A-18C Hornet', c172: 'Cessna 172', c172f: 'Cessna 172 Amphibium', a320: 'Airbus A320',
};

/** Card text. The name is the card heading, so it is not repeated here. */
export const PLANE_BLURB: Record<AircraftId, string> = {
  pc21: 'Turboprop-Trainer der Schweizer Luftwaffe. Präzise, agil und kunstflugtauglich.',
  fa18: 'Mehrzweck-Kampfjet mit Nachbrenner. Hohe Leistung, hohe Geschwindigkeit.',
  c172: 'Der gutmütige Klassiker der Allgemeinen Luftfahrt. Ideal für den Einstieg.',
  c172f: 'Schwimmer mit einziehbarem Radfahrwerk. Startet und wassert auf Schweizer Seen.',
  a320: 'Zweistrahliges Verkehrsflugzeug mit Fly-by-Wire. Braucht lange, befestigte Pisten.',
};
