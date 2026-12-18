export type SandboxOffReason = 'no-sandbox-flag' | 'disable-sandbox-env';

/** Shown with the reason when a packaged Linux app would start with Chromium's sandbox off. */
export const SANDBOX_OFF_FIX =
  'Start howdunnit without --no-sandbox and without ELECTRON_DISABLE_SANDBOX. On Ubuntu or Debian, install the deb so the sandbox stays on.';

/**
 * Why a packaged Linux app must not continue, or null when this launch may start.
 * Dev and end-to-end runs are unpackaged, so they are not refused.
 */
export function sandboxOffReason(input: {
  platform: string;
  packaged: boolean;
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
}): SandboxOffReason | null {
  if (input.platform !== 'linux' || !input.packaged) return null;
  if (input.argv.some((arg) => arg === '--no-sandbox' || arg.startsWith('--no-sandbox='))) return 'no-sandbox-flag';
  const disable = input.env.ELECTRON_DISABLE_SANDBOX;
  if (typeof disable === 'string' && disable !== '') return 'disable-sandbox-env';
  return null;
}

/** Logs the reason, shows it, and exits 1 when the sandbox would be off. Returns true when it refused. */
export function enforceSandbox(input: {
  platform: string;
  packaged: boolean;
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  log: (line: string) => void;
  showError: (title: string, message: string) => void;
  exit: (code: number) => void;
}): boolean {
  const reason = sandboxOffReason(input);
  if (!reason) return false;
  input.log(`[startup] sandbox-off (${reason})`);
  input.log(SANDBOX_OFF_FIX);
  input.showError('Howdunnit', `sandbox-off (${reason})\n${SANDBOX_OFF_FIX}`);
  input.exit(1);
  return true;
}
