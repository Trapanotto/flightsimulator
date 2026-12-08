// Esc chain for overlays: decides what one Escape press closes. Pure and unit-tested.
// Order: map popover / teleport confirm / search results -> menu confirmation ("Flug beenden?") -> menu sub panel -> menu home -> resume -> photo mode -> large map.

export type EscStep = 'popover' | 'confirm' | 'results' | 'menuConfirm' | 'menuBack' | 'menuResume' | 'photoExit' | 'mapClose' | 'none';

export interface EscState {
  /** Start popover of the map is open. */
  popover: boolean;
  /** Teleport confirmation of the map is open. */
  confirm: boolean;
  /** Search results of the map are shown. */
  results: boolean;
  /** Main menu open. */
  menuOpen: boolean;
  /** The menu's own confirmation dialog ("Flug beenden?") is open; it closes before anything else in the menu. */
  menuConfirm?: boolean;
  /** Menu shows a sub panel (not the home view). */
  menuSub: boolean;
  /** A flight is running (menu can resume it). */
  started: boolean;
  /** Photo mode active. */
  photo: boolean;
  /** Large map open. */
  mapLarge: boolean;
}

export function escStep(s: EscState): EscStep {
  if (s.popover) return 'popover';
  if (s.confirm) return 'confirm';
  if (s.results) return 'results';
  if (s.menuOpen) {
    if (s.menuConfirm) return 'menuConfirm';
    if (s.menuSub) return 'menuBack';
    if (s.started) return 'menuResume';
    return 'none';
  }
  if (s.photo) return 'photoExit';
  if (s.mapLarge) return 'mapClose';
  return 'none';
}
