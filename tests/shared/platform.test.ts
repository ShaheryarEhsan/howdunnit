import { describe, expect, it } from 'vitest';
import { screenShareForBar, screenShareHiding } from '../../src/shared/platform';

describe('screenShareHiding', () => {
  it('is supported on Windows, partial on macOS and unavailable on Linux', () => {
    expect(screenShareHiding('win32')).toBe('supported');
    expect(screenShareHiding('darwin')).toBe('partial');
    expect(screenShareHiding('linux')).toBe('unavailable');
  });

  it('an unknown platform uses the linux result', () => {
    expect(screenShareHiding('freebsd')).toBe('unavailable');
    expect(screenShareHiding('')).toBe('unavailable');
  });
});

describe('screenShareForBar', () => {
  it('keeps the requested value when hiding is supported or only partial', () => {
    expect(screenShareForBar('win32', true)).toEqual({ hideFromScreenShare: true, tell: false });
    expect(screenShareForBar('win32', false)).toEqual({ hideFromScreenShare: false, tell: false });
    expect(screenShareForBar('darwin', true)).toEqual({ hideFromScreenShare: true, tell: false });
    expect(screenShareForBar('darwin', false)).toEqual({ hideFromScreenShare: false, tell: false });
  });

  it('turns a stored true into false on linux and says the person must be told', () => {
    expect(screenShareForBar('linux', true)).toEqual({ hideFromScreenShare: false, tell: true });
    expect(screenShareForBar('linux', false)).toEqual({ hideFromScreenShare: false, tell: false });
    expect(screenShareForBar('freebsd', true)).toEqual({ hideFromScreenShare: false, tell: true });
  });
});
