// Exit / entry state machine for one aircraft seat (pure logic, no engine dependency).
//
//   seated ──exit (ground, slow)──▶ opening ─▶ climbOut ─▶ outside
//   seated ──exit (airborne, ejection seat)──▶ ejecting ─launch─▶ outside
//   seated ──exit (airborne, door)──▶ doorBail ─jump─▶ outside
//   outside ──enter──▶ climbIn ─seated─▶ closing ─closed─▶ seated
export type FlowPhase = 'seated' | 'opening' | 'climbOut' | 'outside' | 'climbIn' | 'closing' | 'ejecting' | 'doorBail';
export type FlowEvent = 'climbOutStart' | 'outside' | 'seated' | 'closed' | 'launch' | 'jump';
export type ExitKind = 'ground' | 'eject' | 'door';

export const OPEN_TIME = 1.5;
export const CLIMB_TIME = 1.2;
export const CLOSE_TIME = 1.5;
export const EJECT_CANOPY_TIME = 0.2;
export const DOOR_BAIL_TIME = 0.5;
/** Maximum ground speed (m/s) for a normal exit on the ground. */
export const MAX_EXIT_SPEED = 2;

export interface ExitContext {
  airborne: boolean;
  groundSpeed: number;
  ejectionSeat: boolean;
  crashed?: boolean;
}

export interface ExitResult { ok: boolean; kind?: ExitKind; reason?: string }

export class ExitFlow {
  phase: FlowPhase = 'seated';
  /** Seconds in the current phase. */
  t = 0;
  /** Canopy / door open fraction 0..1 (drive the aircraft instance channel with it). */
  channel = 0;
  kind: ExitKind | null = null;

  reset(phase: FlowPhase = 'seated') { this.phase = phase; this.t = 0; this.channel = phase === 'seated' ? 0 : 1; this.kind = null; }

  /** Pilot asks to leave the aircraft. */
  requestExit(ctx: ExitContext): ExitResult {
    if (this.phase !== 'seated') return { ok: false, reason: 'busy' };
    if (ctx.airborne && !ctx.crashed) {
      this.kind = ctx.ejectionSeat ? 'eject' : 'door';
      this.enter(ctx.ejectionSeat ? 'ejecting' : 'doorBail');
      return { ok: true, kind: this.kind };
    }
    if (ctx.groundSpeed > MAX_EXIT_SPEED && !ctx.crashed) return { ok: false, reason: 'Zum Aussteigen Flugzeug anhalten' };
    this.kind = 'ground';
    this.enter('opening');
    return { ok: true, kind: 'ground' };
  }

  /** Character asks to get in (must be outside). */
  requestEnter(): boolean {
    if (this.phase !== 'outside') return false;
    this.kind = null;
    this.enter('climbIn');
    return true;
  }

  /** Progress 0..1 through the current timed phase. */
  get progress(): number {
    const d = this.duration();
    return d > 0 ? Math.min(1, this.t / d) : 1;
  }
  /** The flight controls belong to the pilot only while seated (or while the canopy closes). */
  get pilotInControl(): boolean { return this.phase === 'seated' || this.phase === 'closing'; }
  /** The character is a separate, visible body. */
  get characterOut(): boolean { return this.phase === 'climbOut' || this.phase === 'outside' || this.phase === 'climbIn'; }

  private duration(): number {
    switch (this.phase) {
      case 'opening': return OPEN_TIME;
      case 'climbOut': case 'climbIn': return CLIMB_TIME;
      case 'closing': return CLOSE_TIME;
      case 'ejecting': return EJECT_CANOPY_TIME;
      case 'doorBail': return DOOR_BAIL_TIME;
      default: return 0;
    }
  }
  private enter(p: FlowPhase) { this.phase = p; this.t = 0; }

  /** Advance; returns the event fired this step (at most one) or null. */
  update(dt: number): FlowEvent | null {
    this.t += Math.max(0, dt);
    const k = this.progress;
    switch (this.phase) {
      case 'opening':
        this.channel = Math.max(this.channel, k);
        if (k >= 1) { this.enter('climbOut'); return 'climbOutStart'; }
        return null;
      case 'climbOut':
        this.channel = 1;
        if (k >= 1) { this.enter('outside'); return 'outside'; }
        return null;
      case 'climbIn':
        if (k >= 1) { this.enter('closing'); return 'seated'; }
        return null;
      case 'closing':
        this.channel = Math.min(this.channel, 1 - k);
        if (k >= 1) { this.channel = 0; this.enter('seated'); return 'closed'; }
        return null;
      case 'ejecting':
        this.channel = Math.max(this.channel, k);
        if (k >= 1) { this.enter('outside'); return 'launch'; }
        return null;
      case 'doorBail':
        this.channel = Math.max(this.channel, k);
        if (k >= 1) { this.enter('outside'); return 'jump'; }
        return null;
      default:
        return null;
    }
  }
}
