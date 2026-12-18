import { describe, expect, it, vi } from 'vitest';
import { enforceSandbox, sandboxOffReason, type SandboxOffReason } from '../../src/main/sandbox-guard';

const base = {
  platform: 'linux',
  packaged: true,
  argv: ['/opt/howdunnit/howdunnit'],
  env: {} as NodeJS.ProcessEnv,
};

describe('sandboxOffReason', () => {
  it('is off only for a packaged Linux app', () => {
    expect(sandboxOffReason({ ...base, platform: 'win32', argv: ['app', '--no-sandbox'] })).toBeNull();
    expect(sandboxOffReason({ ...base, platform: 'darwin', argv: ['app', '--no-sandbox'] })).toBeNull();
    expect(sandboxOffReason({ ...base, packaged: false, argv: ['app', '--no-sandbox'] })).toBeNull();
    expect(sandboxOffReason({ ...base, packaged: false, env: { ELECTRON_DISABLE_SANDBOX: '1' } })).toBeNull();
  });

  it('names the flag and the environment variable, and ignores a different sandbox switch', () => {
    expect(sandboxOffReason({ ...base, argv: ['/opt/howdunnit/howdunnit', '--no-sandbox'] })).toBe('no-sandbox-flag');
    expect(sandboxOffReason({ ...base, argv: ['/opt/howdunnit/howdunnit', '--no-sandbox=1'] })).toBe('no-sandbox-flag');
    expect(sandboxOffReason({ ...base, argv: ['/opt/howdunnit/howdunnit', '--no-sandbox=false'] })).toBe(
      'no-sandbox-flag',
    );
    expect(sandboxOffReason({ ...base, argv: ['/opt/howdunnit/howdunnit', '--no-zygote-sandbox'] })).toBeNull();
    expect(sandboxOffReason({ ...base, env: { ELECTRON_DISABLE_SANDBOX: '1' } })).toBe('disable-sandbox-env');
    expect(sandboxOffReason({ ...base, env: { ELECTRON_DISABLE_SANDBOX: '0' } })).toBe('disable-sandbox-env');
    expect(sandboxOffReason({ ...base, env: { ELECTRON_DISABLE_SANDBOX: '' } })).toBe('disable-sandbox-env');
    expect(sandboxOffReason({ ...base, noSandboxSwitch: true })).toBe('no-sandbox-flag');
    expect(sandboxOffReason(base)).toBeNull();
  });
});

describe('enforceSandbox', () => {
  function run(
    over: {
      platform?: string;
      packaged?: boolean;
      argv?: readonly string[];
      env?: NodeJS.ProcessEnv;
    } = {},
  ): { stderr: string; shown: string[]; code: number | null } {
    const lines: string[] = [];
    const shown: string[] = [];
    let code: number | null = null;
    enforceSandbox({
      ...base,
      ...over,
      log: (line) => lines.push(line),
      showError: (title, message) => shown.push(`${title}\n${message}`),
      exit: (status) => {
        code = status;
      },
    });
    return { stderr: lines.join('\n'), shown, code };
  }

  it.each([
    ['no-sandbox-flag', { argv: ['/opt/howdunnit/howdunnit', '--no-sandbox'] }],
    ['disable-sandbox-env', { env: { ELECTRON_DISABLE_SANDBOX: '1' } }],
  ] as const)('refuses %s: logs the reason, shows a dialog, and exits 1', (reason: SandboxOffReason, over) => {
    const result = run(over);
    expect(result.stderr).toContain(`[startup] sandbox-off (${reason})`);
    expect(result.stderr.split('\n').filter((line) => line.length > 0).length).toBeGreaterThan(1);
    expect(result.shown).toHaveLength(1);
    expect(result.code).toBe(1);
  });

  it('shows the dialog only after the app is ready', async () => {
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const shown: string[] = [];
    let code: number | null = null;
    const refused = enforceSandbox({
      ...base,
      argv: ['/opt/howdunnit/howdunnit', '--no-sandbox'],
      whenReady: () => gate,
      log: () => undefined,
      showError: (title, message) => shown.push(`${title}\n${message}`),
      exit: (status) => {
        code = status;
      },
    });
    expect(refused).toBe(true);
    expect(shown).toEqual([]);
    expect(code).toBeNull();
    open();
    await gate;
    await Promise.resolve();
    expect(shown).toHaveLength(1);
    expect(code).toBe(1);
  });

  it('does nothing when the sandbox is on', () => {
    const exit = vi.fn();
    const showError = vi.fn();
    enforceSandbox({ ...base, log: () => undefined, showError, exit });
    expect(exit).not.toHaveBeenCalled();
    expect(showError).not.toHaveBeenCalled();
  });
});
