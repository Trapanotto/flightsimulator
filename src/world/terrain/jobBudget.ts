// Per-frame time budget for main-thread jobs of several kinds (GPU uploads, texture composition, mask builds).
// Every kind keeps an exponential moving average of its measured cost; a job only starts when its expected cost
// fits into what is left of the budget, so a frame never runs far past it (a cheaper kind of lower priority may
// fill the remainder). One job per frame is always allowed
// (nothing starves even when a single job is more expensive than the whole budget). Pure; clock injectable.

export interface JobKind {
  /** True when work of this kind is waiting. */
  pending(): boolean;
  /** Do one job. Return false when it turned out to be a no-op (stale entry): not counted, not measured. */
  run(): boolean;
}

export class JobBudget {
  /** Moving average cost (ms) per kind, in priority order. */
  readonly cost: Float64Array;
  /** Jobs executed per kind during the last `run`. */
  readonly lastCount: Uint32Array;
  /** Longest single job (ms) since the caller last reset it. */
  longestMs = 0;

  constructor(initialCostMs: number[], private now: () => number = () => performance.now()) {
    this.cost = Float64Array.from(initialCostMs);
    this.lastCount = new Uint32Array(initialCostMs.length);
  }

  /**
   * Run jobs in priority order (index 0 first) until the budget is used up or nothing is pending.
   * `first` (optional) is tried before the normal order for the first job of this frame (fairness for a kind
   * that would otherwise always wait behind a long queue of higher-priority work).
   */
  run(kinds: JobKind[], budgetMs: number, first = -1): number {
    const t0 = this.now();
    const cost = this.cost, count = this.lastCount;
    count.fill(0);
    let done = 0;
    for (let guard = 0; guard < 100000; guard++) {
      const start = this.now();
      const left = budgetMs - (start - t0);
      if (left <= 0) break;
      let k = -1;
      if (done === 0 && first >= 0 && kinds[first].pending()) k = first;
      else for (let i = 0; i < kinds.length; i++) if (kinds[i].pending()) { k = i; break; }
      if (k < 0) break;
      if (done > 0 && cost[k] > left) {
        // the most important kind does not fit any more: let a cheaper pending kind use the rest of the budget
        // (a long queue of expensive jobs must not starve cheap ones, e.g. imagery uploads behind compositions)
        k = -1;
        for (let i = 0; i < kinds.length; i++) if (cost[i] <= left && kinds[i].pending()) { k = i; break; }
        if (k < 0) break;
      }
      if (kinds[k].run()) {
        const dt = this.now() - start;
        if (dt > this.longestMs) this.longestMs = dt;
        cost[k] = cost[k] * 0.8 + Math.min(dt, 50) * 0.2;
        count[k]++;
        done++;
      }
    }
    return done;
  }
}
