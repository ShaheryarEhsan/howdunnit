import { describe, expect, it } from 'vitest';
import { skipLabel } from '../../src/shared/skip-labels';

describe('skip labels', () => {
  it('names corpus extraction skips in words a person can read', () => {
    expect(skipLabel('corrupt')).not.toBe('corrupt');
    expect(skipLabel('timeout')).not.toBe('timeout');
    expect(skipLabel('unsafe-archive')).not.toBe('unsafe-archive');
    expect(skipLabel('encrypted').length).toBeGreaterThan(0);
  });
});
