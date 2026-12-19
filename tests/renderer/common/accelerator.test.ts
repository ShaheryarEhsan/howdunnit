import { describe, expect, it } from 'vitest';
import { prettyAccelerator } from '../../../src/renderer/common/accelerator';

describe('prettyAccelerator', () => {
  it('shows CommandOrControl as Ctrl on Windows and Linux and as Cmd on macOS', () => {
    expect(prettyAccelerator('CommandOrControl+Shift+Space', 'win32')).toBe('Ctrl+Shift+Space');
    expect(prettyAccelerator('CommandOrControl+Shift+Space', 'linux')).toBe('Ctrl+Shift+Space');
    expect(prettyAccelerator('CommandOrControl+Shift+Space', 'darwin')).toBe('Cmd+Shift+Space');
    expect(prettyAccelerator('CommandOrControl+Shift+H')).toBe('Ctrl+Shift+H');
  });

  it('shows Alt as Option on macOS and leaves it elsewhere', () => {
    expect(prettyAccelerator('Alt+X', 'darwin')).toBe('Option+X');
    expect(prettyAccelerator('Alt+X', 'win32')).toBe('Alt+X');
    expect(prettyAccelerator('Alt+X', 'linux')).toBe('Alt+X');
  });

  it('shows the Linux Meta key as Super', () => {
    expect(prettyAccelerator('Super+X', 'linux')).toBe('Super+X');
    expect(prettyAccelerator('Meta+X', 'linux')).toBe('Super+X');
    expect(prettyAccelerator('Meta+X', 'win32')).toBe('Meta+X');
    expect(prettyAccelerator('Super+X', 'darwin')).toBe('Super+X');
  });

  it('returns a string with no CommandOrControl unchanged, including an empty string', () => {
    for (const platform of ['win32', 'darwin', 'linux']) {
      expect(prettyAccelerator('Shift+F5', platform), platform).toBe('Shift+F5');
      expect(prettyAccelerator('Command+Space', platform), platform).toBe('Command+Space');
      expect(prettyAccelerator('', platform), platform).toBe('');
    }
    expect(prettyAccelerator('')).toBe('');
  });

  it('does not rewrite a lower-case modifier or an unknown token', () => {
    expect(prettyAccelerator('commandorcontrol+shift+space', 'darwin')).toBe('commandorcontrol+shift+space');
    expect(prettyAccelerator('alt+x', 'darwin')).toBe('alt+x');
    expect(prettyAccelerator('Foo+X', 'linux')).toBe('Foo+X');
  });

  it('rewrites every listed modifier when several plus signs are present', () => {
    expect(prettyAccelerator('CommandOrControl+Shift+Alt+X', 'win32')).toBe('Ctrl+Shift+Alt+X');
    expect(prettyAccelerator('CommandOrControl+Shift+Alt+X', 'darwin')).toBe('Cmd+Shift+Option+X');
    expect(prettyAccelerator('CommandOrControl+Shift+Alt+X', 'linux')).toBe('Ctrl+Shift+Alt+X');
    expect(prettyAccelerator('CommandOrControl+CommandOrControl', 'darwin')).toBe('Cmd+Cmd');
  });

  it('an unknown platform uses the linux words', () => {
    expect(prettyAccelerator('CommandOrControl+Alt+X', 'freebsd')).toBe('Ctrl+Alt+X');
  });
});
