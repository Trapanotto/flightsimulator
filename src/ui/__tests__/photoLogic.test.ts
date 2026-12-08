import { describe, expect, it } from 'vitest';
import { captureFileName, rollRadians, ROLL_LIMIT_DEG } from '../photoLogic';

describe('photoLogic', () => {
  it('builds fsim-JJJJMMTT-HHMMSS.png from local time with zero padding', () => {
    expect(captureFileName(new Date(2026, 0, 5, 7, 3, 9))).toBe('fsim-20260105-070309.png');
    expect(captureFileName(new Date(2026, 11, 31, 23, 59, 58))).toBe('fsim-20261231-235958.png');
  });

  it('roll converts degrees to radians and clamps to the slider range', () => {
    expect(rollRadians(0)).toBe(0);
    expect(rollRadians(90)).toBeCloseTo((ROLL_LIMIT_DEG * Math.PI) / 180, 9);
    expect(rollRadians(-90)).toBeCloseTo((-ROLL_LIMIT_DEG * Math.PI) / 180, 9);
    expect(rollRadians(NaN)).toBe(0);
  });
});
