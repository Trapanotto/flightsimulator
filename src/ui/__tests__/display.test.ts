import { describe, expect, it } from 'vitest';
import { crashEdge, distanceStep, MAX_FRAME_STEP_M } from '../flightStats';
import { defaultSettings, migrateSettings, parseSettings, serializeSettings } from '../settings';

describe('absturz-kante', () => {
  it('startet nur bei false -> true', () => {
    expect(crashEdge(false, true)).toBe('start');
    expect(crashEdge(true, true)).toBe('none');
    expect(crashEdge(false, false)).toBe('none');
  });
  it('schliesst bei true -> false (Zustand zurückgesetzt, z.B. Neustart oder Teleport)', () => {
    expect(crashEdge(true, false)).toBe('close');
  });
  it('ein noch gemeldeter alter Absturz nach einem Neustart startet keinen neuen Absturz', () => {
    // applySpawn setzt prevCrashed = true; solange der Sim noch "crashed" meldet, passiert nichts
    expect(crashEdge(true, true)).toBe('none');
    expect(crashEdge(true, false)).toBe('close');
  });
});

describe('strecke', () => {
  it('ohne vorherigen Punkt wird nichts gezählt', () => {
    expect(distanceStep(null, 100, 100)).toBe(0);
  });
  it('normale Schritte werden addiert', () => {
    expect(distanceStep([0, 0], 3, 4)).toBeCloseTo(5, 9);
  });
  it('Teleport (110 km Sprung) zählt nicht als Strecke', () => {
    expect(distanceStep([0, 0], 110_000, 0)).toBe(0);
    expect(distanceStep([0, 0], MAX_FRAME_STEP_M + 1, 0)).toBe(0);
  });
});

describe('einstellung hudCockpitStrip', () => {
  it('ist standardmässig aus', () => {
    expect(defaultSettings().hudCockpitStrip).toBe(false);
  });
  it('wird gespeichert, geladen und fehlende Werte fallen auf aus zurück', () => {
    const s = defaultSettings();
    s.hudCockpitStrip = true;
    expect(parseSettings(serializeSettings(s)).hudCockpitStrip).toBe(true);
    expect(migrateSettings({ units: 'metric' }).hudCockpitStrip).toBe(false);
    expect(migrateSettings({ hudCockpitStrip: 'ja' }).hudCockpitStrip).toBe(false);
  });
});

import { crashCauseText } from '../flightStats';
describe('absturz-ursache', () => {
  it('nennt die Ursache und die Aufprallgeschwindigkeit', () => {
    expect(crashCauseText('terrain', '163 kt')).toBe('Geländeberührung bei 163 kt');
    expect(crashCauseText('gearDownWaterLanding', '40 kt')).toContain('ausgefahrenem Fahrwerk');
    expect(crashCauseText(undefined, '90 kt')).toBe('Absturz bei 90 kt');
  });
});
describe('hud-einstellungen migrieren', () => {
  it('skalierung und deckkraft sind begrenzt, Standard: Oberfläche «Auto», HUD 100 %', () => {
    expect(defaultSettings().uiScale).toBeNull();
    expect(defaultSettings().hudScale).toBe(1);
    expect(migrateSettings({ uiScale: 9, hudScale: 0.1, hudOpacity: 0 })).toMatchObject({ uiScale: 1.5, hudScale: 0.8, hudOpacity: 0.4 });
  });
});

import { AIRPORT_NAMES_DE, airportDisplayName } from '../spawn';
import { getAirports } from '../spawn';
describe('flugplatznamen', () => {
  it('alle Schweizer Flugplätze der Daten haben einen deutschen Namen ohne englische Zusätze', () => {
    const swiss = getAirports().filter((a) => a.icao.startsWith('LS'));
    expect(swiss.length).toBeGreaterThan(10);
    for (const a of swiss) {
      const de = airportDisplayName(a.icao, a.name);
      expect(AIRPORT_NAMES_DE[a.icao], `kein deutscher Name für ${a.icao}`).toBeDefined();
      expect(de).not.toMatch(/Airport|Airfield|Air Base|International/);
    }
  });
  it('militärische Plätze heissen Militärflugplatz', () => {
    expect(airportDisplayName('LSME', 'Emmen Air Base')).toBe('Militärflugplatz Emmen');
    expect(airportDisplayName('LSZH', 'Zurich Airport')).toBe('Flughafen Zürich');
  });
});
