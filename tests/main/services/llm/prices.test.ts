import { describe, it, expect } from 'vitest';
import { estimateCost, pricingOf } from '../../../../src/main/services/llm/prices';

describe('estimateCost', () => {
  // Rows from docs/experiments.md (Haiku 5.5, 25K cached context), as billed.
  it('includes the cache write on a cold call', () => {
    // uncached 19 + cache write 25,054; 35 output tokens → measured $0.00315
    expect(estimateCost('claude-haiku-5-5', 19 + 25_054, 35, 0, 25_054)).toBeCloseTo(0.00315115, 7);
  });

  it('prices a one-hour cache write at twice the input price, and a five-minute one at 1.25 times', () => {
    // 10,000 cache-write tokens of Sonnet 5.5 ($2 per million input): 5 minutes $2.50, one hour $4.00 per million.
    expect(estimateCost('claude-sonnet-5-5', 10_000, 0, 0, 10_000)).toBeCloseTo(0.025, 7);
    expect(estimateCost('claude-sonnet-5-5', 10_000, 0, 0, 10_000, '1h')).toBeCloseTo(0.04, 7);
    expect(estimateCost('claude-haiku-5-5', 10_000, 0, 0, 10_000, '1h')).toBeCloseTo(0.002, 7);
    // a model with no write price is unchanged by the lifetime
    expect(estimateCost('gemini-4-hydrogen', 1000, 100, 800, 0, '1h')).toBe(
      estimateCost('gemini-4-hydrogen', 1000, 100, 800, 0),
    );
  });

  it('prices cache reads on a warm call', () => {
    // uncached 22 + cache read 25,054; 41 output tokens → measured $0.00027
    expect(estimateCost('claude-haiku-5-5', 22 + 25_054, 41, 25_054, 0)).toBeCloseTo(0.00027324, 7);
  });

  it('bills cached input at the read rate when the model has no write price', () => {
    // 200 uncached + 800 cached of gemini-4-hydrogen ($1.50 / $0.075) and 100 output ($7.50).
    expect(estimateCost('gemini-4-hydrogen', 1000, 100, 800, 0)).toBeCloseTo(0.00111, 7);
  });

  it('returns 0 when every token count is zero', () => {
    expect(estimateCost('claude-sonnet-5-5', 0, 0, 0, 0)).toBe(0);
    expect(estimateCost('claude-sonnet-5-5', 0, 0, 0, 0, '1h')).toBe(0);
    expect(estimateCost('gemini-4-hydrogen', 0, 0)).toBe(0);
  });

  it('returns null for unknown models', () => {
    expect(estimateCost('some-local-model', 1000, 100)).toBeNull();
  });

  it.each(['constructor', 'toString', '__proto__', ''])('returns null for %j, which is not an own price', (model) => {
    expect(estimateCost(model, 1_000_000, 1_000_000, 1_000_000, 1_000_000, '1h')).toBeNull();
    expect(pricingOf('anthropic', model)).toBe('unknown');
  });
});

describe('the price table (official pages read 2026-12-04)', () => {
  // [model, input, cached input, output, cache write or null, 1-hour write or null]
  const rows: Array<[string, number, number, number, number | null, number | null]> = [
    ['claude-sonnet-5-5', 2, 0.1, 10, 2.5, 4],
    ['claude-haiku-5-5', 0.1, 0.01, 0.5, 0.125, 0.2],
    ['claude-opus-5-5', 4, 0.2, 20, 5, 8],
    ['gpt-6.2-sol', 2, 0.1, 10, 2.5, null],
    ['gpt-6.1-terra', 1, 0.05, 5, 1.25, null],
    ['gpt-6-luna', 0.1, 0.01, 0.5, 0.125, null],
    ['gpt-6.1-sol', 2, 0.1, 10, 2.5, null],
    ['gemini-4-hydrogen', 1.5, 0.075, 7.5, null, null],
    ['gemini-3.5-flash-lite', 0.3, 0.03, 2.5, null, null],
    ['gemini-4-argon', 4, 0.2, 20, null, null],
  ];
  it.each(rows)(
    '%s: input, cached input, output, cache write and one-hour write',
    (model, input, cached, output, write, write1h) => {
      const M = 1_000_000;
      expect(estimateCost(model, M, 0), model).toBeCloseTo(input, 6);
      expect(estimateCost(model, M, 0, M), model).toBeCloseTo(cached, 6);
      expect(estimateCost(model, 0, M), model).toBeCloseTo(output, 6);
      if (write !== null) expect(estimateCost(model, M, 0, 0, M), model).toBeCloseTo(write, 6);
      if (write1h !== null) expect(estimateCost(model, M, 0, 0, M, '1h'), model).toBeCloseTo(write1h, 6);
    },
  );
});
