function ozoneRequested(argv: readonly string[]): boolean {
  return argv.some((arg) => arg === '--ozone-platform' || arg.startsWith('--ozone-platform='));
}

function onWayland(env: NodeJS.ProcessEnv): boolean {
  return (env.WAYLAND_DISPLAY ?? '') !== '' || env.XDG_SESSION_TYPE === 'wayland';
}

/**
 * A direct Linux launch on a Wayland session, with an X display available, starts again under XWayland.
 * Electron reads `--ozone-platform` before the main script, so the switch has to be on the command line.
 * An end-to-end run, a launch that already asked for a platform, and the relaunch itself are left alone.
 */
export function x11RelaunchPlan(input: {
  platform: string;
  e2e: boolean;
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
}): { relaunch: boolean; args?: string[] } {
  if (input.platform !== 'linux' || input.e2e) return { relaunch: false };
  if (!onWayland(input.env) || (input.env.DISPLAY ?? '') === '') return { relaunch: false };
  if (ozoneRequested(input.argv) || (input.env.HOWDUNNIT_X11_RELAUNCHED ?? '') !== '') return { relaunch: false };
  return { relaunch: true, args: [...input.argv.slice(1), '--ozone-platform=x11'] };
}
