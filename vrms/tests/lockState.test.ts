import { seesLockState } from '../logic/permissions';
import type { VrmsPermissions } from '../types';

const withKeys = (keys: string[]) => ({ keys, version: 1, modules: {}, inRoster: true }) as unknown as VrmsPermissions;

describe('seesLockState (VRMS spec 0004, AC-31)', () => {
  it('is true for anyone who can still change a finished ticket', () => {
    for (const key of ['ticket.unlock', 'ticket.edit', 'ticket.assign', 'ticket.costs.edit', 'ticket.time.manage']) {
      expect(seesLockState(withKeys([key]))).toBe(true);
    }
  });

  it('is false for a plain mechanic and before the keys load', () => {
    expect(seesLockState(withKeys(['ticket.work', 'ticket.view']))).toBe(false);
    expect(seesLockState(null)).toBe(false);
  });
});
